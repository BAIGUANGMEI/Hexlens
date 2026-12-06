import fs from 'fs'
import path from 'path'
import type {
  AugmentAdvisorMode,
  AugmentTierGrade,
  ChampionAugmentGuide,
  ChampionAugmentRating,
  StaticMetadataBundle
} from '@shared/types'
import type { LocalDatabase } from '../db/store'

const IESDEV_BASE = 'https://data.v2.iesdev.com/api/v1/query_objects/prod/lol'

interface RawChampionStatsEnvelope {
  data?: Array<{
    champion_id?: string | number
    dt?: string
    patch?: string
    data?: {
      tier?: number
      augments?: Record<
        string,
        {
          tier?: number
          avg_placement?: number
          top_4_percent?: number
          top_1_percent?: number
          pick_rate?: number
          num_games?: number
        }
      >
    }
  }>
}

const TIER_MAP: Record<1 | 2 | 3 | 4 | 5, { grade: AugmentTierGrade; label: string }> = {
  1: { grade: 'S', label: '必拿' },
  2: { grade: 'A', label: '推荐' },
  3: { grade: 'B', label: '可用' },
  4: { grade: 'C', label: '偏弱' },
  5: { grade: 'D', label: '慎选' }
}

function clampTier(raw: unknown): 1 | 2 | 3 | 4 | 5 {
  const n = Math.round(Number(raw))
  if (n <= 1) return 1
  if (n === 2) return 2
  if (n === 3) return 3
  if (n === 4) return 4
  return 5
}

