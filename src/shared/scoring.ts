import type { LivePlayerAnalysis, ParticipantRecord, PremadeTag } from './types'

/**
 * Enrich all participants in a match with KP%, damage share, damage taken share,
 * composite performance score, and MVP / SVP badges.
 */
export function enrichMatchParticipants(
  participants: ParticipantRecord[],
  queueCategory: string
): ParticipantRecord[] {
  if (participants.length === 0) return participants

  const teamTotals = new Map<
    number,
    { kills: number; damage: number; taken: number; count: number }
  >()

  for (const p of participants) {
    const key = queueCategory === 'arena' && p.playerSubteamId ? p.playerSubteamId : p.teamId
    const cur = teamTotals.get(key) ?? { kills: 0, damage: 0, taken: 0, count: 0 }
    cur.kills += p.kills
    cur.damage += p.totalDamageDealtToChampions
    cur.taken += p.totalDamageTaken
    cur.count += 1
    teamTotals.set(key, cur)
  }

  const enriched = participants.map((p) => {
    const key = queueCategory === 'arena' && p.playerSubteamId ? p.playerSubteamId : p.teamId
    const totals = teamTotals.get(key) ?? { kills: 1, damage: 1, taken: 1, count: 1 }

    const kp =
      totals.kills > 0
        ? Math.min(100, Math.round(((p.kills + p.assists) / totals.kills) * 100))
        : 0
    const dmgShare =
      totals.damage > 0
        ? Math.min(100, Math.round((p.totalDamageDealtToChampions / totals.damage) * 100))
        : 0
    const takenShare =
      totals.taken > 0
        ? Math.min(100, Math.round((p.totalDamageTaken / totals.taken) * 100))
        : 0

    const kdaRatio = (p.kills + p.assists * 0.85) / Math.max(1, p.deaths)
    const healScore = Math.min(15, p.totalHeal / 1500)
    const score = Number(
      (
        Math.min(45, kdaRatio * 7.5) +
        kp * 0.25 +
        dmgShare * 0.55 +
        takenShare * 0.18 +
        healScore
      ).toFixed(1)
    )

    return {
      ...p,
      killParticipation: kp,
      damageShare: dmgShare,
      damageTakenShare: takenShare,
      perfScore: score,
      badge: null as 'MVP' | 'SVP' | null
    }
  })

  if (enriched.length >= 4 && queueCategory !== 'arena') {
    const winners = enriched.filter((p) => p.win)
    const losers = enriched.filter((p) => !p.win)

    if (winners.length > 0) {
      let bestWin = winners[0]
      for (const w of winners) {
        if ((w.perfScore ?? 0) > (bestWin.perfScore ?? 0)) bestWin = w
      }
      bestWin.badge = 'MVP'
    }

    if (losers.length > 0) {
      let bestLose = losers[0]
      for (const l of losers) {
        if ((l.perfScore ?? 0) > (bestLose.perfScore ?? 0)) bestLose = l
      }
      bestLose.badge = 'SVP'
    }
  } else if (queueCategory === 'arena' && enriched.length >= 2) {
    let best = enriched[0]
    for (const p of enriched) {
      if ((p.perfScore ?? 0) > (best.perfScore ?? 0)) best = p
    }
    best.badge = best.win ? 'MVP' : 'SVP'
  }

  return enriched
}

const PREMADE_LABELS = ['开黑 A', '开黑 B', '开黑 C']

/**
 * Detect premade clusters within a team by checking shared recent gameIds (>= 2 co-occurrences).
 */
export function detectPremadeGroups(players: LivePlayerAnalysis[]): LivePlayerAnalysis[] {
  const n = players.length
  if (n < 2) return players

  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  const union = (a: number, b: number): void => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }

  const gameSets = players.map((p) => new Set(p.recentGameIds))

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      let shared = 0
      for (const gid of gameSets[i]) {
        if (gameSets[j].has(gid)) {
          shared++
          if (shared >= 2) break
        }
      }
      if (shared >= 2) {
        union(i, j)
      }
    }
  }

  const clusters = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const root = find(i)
    const list = clusters.get(root) ?? []
    list.push(i)
    clusters.set(root, list)
  }

  const premadeByIndex = new Map<number, PremadeTag>()
  let groupCounter = 0
  for (const members of clusters.values()) {
    if (members.length < 2) continue
    const groupId = groupCounter + 1
    const sizeText =
      members.length === 2
        ? '双排'
        : members.length === 3
          ? '三排'
          : members.length === 4
            ? '四排'
            : '五排'
    const baseName = PREMADE_LABELS[groupCounter] ?? `开黑 ${groupId}`
    const tag: PremadeTag = {
      groupId,
      label: `${baseName} · ${sizeText}`,
      size: members.length
    }
    for (const idx of members) {
      premadeByIndex.set(idx, tag)
    }
    groupCounter++
  }

  return players.map((p, idx) => ({
    ...p,
    premade: premadeByIndex.get(idx) ?? null
  }))
}
