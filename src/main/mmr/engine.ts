import type {
  MmrConfidence,
  MmrSystemSummary,
  PlayerMmrProfile,
  QueueFilter,
  RankedTierInfo
} from '@shared/types'
import type { LocalDatabase } from '../db/store'

const TIER_BASE_MMR: Record<string, number> = {
  IRON: 800,
  BRONZE: 1000,
  SILVER: 1200,
  GOLD: 1400,
  PLATINUM: 1600,
  EMERALD: 1800,
  DIAMOND: 2000,
  MASTER: 2250,
  GRANDMASTER: 2460,
  CHALLENGER: 2660
}

const DIVISION_OFFSET: Record<string, number> = {
  IV: 0,
  III: 50,
  II: 100,
  I: 150
}

export function rankedTierToMmr(
  solo?: RankedTierInfo | null,
  flex?: RankedTierInfo | null
): number | null {
  const pick = solo ?? flex
  if (!pick || !pick.tier) return null
  const tier = pick.tier.toUpperCase()
  const base = TIER_BASE_MMR[tier]
  if (base === undefined) return null

  const isApex = tier === 'MASTER' || tier === 'GRANDMASTER' || tier === 'CHALLENGER'
  const divAdd = isApex ? 0 : (DIVISION_OFFSET[pick.division?.toUpperCase() ?? 'IV'] ?? 0)
  const lpAdd = isApex
    ? Math.min(220, Math.round((pick.leaguePoints ?? 0) * 0.35))
    : Math.min(48, Math.round((pick.leaguePoints ?? 0) * 0.45))

  const flexPenalty = !solo && flex ? -55 : 0
  return Math.max(700, Math.min(2950, base + divAdd + lpAdd + flexPenalty))
}

export function mmrToEquivalentTier(mmr: number): { label: string; color: string; bucket: string } {
  const score = Math.round(mmr)
  if (score >= 2650) return { label: '最强王者', color: '#CA8A04', bucket: '王者' }
  if (score >= 2450) return { label: '傲世宗师', color: '#DC2626', bucket: '宗师' }
  if (score >= 2225) return { label: '超凡大师', color: '#9333EA', bucket: '大师' }

  const bands: Array<{ min: number; name: string; color: string; bucket: string }> = [
    { min: 1975, name: '钻石', color: '#2563EB', bucket: '钻石' },
    { min: 1775, name: '翡翠', color: '#059669', bucket: '翡翠' },
    { min: 1575, name: '铂金', color: '#0D9488', bucket: '铂金' },
    { min: 1375, name: '黄金', color: '#D97706', bucket: '黄金' },
    { min: 1175, name: '白银', color: '#475569', bucket: '白银' },
    { min: 975, name: '青铜', color: '#B45309', bucket: '青铜' },
    { min: 0, name: '黑铁', color: '#64748B', bucket: '黑铁' }
  ]

  for (const band of bands) {
    if (score >= band.min) {
      const span = band.name === '钻石' ? 250 : 200
      const step = span / 4
      const offset = score - band.min
      const div =
        offset >= step * 3 ? 'I' : offset >= step * 2 ? 'II' : offset >= step ? 'III' : 'IV'
      return {
        label: `${band.name} ${div}`,
        color: band.color,
        bucket: band.bucket
      }
    }
  }

  return { label: '黑铁 IV', color: '#64748B', bucket: '黑铁' }
}

interface InternalPlayerNode {
  puuid: string
  gameName: string
  tagLine: string
  rankAnchor: number | null
  priorMean: number
  priorWeight: number
  mu: number
  sigma: number
  games: number
  wins: number
  lobbyMmrSum: number
  lobbyMmrCount: number
}

const DISTRIBUTION_BUCKETS = [
  { label: '黑铁/青铜', minMmr: 0, maxMmr: 1174 },
  { label: '白银', minMmr: 1175, maxMmr: 1374 },
  { label: '黄金', minMmr: 1375, maxMmr: 1574 },
  { label: '铂金', minMmr: 1575, maxMmr: 1774 },
  { label: '翡翠', minMmr: 1775, maxMmr: 1974 },
  { label: '钻石', minMmr: 1975, maxMmr: 2224 },
  { label: '大师+', minMmr: 2225, maxMmr: 9999 }
]

export class HiddenMmrEngine {
  private lastComputeMs = 0

  constructor(private readonly db: LocalDatabase) {}