function normalizeChinese(text: string): string {
  return text
    .replace(/[\s·•\-_—:：,，.。!！?？()（）【】[\]「」"'`~～]/g, '')
    .toLowerCase()
}

function bigrams(s: string): Set<string> {
  const set = new Set<string>()
  if (s.length < 2) {
    if (s.length === 1) set.add(s)
    return set
  }
  for (let i = 0; i < s.length - 1; i++) {
    set.add(s.slice(i, i + 2))
  }
  return set
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  const ba = bigrams(a)
  const bb = bigrams(b)
  let inter = 0
  for (const g of ba) {
    if (bb.has(g)) inter++
  }
  return (2 * inter) / (ba.size + bb.size)
}

export function matchAugmentRatingFromLines(
  lines: string[],
  ratings: ChampionAugmentRating[]
): { rating: ChampionAugmentRating | null; confidence: number; matchedLine: string } {
  if (lines.length === 0 || ratings.length === 0) {
    return { rating: null, confidence: 0, matchedLine: '' }
  }

  let bestRating: ChampionAugmentRating | null = null
  let bestScore = 0
  let bestLine = ''

  for (const rawLine of lines) {
    const cleanLine = normalizeChinese(rawLine)
    if (cleanLine.length < 2) continue

    for (const item of ratings) {
      const cleanName = normalizeChinese(item.name)
      if (cleanName.length < 2) continue

      let score = 0
      if (cleanLine === cleanName) {
        score = 1.0
      } else if (cleanLine.includes(cleanName) && cleanName.length >= 2) {
        // Card title OCR often has small prefix/suffix noise; reward full name containment
        score = 0.88 + Math.min(0.1, cleanName.length / Math.max(cleanLine.length, 1) * 0.1)
      } else if (cleanName.includes(cleanLine) && cleanLine.length >= 3) {
        score = 0.72 * (cleanLine.length / cleanName.length)
      } else {
        // Only run bigram similarity on title-length lines to avoid matching descriptions
        if (cleanLine.length <= cleanName.length + 5) {
          score = diceSimilarity(cleanLine, cleanName)
        }
      }

      if (score > bestScore) {
        bestScore = score
        bestRating = item
        bestLine = rawLine
      }
    }
  }

  if (bestScore < 0.56) {
    return { rating: null, confidence: 0, matchedLine: '' }
  }

  return {
    rating: bestRating,
    confidence: Number(bestScore.toFixed(2)),
    matchedLine: bestLine
  }
}

export class AugmentAdvisorService {
  private cacheFile: string
  private memCache = new Map<string, { fetchedAt: number; guide: ChampionAugmentGuide }>()

  constructor(
    userDataDir: string,
    private readonly db: LocalDatabase
  ) {
    this.cacheFile = path.join(userDataDir, 'augment-guides-cache.json')
    this.loadDiskCache()
  }

  private loadDiskCache(): void {
    try {
      if (!fs.existsSync(this.cacheFile)) return
      const parsed = JSON.parse(fs.readFileSync(this.cacheFile, 'utf-8')) as Record<
        string,
        { fetchedAt: number; guide: ChampionAugmentGuide }
      >
      for (const [k, v] of Object.entries(parsed)) {
        if (v?.guide?.augments) {
          this.memCache.set(k, v)
        }
      }
    } catch {
      // ignore corrupt cache
    }
  }

  private saveDiskCache(): void {
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true })
      const obj: Record<string, { fetchedAt: number; guide: ChampionAugmentGuide }> = {}
      const entries = Array.from(this.memCache.entries()).slice(-60)
      for (const [k, v] of entries) {
        obj[k] = v
      }
      fs.writeFileSync(this.cacheFile, JSON.stringify(obj), 'utf-8')
    } catch {
      // non-fatal
    }
  }

  public async getChampionGuide(
    championId: number,
    mode: AugmentAdvisorMode,
    metadata: StaticMetadataBundle,
    trackedPuuid: string | null,
    forceRefresh = false
  ): Promise<ChampionAugmentGuide> {
    const cacheKey = `${mode}:${championId}`
    const ttl = 60 * 60 * 1000 // 1 hour
    const cached = this.memCache.get(cacheKey)

    let baseGuide: ChampionAugmentGuide | null = null

    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < ttl) {
      baseGuide = cached.guide
    } else {
      baseGuide = await this.fetchRemoteGuide(championId, mode, metadata)
      if (baseGuide) {
        this.memCache.set(cacheKey, { fetchedAt: Date.now(), guide: baseGuide })
        this.saveDiskCache()
      } else if (cached) {
        baseGuide = cached.guide
      }
    }

    if (!baseGuide) {
      baseGuide = this.buildFallbackGuide(championId, mode, metadata)
    }

    const completeGuide = this.ensureAllMetadataAugments(baseGuide, metadata)
    return this.attachPersonalStats(completeGuide, trackedPuuid)
  }

  /**
   * Ensure every known official augment from CommunityDragon metadata is present in the guide
   * (even when Blitz lacks champion-specific samples, e.g. augment 3088 "深红钴蓝闪光" on Yasuo),
   * so in-game OCR recognition never drops valid cards.
   */
  private ensureAllMetadataAugments(
    guide: ChampionAugmentGuide,
    metadata: StaticMetadataBundle
  ): ChampionAugmentGuide {
    const existingIds = new Set(guide.augments.map((a) => a.augmentId))
    const existingNames = new Set(guide.augments.map((a) => normalizeChinese(a.name)))
    const extras: ChampionAugmentRating[] = []

    for (const meta of Object.values(metadata.augments)) {
      if (!meta.name || meta.name.startsWith('海克斯符文 #')) continue
      if (existingIds.has(meta.id)) continue
      const norm = normalizeChinese(meta.name)
      if (!norm || existingNames.has(norm)) continue
      existingIds.add(meta.id)
      existingNames.add(norm)
      extras.push({
        augmentId: meta.id,
        name: meta.name,
        description: meta.description || '暂无详细描述',
        rarity: meta.rarity,
        iconUrl: meta.iconUrl,
        tierNum: 3,
        grade: 'B',
        gradeLabel: '待定'
      })
    }

    if (extras.length === 0) return guide
    return {
      ...guide,
      augments: [...guide.augments, ...extras]
    }
  }

  private async fetchRemoteGuide(
    championId: number,
    mode: AugmentAdvisorMode,
    metadata: StaticMetadataBundle
  ): Promise<ChampionAugmentGuide | null> {
    const endpoint =
      mode === 'arena'
        ? `${IESDEV_BASE}/arena_champion?champion_id=${championId}`
        : `${IESDEV_BASE}/aram_mayhem_champion?champion_id=${championId}`

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 9000)

    try {
      const res = await fetch(endpoint, {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      })
      if (!res.ok) return null
      const json = (await res.json()) as RawChampionStatsEnvelope
      const record = json.data?.[0]
      const rawAugs = record?.data?.augments
      if (!record || !rawAugs) return null

      const champMeta = metadata.champions[championId]
      const ratings: ChampionAugmentRating[] = []

      for (const [idStr, stat] of Object.entries(rawAugs)) {
        const augmentId = Number(idStr)
        if (!Number.isFinite(augmentId) || augmentId <= 0) continue
        const meta = metadata.augments[augmentId]
        const tierNum = clampTier(stat.tier)
        const tierInfo = TIER_MAP[tierNum]

        ratings.push({
          augmentId,
          name: meta?.name ?? `海克斯符文 #${augmentId}`,
          description: meta?.description ?? '暂无详细描述',
          rarity: meta?.rarity ?? 'unknown',
          iconUrl: meta?.iconUrl ?? '',
          tierNum,
          grade: tierInfo.grade,
          gradeLabel: tierInfo.label,
          avgPlacement:
            typeof stat.avg_placement === 'number'
              ? Number(stat.avg_placement.toFixed(2))
              : undefined,
          top4Rate:
            typeof stat.top_4_percent === 'number'
              ? Number((stat.top_4_percent * 100).toFixed(1))
              : undefined,
          top1Rate:
            typeof stat.top_1_percent === 'number'
              ? Number((stat.top_1_percent * 100).toFixed(1))
              : undefined,
          pickRate:
            typeof stat.pick_rate === 'number'
              ? Number((stat.pick_rate * 100).toFixed(1))
              : undefined,
          sampleGames: typeof stat.num_games === 'number' ? stat.num_games : undefined
        })
      }

      ratings.sort(
        (a, b) =>
          a.tierNum - b.tierNum ||
          (a.avgPlacement ?? 9) - (b.avgPlacement ?? 9) ||
          a.name.localeCompare(b.name, 'zh-CN')
      )

      return {
        championId,
        championName: champMeta?.name ?? `英雄 #${championId}`,
        championIconUrl: champMeta?.iconUrl ?? '',
        mode,
        patch: record.patch ?? metadata.version,
        updatedDate: record.dt ?? '',
        championTier: typeof record.data?.tier === 'number' ? record.data.tier : null,
        augments: ratings,
        source: 'remote'
      }
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  private buildFallbackGuide(
    championId: number,
    mode: AugmentAdvisorMode,
    metadata: StaticMetadataBundle
  ): ChampionAugmentGuide {
    const champMeta = metadata.champions[championId]
    const augments: ChampionAugmentRating[] = Object.values(metadata.augments)
      .filter((a) => (mode === 'hex-aram' ? a.id >= 1000 : a.id < 1000))
      .map((a) => ({
        augmentId: a.id,
        name: a.name,
        description: a.description,
        rarity: a.rarity,
        iconUrl: a.iconUrl,
        tierNum: 3 as const,
        grade: 'B' as const,
        gradeLabel: '可用'
      }))

    return {
      championId,
      championName: champMeta?.name ?? `英雄 #${championId}`,
      championIconUrl: champMeta?.iconUrl ?? '',
      mode,
      patch: metadata.version,
      updatedDate: '',
      championTier: null,
      augments,
      source: 'fallback'
    }
  }

  private attachPersonalStats(
    guide: ChampionAugmentGuide,
    trackedPuuid: string | null
  ): ChampionAugmentGuide {
    if (!trackedPuuid) return guide
    try {
      const drill = this.db.getChampionDrilldown(trackedPuuid, guide.championId, guide.mode)
      if (drill.augments.length === 0) return guide
      const personalMap = new Map(drill.augments.map((a) => [a.augmentId, a]))
      return {
        ...guide,
        augments: guide.augments.map((item) => {
          const p = personalMap.get(item.augmentId)
          if (!p) return item
          return {
            ...item,
            personalGames: p.games,
            personalWinRate: p.winRate
          }
        })
      }
    } catch {
      return guide
    }
  }
}
