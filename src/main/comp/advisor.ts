import type {
  AugmentTierGrade,
  ChampionMeta,
  ChampionPickRecommendation,
  CompIssueTag,
  QueueFilter,
  StaticMetadataBundle,
  TeamCompAdvice
} from '@shared/types'
import type { LocalDatabase } from '../db/store'

const IESDEV_BASE = 'https://data.v2.iesdev.com/api/v1/query_objects/prod/lol'

interface RawBulkChampionList {
  data?: Array<{
    champion_id?: string | number
    patch?: string
    stats?: {
      tier?: number
    }
  }>
}

interface ChampionTraits {
  isAp: boolean
  isAd: boolean
  isFrontline: boolean
  isMarksman: boolean
  isSupport: boolean
}

const TIER_GRADE_MAP: Record<1 | 2 | 3 | 4 | 5, { grade: AugmentTierGrade; baseScore: number }> = {
  1: { grade: 'S', baseScore: 44 },
  2: { grade: 'A', baseScore: 35 },
  3: { grade: 'B', baseScore: 26 },
  4: { grade: 'C', baseScore: 17 },
  5: { grade: 'D', baseScore: 9 }
}

function clampTier(raw: unknown): 1 | 2 | 3 | 4 | 5 {
  const n = Math.round(Number(raw))
  if (n <= 1) return 1
  if (n === 2) return 2
  if (n === 3) return 3
  if (n === 4) return 4
  return 5
}

export function classifyChampionTraits(meta?: ChampionMeta): ChampionTraits {
  const tags = meta?.tags ?? []
  const info = meta?.info ?? { attack: 5, defense: 5, magic: 5 }

  const isMarksman = tags.includes('Marksman')
  const isSupport = tags.includes('Support')
  const isFrontline =
    tags.includes('Tank') || (tags.includes('Fighter') && info.defense >= 6)
  const isAp = tags.includes('Mage') || info.magic >= 7
  const isAd = isMarksman || (info.attack >= 6 && info.magic < 7)

  return {
    isAp,
    isAd,
    isFrontline,
    isMarksman,
    isSupport
  }
}

export class TeamCompAdvisor {
  private tierCache = new Map<
    string,
    { fetchedAt: number; patch: string; tiers: Map<number, 1 | 2 | 3 | 4 | 5> }
  >()

  constructor(private readonly db: LocalDatabase) {}

  private async getBulkTiers(
    modeKey: 'hex-aram' | 'arena',
    fallbackVersion: string
  ): Promise<{ patch: string; tiers: Map<number, 1 | 2 | 3 | 4 | 5> }> {
    const ttl = 60 * 60 * 1000
    const cached = this.tierCache.get(modeKey)
    if (cached && Date.now() - cached.fetchedAt < ttl) {
      return { patch: cached.patch, tiers: cached.tiers }
    }

    const endpoint =
      modeKey === 'arena'
        ? `${IESDEV_BASE}/arena_champions`
        : `${IESDEV_BASE}/aram_mayhem_champions`

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)