  public recomputeCategory(
    queueCategory: QueueFilter,
    trackedPuuid: string | null = null
  ): MmrSystemSummary {
    const startMs = Date.now()
    const matches = this.db.getAllMatchesForMmr(queueCategory)
    const anchors = this.db.getAllSummonerRankAnchors()

    const nodes = new Map<string, InternalPlayerNode>()

    const ensureNode = (puuid: string, gameName = '', tagLine = ''): InternalPlayerNode => {
      let node = nodes.get(puuid)
      if (!node) {
        const anchorRow = anchors.get(puuid)
        const rankAnchor = anchorRow
          ? rankedTierToMmr(anchorRow.rankedSolo, anchorRow.rankedFlex)
          : null

        const priorMean = rankAnchor ?? 1450
        const priorWeight = rankAnchor
          ? queueCategory === 'ranked'
            ? 4.2
            : 2.0
          : 0.25
        const sigma = rankAnchor ? (queueCategory === 'ranked' ? 95 : 150) : 235

        node = {
          puuid,
          gameName: anchorRow?.gameName || gameName || '未知玩家',
          tagLine: anchorRow?.tagLine || tagLine || '',
          rankAnchor,
          priorMean,
          priorWeight,
          mu: priorMean,
          sigma,
          games: 0,
          wins: 0,
          lobbyMmrSum: 0,
          lobbyMmrCount: 0
        }
        nodes.set(puuid, node)
      } else {
        if (gameName && (!node.gameName || node.gameName === '未知玩家')) {
          node.gameName = gameName
        }
        if (tagLine && !node.tagLine) {
          node.tagLine = tagLine
        }
      }
      return node
    }

    // Seed all known summoners & all match participants
    for (const [puuid, row] of anchors.entries()) {
      if (row.rankedSolo || row.rankedFlex) {
        ensureNode(puuid, row.gameName, row.tagLine)
      }
    }

    // Build same-team co-occurrence count to gently down-weight frequent premades
    const teamPairCounts = new Map<string, number>()
    for (const m of matches) {
      for (const p of m.participants) {
        ensureNode(p.puuid, p.gameName, p.tagLine)
      }
      for (let i = 0; i < m.participants.length; i++) {
        for (let j = i + 1; j < m.participants.length; j++) {
          const a = m.participants[i]
          const b = m.participants[j]
          if (a.teamId === b.teamId) {
            const key = a.puuid < b.puuid ? `${a.puuid}|${b.puuid}` : `${b.puuid}|${a.puuid}`
            teamPairCounts.set(key, (teamPairCounts.get(key) ?? 0) + 1)
          }
        }
      }
    }

    // =========================================================================
    // Pillar 2: Co-Occurrence Matchmaking Graph Propagation (8 iterations)
    // =========================================================================
    const ITERATIONS = 8
    const DAMPING = 0.72

    for (let iter = 0; iter < ITERATIONS; iter++) {
      const accumNum = new Map<string, number>()
      const accumDen = new Map<string, number>()

      for (const m of matches) {
        const parts = m.participants
        if (parts.length < 2) continue

        for (let i = 0; i < parts.length; i++) {
          const pi = parts[i]
          let neighborWeightedSum = 0
          let neighborWeightTotal = 0

          for (let j = 0; j < parts.length; j++) {
            if (i === j) continue
            const pj = parts[j]
            const nj = nodes.get(pj.puuid)!
            // Higher weight for neighbors with lower uncertainty / known anchors
            const precision = 1 / Math.max(0.3, (nj.sigma / 150) ** 2)
            let edgeWeight = precision

            // Down-weight frequent same-team premades to reduce party MMR distortion
            if (pi.teamId === pj.teamId) {
              const pairKey =
                pi.puuid < pj.puuid ? `${pi.puuid}|${pj.puuid}` : `${pj.puuid}|${pi.puuid}`
              const coCount = teamPairCounts.get(pairKey) ?? 1
              if (coCount >= 3) {
                edgeWeight *= 0.45
              }
            }

            neighborWeightedSum += nj.mu * edgeWeight
            neighborWeightTotal += edgeWeight
          }

          if (neighborWeightTotal > 0) {
            const matchLobbyEst = neighborWeightedSum / neighborWeightTotal
            accumNum.set(pi.puuid, (accumNum.get(pi.puuid) ?? 0) + matchLobbyEst)
            accumDen.set(pi.puuid, (accumDen.get(pi.puuid) ?? 0) + 1)
          }
        }
      }

      for (const node of nodes.values()) {
        const den = accumDen.get(node.puuid) ?? 0
        if (den === 0) continue
        const num = accumNum.get(node.puuid) ?? 0
        const target = (node.priorWeight * node.priorMean + num) / (node.priorWeight + den)
        node.mu = node.mu * (1 - DAMPING) + target * DAMPING
      }
    }

    // =========================================================================
    // Pillar 3: Chronological Team Elo + Performance Refinement
    // =========================================================================
    const matchMmrs: Array<{
      gameId: number
      avgMmr: number
      blueAvgMmr: number
      redAvgMmr: number
      equivalentTier: string
    }> = []

    for (const m of matches) {
      const blue = m.participants.filter((p) => p.teamId === 100)
      const red = m.participants.filter((p) => p.teamId !== 100)

      const avgOf = (list: typeof m.participants): number => {
        if (list.length === 0) return 1450
        let sum = 0
        for (const p of list) sum += nodes.get(p.puuid)!.mu
        return sum / list.length
      }

      const blueAvg = avgOf(blue)
      const redAvg = red.length > 0 ? avgOf(red) : blueAvg
      const allAvg = avgOf(m.participants)
      const tierInfo = mmrToEquivalentTier(allAvg)

      matchMmrs.push({
        gameId: m.gameId,
        avgMmr: Math.round(allAvg),
        blueAvgMmr: Math.round(blueAvg),
        redAvgMmr: Math.round(redAvg),
        equivalentTier: tierInfo.label
      })

      const perfScores = m.participants.map((p) => p.perfScore ?? 40)
      const avgPerf = perfScores.reduce((a, b) => a + b, 0) / Math.max(1, perfScores.length)

      for (const p of m.participants) {
        const node = nodes.get(p.puuid)!
        node.games += 1
        if (p.win) node.wins += 1
        node.lobbyMmrSum += allAvg
        node.lobbyMmrCount += 1

        const teamRating = p.teamId === 100 ? blueAvg : redAvg
        const oppRating = p.teamId === 100 ? redAvg : blueAvg
        const expected = 1 / (1 + Math.pow(10, (oppRating - teamRating) / 400))

        let actual = p.win ? 1 : 0
        if (m.queueCategory === 'arena' && p.placement && p.placement >= 1 && p.placement <= 8) {
          actual = Math.max(0, Math.min(1, 1 - (p.placement - 1) / 7))
        }

        // Bounded individual performance nudge (±0.12 outcome equivalent)
        const perfDiff = (p.perfScore ?? avgPerf) - avgPerf
        const perfNudge = Math.max(-0.12, Math.min(0.12, perfDiff / 120))

        // Dynamic K-factor based on uncertainty
        const kFactor = Math.max(14, Math.min(34, 14 + node.sigma * 0.08))
        const delta = kFactor * (actual - expected + perfNudge)

        node.mu = Math.max(650, Math.min(3000, node.mu + delta))
        node.sigma = Math.max(42, node.sigma * 0.935)
      }
    }

    // Build sorted profiles & percentiles
    const activeNodes = Array.from(nodes.values()).filter(
      (n) => n.games > 0 || n.rankAnchor !== null
    )
    activeNodes.sort((a, b) => b.mu - a.mu || b.games - a.games)

    const total = activeNodes.length
    const now = Date.now()

    const profiles: PlayerMmrProfile[] = activeNodes.map((n, idx) => {
      const mmr = Math.round(n.mu)
      const tier = mmrToEquivalentTier(mmr)
      const confidence: MmrConfidence =
        n.games >= 10 || (n.games >= 5 && n.rankAnchor !== null)
          ? 'high'
          : n.games >= 3 || n.rankAnchor !== null
            ? 'medium'
            : 'low'

      const percentile =
        total <= 1 ? 100 : Number((((total - 1 - idx) / (total - 1)) * 100).toFixed(1))

      return {
        puuid: n.puuid,
        gameName: n.gameName,
        tagLine: n.tagLine,
        queueCategory,
        mmr,
        uncertainty: Math.round(n.sigma),
        equivalentTier: tier.label,
        tierColor: tier.color,
        confidence,
        games: n.games,
        wins: n.wins,
        winRate: n.games > 0 ? Number(((n.wins / n.games) * 100).toFixed(1)) : 0,
        lobbyAvgMmr:
          n.lobbyMmrCount > 0 ? Math.round(n.lobbyMmrSum / n.lobbyMmrCount) : mmr,
        rankAnchor: n.rankAnchor,
        percentile,
        updatedAt: now
      }
    })

    this.db.saveMmrSnapshot(queueCategory, profiles, matchMmrs)

    this.lastComputeMs = Math.max(1, Date.now() - startMs)

    const distribution = DISTRIBUTION_BUCKETS.map((b) => ({
      tierLabel: b.label,
      minMmr: b.minMmr,
      count: profiles.filter((p) => p.mmr >= b.minMmr && p.mmr <= b.maxMmr).length
    }))

    const selfProfile = trackedPuuid
      ? profiles.find((p) => p.puuid === trackedPuuid) ?? null
      : null

    return {
      queueCategory,
      totalPlayers: profiles.length,
      totalMatchesUsed: matches.length,
      anchoredPlayers: profiles.filter((p) => p.rankAnchor !== null).length,
      computeMs: this.lastComputeMs,
      selfProfile,
      leaderboard: profiles.slice(0, 150),
      distribution
    }
  }

  public recomputeAllCategories(
    trackedPuuid: string | null = null,
    returnCategory: QueueFilter = 'all'
  ): MmrSystemSummary {
    const categories: QueueFilter[] = ['hex-aram', 'arena', 'aram', 'ranked', 'all']
    let targetSummary: MmrSystemSummary | null = null
    this.db.beginBatch()
    try {
      for (const cat of categories) {
        const res = this.recomputeCategory(cat, trackedPuuid)
        if (cat === returnCategory) targetSummary = res
      }
      if (!targetSummary) {
        targetSummary = this.recomputeCategory(returnCategory, trackedPuuid)
      }
    } finally {
      this.db.endBatch(true)
    }
    return targetSummary
  }
}