    try {
      const res = await fetch(endpoint, { signal: controller.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = (await res.json()) as RawBulkChampionList
      const tiers = new Map<number, 1 | 2 | 3 | 4 | 5>()
      let patch = fallbackVersion

      for (const row of json.data ?? []) {
        const cid = Number(row.champion_id)
        if (!Number.isFinite(cid) || cid <= 0) continue
        if (row.patch) patch = row.patch
        tiers.set(cid, clampTier(row.stats?.tier ?? 3))
      }

      this.tierCache.set(modeKey, { fetchedAt: Date.now(), patch, tiers })
      return { patch, tiers }
    } catch {
      if (cached) return { patch: cached.patch, tiers: cached.tiers }
      return { patch: fallbackVersion, tiers: new Map() }
    } finally {
      clearTimeout(timer)
    }
  }

  public async buildAdvice(input: {
    queueCategory: Exclude<QueueFilter, 'all'>
    allyChampionIds: number[]
    selfChampionId: number
    selfAssignedPosition: string
    benchChampionIds: number[]
    metadata: StaticMetadataBundle
    selfPuuid: string | null
  }): Promise<TeamCompAdvice> {
    const modeKey: 'hex-aram' | 'arena' =
      input.queueCategory === 'arena' ? 'arena' : 'hex-aram'
    const { patch, tiers } = await this.getBulkTiers(modeKey, input.metadata.version)

    const validAllies = input.allyChampionIds.filter((id) => id > 0)
    const teammatesOnly = validAllies.filter((id) => id !== input.selfChampionId)

    let adCount = 0
    let apCount = 0
    let frontlineCount = 0
    let marksmanCount = 0
    let supportCount = 0

    for (const cid of validAllies) {
      const t = classifyChampionTraits(input.metadata.champions[cid])
      if (t.isAd) adCount++
      if (t.isAp) apCount++
      if (t.isFrontline) frontlineCount++
      if (t.isMarksman) marksmanCount++
      if (t.isSupport) supportCount++
    }

    // Evaluate gaps based on the OTHER teammates so recommendations fill YOUR slot optimally
    let otherAd = 0
    let otherAp = 0
    let otherFrontline = 0
    let otherMarksman = 0
    let otherSupport = 0
    for (const cid of teammatesOnly) {
      const t = classifyChampionTraits(input.metadata.champions[cid])
      if (t.isAd) otherAd++
      if (t.isAp) otherAp++
      if (t.isFrontline) otherFrontline++
      if (t.isMarksman) otherMarksman++
      if (t.isSupport) otherSupport++
    }

    const isArena = input.queueCategory === 'arena'
    const needsFrontline = !isArena && otherFrontline === 0 && teammatesOnly.length >= 2
    const needsAp = otherAp === 0 && otherAd >= 2
    const needsAd = otherAd === 0 && otherAp >= 2
    const needsMarksman = !isArena && otherMarksman === 0 && otherAd <= 1
    const needsSupport = !isArena && otherSupport === 0 && otherFrontline >= 1

    const tags: CompIssueTag[] = []
    let healthPoints = 85

    if (validAllies.length === 0) {
      tags.push({ label: '等待队友亮选英雄', tone: 'info' })
    } else {
      if (adCount > 0 && apCount > 0) {
        tags.push({ label: '物法均衡', tone: 'good' })
        healthPoints += 8
      } else if (validAllies.length >= 3 && apCount === 0) {
        tags.push({ label: '纯物理阵容（易被堆护甲）', tone: 'warn' })
        healthPoints -= 20
      } else if (validAllies.length >= 3 && adCount === 0) {
        tags.push({ label: '纯法术阵容（易被堆魔抗）', tone: 'warn' })
        healthPoints -= 20
      }

      if (!isArena) {
        if (frontlineCount === 0 && validAllies.length >= 3) {
          tags.push({ label: '缺少前排开团', tone: 'warn' })
          healthPoints -= 18
        } else if (frontlineCount >= 1) {
          tags.push({ label: `前排充足 (${frontlineCount})`, tone: 'good' })
          healthPoints += 5
        }

        if (marksmanCount === 0 && adCount <= 1 && validAllies.length >= 4) {
          tags.push({ label: '持续拆塔/打坦偏弱', tone: 'warn' })
          healthPoints -= 8
        }

        if (supportCount >= 1) {
          tags.push({ label: '具备保护/控制', tone: 'good' })
        }
      }
    }

    const overallGrade: TeamCompAdvice['overallGrade'] =
      healthPoints >= 90 ? 'S' : healthPoints >= 76 ? 'A' : healthPoints >= 60 ? 'B' : 'C'

    const warnTags = tags.filter((t) => t.tone === 'warn').map((t) => t.label)
    const summary =
      validAllies.length === 0
        ? '队友亮出英雄后将自动分析阵容物法比例与前排缺口。'
        : warnTags.length === 0
          ? '当前阵容物法与坦度结构健康，优先挑版本强势或高熟练度英雄即可。'
          : `当前短板：${warnTags.join('、')}，建议优先从下方推荐补位。`

    // Load user's personal champion stats from SQLite
    const personalMap = new Map<number, { games: number; winRate: number }>()
    if (input.selfPuuid) {
      const snap = this.db.getLocalAnalytics(input.selfPuuid, 'all')
      for (const c of snap.championStats) {
        personalMap.set(c.championId, { games: c.games, winRate: c.winRate })
      }
    }

    const scoreCandidate = (
      championId: number,
      source: 'bench' | 'pool'
    ): ChampionPickRecommendation | null => {
      const meta = input.metadata.champions[championId]
      if (!meta) return null

      const tierNum = tiers.get(championId) ?? 3
      const tierInfo = TIER_GRADE_MAP[tierNum]
      const traits = classifyChampionTraits(meta)
      const personal = personalMap.get(championId)

      let score = tierInfo.baseScore
      const reasons: string[] = []

      if (tierNum === 1) reasons.push('版本 S 级')
      else if (tierNum === 2) reasons.push('版本 A 级')

      if (needsFrontline && traits.isFrontline) {
        score += 24
        reasons.push('补前排开团')
      }
      if (needsAp && traits.isAp) {
        score += 21
        reasons.push('补法术输出')
      }
      if (needsAd && traits.isAd) {
        score += 21
        reasons.push('补物理输出')
      }
      if (needsMarksman && traits.isMarksman) {
        score += 14
        reasons.push('补持续输出')
      }
      if (needsSupport && traits.isSupport) {
        score += 10
        reasons.push('补控制保护')
      }

      // Role fit bonus for Summoner's Rift assigned lanes
      const pos = input.selfAssignedPosition.toLowerCase()
      if (pos === 'bottom' && traits.isMarksman) score += 16
      else if (pos === 'utility' && traits.isSupport) score += 16
      else if (pos === 'top' && traits.isFrontline) score += 12
      else if (pos === 'middle' && (traits.isAp || meta.tags?.includes('Assassin'))) score += 12

      if (personal && personal.games >= 2) {
        if (personal.winRate >= 55) {
          score += Math.min(18, Math.round((personal.winRate - 45) * 0.45 + personal.games * 0.8))
          reasons.push(`个人 ${personal.winRate}%`)
        } else if (personal.games >= 4 && personal.winRate < 40) {
          score -= 6
        }
      }

      if (reasons.length === 0) {
        reasons.push(traits.isFrontline ? '前排战士' : traits.isAp ? '法系输出' : '物理输出')
      }

      return {
        championId,
        championName: meta.name,
        championIconUrl: meta.iconUrl,
        source,
        tierNum,
        grade: tierInfo.grade,
        score: Math.round(score),
        reasons: reasons.slice(0, 3),
        personalGames: personal?.games,
        personalWinRate: personal?.winRate
      }
    }

    // 1. Score Bench Champions (for ARAM / Hex-ARAM)
    const uniqueBench = Array.from(new Set(input.benchChampionIds.filter((id) => id > 0)))
    const benchRecommendations = uniqueBench
      .map((cid) => scoreCandidate(cid, 'bench'))
      .filter((x): x is ChampionPickRecommendation => x !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)

    // 2. Score General Pool Champions (excluding already-picked teammates)
    const pickedSet = new Set(teammatesOnly)
    const poolRecommendations = Object.keys(input.metadata.champions)
      .map((k) => Number(k))
      .filter((cid) => cid > 0 && !pickedSet.has(cid))
      .map((cid) => scoreCandidate(cid, 'pool'))
      .filter((x): x is ChampionPickRecommendation => x !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)

    return {
      overallGrade,
      adCount,
      apCount,
      frontlineCount,
      marksmanCount,
      supportCount,
      pickedCount: validAllies.length,
      summary,
      tags,
      benchRecommendations,
      poolRecommendations,
      patch
    }
  }
}
