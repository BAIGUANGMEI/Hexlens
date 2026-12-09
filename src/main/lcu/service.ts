import { classifyQueue, isCustomOrPracticeMatch } from '@shared/queues'
import { detectPremadeGroups, enrichMatchParticipants } from '@shared/scoring'
import type {
  LivePlayerAnalysis,
  LiveSessionSnapshot,
  MatchPageResult,
  MatchSummary,
  ParticipantRecord,
  RankedTierInfo,
  SummonerProfile,
  SyncProgressState
} from '@shared/types'
import type { LcuConnector } from './connector'
import type { LocalDatabase } from '../db/store'

interface RawSummoner {
  puuid?: string
  summonerId?: number
  gameName?: string
  tagLine?: string
  displayName?: string
  profileIconId?: number
  summonerLevel?: number
}

interface RawRankedStats {
  queueMap?: Record<
    string,
    {
      queueType?: string
      tier?: string
      division?: string
      leaguePoints?: number
      wins?: number
      losses?: number
    }
  >
}

interface RawMatchParticipant {
  participantId?: number
  teamId?: number
  championId?: number
  spell1Id?: number
  spell2Id?: number
  stats?: Record<string, unknown>
}

interface RawParticipantIdentity {
  participantId?: number
  player?: {
    puuid?: string
    summonerId?: number
    gameName?: string
    tagLine?: string
    summonerName?: string
  }
}

interface RawGame {
  gameId?: number
  queueId?: number
  gameType?: string
  gameMode?: string
  gameCreation?: number
  gameDuration?: number
  participantIdentities?: RawParticipantIdentity[]
  participants?: RawMatchParticipant[]
}

interface RawChampSelectSession {
  myTeam?: Array<{
    cellId: number
    puuid?: string
    summonerId?: number
    assignedPosition?: string
    championId?: number
    championPickIntent?: number
  }>
  benchChampions?: Array<{
    championId?: number
  }>
  localPlayerCellId?: number
}

interface RawGameflowPlayer {
  puuid?: string
  summonerId?: number
  summonerName?: string
  championId?: number
  profileIconId?: number
  selectedPosition?: string
}

interface RawGameflowSession {
  gameData?: {
    queue?: { id?: number }
    teamOne?: RawGameflowPlayer[]
    teamTwo?: RawGameflowPlayer[]
    playerChampionSelections?: Array<{
      puuid?: string
      summonerInternalName?: string
      championId?: number
    }>
  }
}

function asNumber(value: unknown, fallback = 0): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function parseRankedTier(entry?: {
  queueType?: string
  tier?: string
  division?: string
  leaguePoints?: number
  wins?: number
  losses?: number
}): RankedTierInfo | null {
  if (!entry || !entry.tier || entry.tier === 'NONE' || entry.tier === 'UNRANKED') {
    return null
  }
  return {
    queueType: entry.queueType ?? '',
    tier: entry.tier,
    division: entry.division ?? '',
    leaguePoints: asNumber(entry.leaguePoints),
    wins: asNumber(entry.wins),
    losses: asNumber(entry.losses)
  }
}

function normalizeSummoner(raw: RawSummoner, ranked?: RawRankedStats | null): SummonerProfile {
  const gameName = raw.gameName || raw.displayName || '未知召唤师'
  const tagLine = raw.tagLine || ''
  return {
    puuid: raw.puuid ?? '',
    summonerId: raw.summonerId,
    gameName,
    tagLine,
    displayName: tagLine ? `${gameName}#${tagLine}` : gameName,
    profileIconId: asNumber(raw.profileIconId, 29),
    summonerLevel: asNumber(raw.summonerLevel, 1),
    rankedSolo: parseRankedTier(ranked?.queueMap?.RANKED_SOLO_5x5),
    rankedFlex: parseRankedTier(ranked?.queueMap?.RANKED_FLEX_SR)
  }
}

export function normalizeRawGame(raw: RawGame, focusPuuid?: string): MatchSummary {
  const identityMap = new Map<number, RawParticipantIdentity['player']>()
  for (const ident of raw.participantIdentities ?? []) {
    if (ident.participantId !== undefined) {
      identityMap.set(ident.participantId, ident.player)
    }
  }

  const baseParticipants: ParticipantRecord[] = (raw.participants ?? []).map((p, idx) => {
    const pid = p.participantId ?? idx + 1
    const player = identityMap.get(pid)
    const stats = p.stats ?? {}

    const items = [
      asNumber(stats.item0),
      asNumber(stats.item1),
      asNumber(stats.item2),
      asNumber(stats.item3),
      asNumber(stats.item4),
      asNumber(stats.item5),
      asNumber(stats.item6)
    ]

    const augments = [
      asNumber(stats.playerAugment1),
      asNumber(stats.playerAugment2),
      asNumber(stats.playerAugment3),
      asNumber(stats.playerAugment4),
      asNumber(stats.playerAugment5),
      asNumber(stats.playerAugment6)
    ].filter((id) => id > 0)

    const placement = asNumber(stats.subteamPlacement || stats.placement, 0) || undefined
    const winRaw = Boolean(stats.win)
    const isArenaWin = placement !== undefined ? placement <= 4 : winRaw

    return {
      puuid: player?.puuid ?? '',
      summonerId: player?.summonerId,
      gameName: player?.gameName || player?.summonerName || `玩家 ${pid}`,
      tagLine: player?.tagLine || '',
      teamId: asNumber(p.teamId, 100),
      championId: asNumber(p.championId, 1),
      spell1Id: asNumber(p.spell1Id, 4),
      spell2Id: asNumber(p.spell2Id, 14),
      win: raw.queueId === 1700 || raw.queueId === 1710 ? isArenaWin : winRaw,
      kills: asNumber(stats.kills),
      deaths: asNumber(stats.deaths),
      assists: asNumber(stats.assists),
      champLevel: asNumber(stats.champLevel, 1),
      totalDamageDealtToChampions: asNumber(stats.totalDamageDealtToChampions),
      totalDamageTaken: asNumber(stats.totalDamageTaken),
      totalHeal: asNumber(stats.totalHeal),
      goldEarned: asNumber(stats.goldEarned),
      cs: asNumber(stats.totalMinionsKilled) + asNumber(stats.neutralMinionsKilled),
      items,
      augments,
      placement,
      subteamPlacement: asNumber(stats.subteamPlacement, 0) || undefined,
      playerSubteamId: asNumber(stats.playerSubteamId, 0) || undefined
    }
  })

  const hasAnyAugments = baseParticipants.some((p) => p.augments.length > 0)
  const queueId = asNumber(raw.queueId)
  const gameMode = raw.gameMode ?? ''
  const classification = classifyQueue(queueId, gameMode, hasAnyAugments)

  const participants = enrichMatchParticipants(baseParticipants, classification.category)

  const focusParticipant =
    (focusPuuid ? participants.find((p) => p.puuid === focusPuuid) : undefined) ??
    participants[0] ?? {
      puuid: focusPuuid ?? '',
      gameName: '未知玩家',
      tagLine: '',
      teamId: 100,
      championId: 1,
      spell1Id: 4,
      spell2Id: 14,
      win: false,
      kills: 0,
      deaths: 0,
      assists: 0,
      champLevel: 1,
      totalDamageDealtToChampions: 0,
      totalDamageTaken: 0,
      totalHeal: 0,
      goldEarned: 0,
      cs: 0,
      items: [0, 0, 0, 0, 0, 0, 0],
      augments: []
    }

  return {
    gameId: asNumber(raw.gameId),
    queueId,
    queueName: classification.name,
    queueCategory: classification.category,
    gameMode,
    gameCreation: asNumber(raw.gameCreation, Date.now()),
    gameDuration: asNumber(raw.gameDuration, 0),
    focusParticipant,
    participants,
    isDetailLoaded: participants.length > 1
  }
}

export class LcuService {
  constructor(
    private readonly connector: LcuConnector,
    private readonly db: LocalDatabase
  ) {}

  public async acceptReadyCheck(): Promise<boolean> {
    try {
      const res = await this.connector.request('POST', '/lol-matchmaking/v1/ready-check/accept')
      return res.status >= 200 && res.status < 300
    } catch {
      return false
    }
  }

  public async swapBenchChampion(championId: number): Promise<boolean> {
    try {
      const res = await this.connector.request(
        'POST',
        `/lol-champ-select/v1/session/bench/swap/${championId}`
      )
      return res.status >= 200 && res.status < 300
    } catch {
      return false
    }
  }

  public async pickOrLockChampion(
    actionId: number,
    championId: number,
    completed: boolean
  ): Promise<boolean> {
    try {
      const res = await this.connector.request(
        'PATCH',
        `/lol-champ-select/v1/session/actions/${actionId}`,
        { championId, completed }
      )
      return res.status >= 200 && res.status < 300
    } catch {
      return false
    }
  }

  public async getPickableChampionIds(): Promise<number[]> {
    try {
      const res = await this.connector.request<number[]>(
        'GET',
        '/lol-champ-select/v1/pickable-champion-ids'
      )
      if (res.status >= 200 && res.status < 300 && Array.isArray(res.data)) {
        return res.data
      }
    } catch {
      // ignore
    }
    return []
  }

  public async getCurrentSummoner(): Promise<SummonerProfile> {
    const res = await this.connector.request<RawSummoner>('GET', '/lol-summoner/v1/current-summoner')
    if (res.status < 200 || res.status >= 300 || !res.data?.puuid) {
      throw new Error('无法读取当前登录的召唤师信息')
    }
    const ranked = await this.fetchRankedStats(res.data.puuid)
    const profile = normalizeSummoner(res.data, ranked)
    this.db.upsertSummoner(profile)
    return profile
  }

  public async lookupSummoner(query: string): Promise<SummonerProfile> {
    const trimmed = query.trim().replace(/＃/g, '#')
    if (!trimmed) {
      throw new Error('请输入「游戏名#标签」进行查询')
    }

    const hashIdx = trimmed.lastIndexOf('#')
    const gameName = hashIdx > 0 ? trimmed.slice(0, hashIdx).trim() : trimmed
    const tagLine = hashIdx > 0 ? trimmed.slice(hashIdx + 1).trim() : ''

    let foundRaw: RawSummoner | null = null

    if (tagLine) {
      try {
        const aliasRes = await this.connector.request<{ puuid?: string }>(
          'GET',
          `/lol-summoner/v1/alias/lookup?gameName=${encodeURIComponent(gameName)}&tagLine=${encodeURIComponent(tagLine)}`
        )
        if (aliasRes.status === 200 && aliasRes.data?.puuid) {
          const byPuuid = await this.connector.request<RawSummoner>(
            'GET',
            `/lol-summoner/v2/summoners/puuid/${encodeURIComponent(aliasRes.data.puuid)}`
          )
          if (byPuuid.status === 200 && byPuuid.data?.puuid) {
            foundRaw = byPuuid.data
          }
        }
      } catch {
        // fallback below
      }
    }

    if (!foundRaw) {
      const lookupName = tagLine ? `${gameName}#${tagLine}` : gameName
      const res = await this.connector.request<RawSummoner>(
        'GET',
        `/lol-summoner/v1/summoners?name=${encodeURIComponent(lookupName)}`
      )
      if (res.status === 200 && res.data?.puuid) {
        foundRaw = res.data
      }
    }

    if (!foundRaw?.puuid) {
      throw new Error(`未找到玩家「${trimmed}」，请确认游戏名#标签拼写正确且位于当前可查大区`)
    }

    const ranked = await this.fetchRankedStats(foundRaw.puuid)
    const profile = normalizeSummoner(foundRaw, ranked)
    this.db.upsertSummoner(profile)
    return profile
  }

  public async getSummonerByPuuid(puuid: string): Promise<SummonerProfile | null> {
    try {
      const res = await this.connector.request<RawSummoner>(
        'GET',
        `/lol-summoner/v2/summoners/puuid/${encodeURIComponent(puuid)}`
      )
      if (res.status !== 200 || !res.data?.puuid) return null
      const ranked = await this.fetchRankedStats(res.data.puuid)
      const profile = normalizeSummoner(res.data, ranked)
      this.db.upsertSummoner(profile)
      return profile
    } catch {
      return null
    }
  }

  public async getMatchHistory(puuid: string, count = 20, begIndex = 0): Promise<MatchSummary[]> {
    const page = await this.getMatchHistoryPage(puuid, begIndex, count)
    return page.matches
  }

  public async getMatchHistoryPage(
    puuid: string,
    begIndex = 0,
    pageSize = 20
  ): Promise<MatchPageResult> {
    const safeBeg = Math.max(0, begIndex)
    const safeSize = Math.max(1, Math.min(20, pageSize))
    const endIndex = safeBeg + safeSize - 1

    const res = await this.connector.request<{
      games?: { games?: RawGame[] }
    }>(
      'GET',
      `/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches?begIndex=${safeBeg}&endIndex=${endIndex}`
    )

    if (res.status < 200 || res.status >= 300) {
      throw new Error('拉取战绩列表失败（可能对方隐藏战绩或大区接口受限）')
    }

    const rawGames = res.data?.games?.games ?? []
    const summaries: MatchSummary[] = []

    this.db.beginBatch()
    try {
      for (const rawGame of rawGames) {
        if (isCustomOrPracticeMatch(rawGame)) continue
        const gameId = asNumber(rawGame.gameId)
        if (!gameId) continue

        const cached = this.db.getMatchById(gameId, puuid)
        if (cached && cached.isDetailLoaded) {
          summaries.push(cached)
          continue
        }

        const normalized = normalizeRawGame(rawGame, puuid)
        if (!normalized.isDetailLoaded) {
          try {
            const detail = await this.getMatchDetail(gameId, puuid)
            summaries.push(detail)
            continue
          } catch {
            // keep summary fallback
          }
        }

        this.db.saveMatch(normalized)
        summaries.push(normalized)
      }
    } finally {
      this.db.endBatch()
    }

    const nextOffset = safeBeg + rawGames.length
    const hasMore = rawGames.length >= safeSize && nextOffset < 200

    return {
      matches: summaries,
      fromCache: false,
      hasMore,
      nextOffset
    }
  }

  public async deepSyncMatches(
    puuid: string,
    maxMatches = 200,
    onProgress?: (progress: SyncProgressState) => void
  ): Promise<{ totalFetched: number; newSaved: number }> {
    const pageSize = 20
    const maxPages = Math.ceil(Math.min(200, Math.max(20, maxMatches)) / pageSize)
    let totalFetched = 0
    let newSaved = 0

    this.db.beginBatch()
    try {
      for (let page = 1; page <= maxPages; page++) {
        const begIndex = (page - 1) * pageSize
        onProgress?.({
          active: true,
          page,
          maxPages,
          totalFetched,
          newSaved
        })

        let rawGames: RawGame[] = []
        try {
          const res = await this.connector.request<{ games?: { games?: RawGame[] } }>(
            'GET',
            `/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches?begIndex=${begIndex}&endIndex=${begIndex + pageSize - 1}`
          )
          if (res.status < 200 || res.status >= 300) break
          rawGames = res.data?.games?.games ?? []
        } catch {
          break
        }

        if (rawGames.length === 0) break

        for (const rawGame of rawGames) {
          if (isCustomOrPracticeMatch(rawGame)) continue
          const gameId = asNumber(rawGame.gameId)
          if (!gameId) continue
          totalFetched += 1

          const alreadyHad = this.db.hasMatch(gameId)
          const cached = alreadyHad ? this.db.getMatchById(gameId, puuid) : null
          if (cached && cached.isDetailLoaded) {
            continue
          }

          try {
            const normalized = normalizeRawGame(rawGame, puuid)
            if (!normalized.isDetailLoaded) {
              await this.getMatchDetail(gameId, puuid)
            } else {
              this.db.saveMatch(normalized)
            }
            if (!alreadyHad) newSaved += 1
          } catch {
            const normalized = normalizeRawGame(rawGame, puuid)
            this.db.saveMatch(normalized)
            if (!alreadyHad) newSaved += 1
          }
        }

        onProgress?.({
          active: true,
          page,
          maxPages,
          totalFetched,
          newSaved
        })

        if (rawGames.length < pageSize) break

        // Brief delay between pages to avoid LCU rate limits
        await new Promise((resolve) => setTimeout(resolve, 240))
      }
    } finally {
      this.db.endBatch(true)
    }

    onProgress?.({
      active: false,
      page: maxPages,
      maxPages,
      totalFetched,
      newSaved
    })

    return { totalFetched, newSaved }
  }

  public async getMatchDetail(gameId: number, focusPuuid?: string): Promise<MatchSummary> {
    const cached = this.db.getMatchById(gameId, focusPuuid)
    if (cached && cached.isDetailLoaded) {
      return cached
    }

    const res = await this.connector.request<RawGame>('GET', `/lol-match-history/v1/games/${gameId}`)
    if (res.status < 200 || res.status >= 300 || !res.data?.gameId) {
      throw new Error(`无法加载对局 #${gameId} 的详细数据`)
    }

    const normalized = normalizeRawGame(res.data, focusPuuid)
    this.db.saveMatch(normalized)
    return normalized
  }

  public async getLiveSessionSnapshot(): Promise<LiveSessionSnapshot> {
    const status = this.connector.getStatus()
    const phase = status.gameflowPhase

    if (phase === 'ChampSelect') {
      this.db.beginBatch()
      try {
        return await this.buildChampSelectSnapshot(phase)
      } finally {
        this.db.endBatch()
      }
    }

    if (phase === 'InProgress' || phase === 'GameStart' || phase === 'Reconnect') {
      this.db.beginBatch()
      try {
        return await this.buildInProgressSnapshot(phase)
      } finally {
        this.db.endBatch()
      }
    }

    return {
      mode: 'idle',
      gameflowPhase: phase,
      queueId: 0,
      queueName: '未在对局中',
      allyTeam: [],
      enemyTeam: [],
      benchChampionIds: [],
      updatedAt: Date.now()
    }
  }

  private async buildChampSelectSnapshot(phase: string): Promise<LiveSessionSnapshot> {
    const sessionRes = await this.connector.request<RawChampSelectSession>(
      'GET',
      '/lol-champ-select/v1/session'
    )

    if (sessionRes.status !== 200 || !sessionRes.data?.myTeam) {
      return {
        mode: 'idle',
        gameflowPhase: phase,
        queueId: 0,
        queueName: '未检测到选人会话',
        allyTeam: [],
        enemyTeam: [],
        benchChampionIds: [],
        updatedAt: Date.now()
      }
    }

    let queueId = 0
    try {
      const flowSession = await this.connector.request<RawGameflowSession>(
        'GET',
        '/lol-gameflow/v1/session'
      )
      queueId = asNumber(flowSession.data?.gameData?.queue?.id)
    } catch {
      queueId = 0
    }

    const queueInfo = classifyQueue(queueId)
    const myTeam = sessionRes.data.myTeam ?? []
    const localCellId = sessionRes.data.localPlayerCellId
    const benchChampionIds = (sessionRes.data.benchChampions ?? [])
      .map((b) => asNumber(b.championId))
      .filter((id) => id > 0)

    const rawAllies = await Promise.all(
      myTeam.map((slot) =>
        this.analyzeLiveSlot({
          cellId: slot.cellId,
          teamId: 100,
          puuid: slot.puuid ?? '',
          summonerId: slot.summonerId ?? 0,
          fallbackName: `队友 #${slot.cellId + 1}`,
          assignedPosition: slot.assignedPosition ?? '',
          selectedChampionId: slot.championId ?? 0,
          championPickIntent: slot.championPickIntent ?? 0,
          isSelf: slot.cellId === localCellId
        })
      )
    )

    return {
      mode: 'champ-select',
      gameflowPhase: phase,
      queueId,
      queueName: queueInfo.name,
      allyTeam: detectPremadeGroups(rawAllies),
      enemyTeam: [],
      benchChampionIds,
      updatedAt: Date.now()
    }
  }

  private async buildInProgressSnapshot(phase: string): Promise<LiveSessionSnapshot> {
    const flowRes = await this.connector.request<RawGameflowSession>(
      'GET',
      '/lol-gameflow/v1/session'
    )

    const gameData = flowRes.data?.gameData
    if (flowRes.status !== 200 || !gameData) {
      return {
        mode: 'idle',
        gameflowPhase: phase,
        queueId: 0,
        queueName: '无法读取对局会话',
        allyTeam: [],
        enemyTeam: [],
        benchChampionIds: [],
        updatedAt: Date.now()
      }
    }

    let selfPuuid = ''
    try {
      const me = await this.getCurrentSummoner()
      selfPuuid = me.puuid
    } catch {
      selfPuuid = ''
    }

    const queueId = asNumber(gameData.queue?.id)
    const queueInfo = classifyQueue(queueId)

    const selectionMap = new Map<string, number>()
    for (const sel of gameData.playerChampionSelections ?? []) {
      if (sel.puuid && sel.championId) {
        selectionMap.set(sel.puuid, sel.championId)
      }
    }

    const teamOne = gameData.teamOne ?? []
    const teamTwo = gameData.teamTwo ?? []
    const isSelfInTwo = selfPuuid ? teamTwo.some((p) => p.puuid === selfPuuid) : false

    const rawAllyList = isSelfInTwo ? teamTwo : teamOne
    const rawEnemyList = isSelfInTwo ? teamOne : teamTwo

    const allyTeamRaw = await Promise.all(
      rawAllyList.map((player, idx) =>
        this.analyzeLiveSlot({
          cellId: idx,
          teamId: isSelfInTwo ? 200 : 100,
          puuid: player.puuid ?? '',
          summonerId: player.summonerId ?? 0,
          fallbackName: player.summonerName || `队友 #${idx + 1}`,
          assignedPosition: player.selectedPosition ?? '',
          selectedChampionId:
            player.championId || (player.puuid ? selectionMap.get(player.puuid) ?? 0 : 0),
          championPickIntent: 0,
          isSelf: Boolean(selfPuuid && player.puuid === selfPuuid)
        })
      )
    )

    const enemyTeamRaw = await Promise.all(
      rawEnemyList.map((player, idx) =>
        this.analyzeLiveSlot({
          cellId: idx + 5,
          teamId: isSelfInTwo ? 100 : 200,
          puuid: player.puuid ?? '',
          summonerId: player.summonerId ?? 0,
          fallbackName: player.summonerName || `对手 #${idx + 1}`,
          assignedPosition: player.selectedPosition ?? '',
          selectedChampionId:
            player.championId || (player.puuid ? selectionMap.get(player.puuid) ?? 0 : 0),
          championPickIntent: 0,
          isSelf: false
        })
      )
    )

    return {
      mode: 'in-progress',
      gameflowPhase: phase,
      queueId,
      queueName: queueInfo.name,
      allyTeam: detectPremadeGroups(allyTeamRaw),
      enemyTeam: detectPremadeGroups(enemyTeamRaw),
      benchChampionIds: [],
      updatedAt: Date.now()
    }
  }

  private async analyzeLiveSlot(slot: {
    cellId: number
    teamId: number
    puuid: string
    summonerId: number
    fallbackName: string
    assignedPosition: string
    selectedChampionId: number
    championPickIntent: number
    isSelf: boolean
  }): Promise<LivePlayerAnalysis> {
    let puuid = slot.puuid
    let profile: SummonerProfile | null = null

    if (puuid) {
      profile = await this.getSummonerByPuuid(puuid)
    } else if (slot.summonerId) {
      try {
        const byId = await this.connector.request<RawSummoner>(
          'GET',
          `/lol-summoner/v1/summoners/${slot.summonerId}`
        )
        if (byId.status === 200 && byId.data?.puuid) {
          puuid = byId.data.puuid
          profile = normalizeSummoner(byId.data)
          this.db.upsertSummoner(profile)
        }
      } catch {
        // ignore
      }
    }

    let recentMatches: MatchSummary[] = []
    if (puuid) {
      try {
        recentMatches = await this.getMatchHistory(puuid, 10)
      } catch {
        recentMatches = this.db.getCachedMatchesForPuuid(puuid, 10)
      }
    }

    return buildLivePlayerAnalysis({
      cellId: slot.cellId,
      teamId: slot.teamId,
      puuid,
      summonerId: slot.summonerId,
      gameName: profile?.gameName || slot.fallbackName,
      tagLine: profile?.tagLine || '',
      profileIconId: profile?.profileIconId ?? 29,
      assignedPosition: slot.assignedPosition,
      selectedChampionId: slot.selectedChampionId,
      championPickIntent: slot.championPickIntent,
      isSelf: slot.isSelf,
      recentMatches
    })
  }

  private async fetchRankedStats(puuid: string): Promise<RawRankedStats | null> {
    try {
      const res = await this.connector.request<RawRankedStats>(
        'GET',
        `/lol-ranked/v1/ranked-stats/${encodeURIComponent(puuid)}`
      )
      return res.status === 200 ? res.data : null
    } catch {
      return null
    }
  }
}

export function buildLivePlayerAnalysis(input: {
  cellId: number
  teamId: number
  puuid: string
  summonerId: number
  gameName: string
  tagLine: string
  profileIconId: number
  assignedPosition: string
  selectedChampionId: number
  championPickIntent: number
  isSelf: boolean
  recentMatches: MatchSummary[]
}): LivePlayerAnalysis {
  const matches = input.recentMatches
  const recentGames = matches.length
  const recentWins = matches.filter((m) => m.focusParticipant.win).length
  const winRate = recentGames > 0 ? Math.round((recentWins / recentGames) * 100) : 0

  let sumKills = 0
  let sumDeaths = 0
  let sumAssists = 0
  const champMap = new Map<number, { games: number; wins: number }>()

  for (const m of matches) {
    const p = m.focusParticipant
    sumKills += p.kills
    sumDeaths += p.deaths
    sumAssists += p.assists
    const prev = champMap.get(p.championId) ?? { games: 0, wins: 0 }
    prev.games += 1
    if (p.win) prev.wins += 1
    champMap.set(p.championId, prev)
  }

  const avgKills = recentGames > 0 ? Number((sumKills / recentGames).toFixed(1)) : 0
  const avgDeaths = recentGames > 0 ? Number((sumDeaths / recentGames).toFixed(1)) : 0
  const avgAssists = recentGames > 0 ? Number((sumAssists / recentGames).toFixed(1)) : 0
  const avgKda =
    recentGames > 0
      ? Number(((sumKills + sumAssists) / Math.max(1, sumDeaths)).toFixed(2))
      : 0

  const recentForm = matches.slice(0, 6).map((m) => m.focusParticipant.win)
  const recentGameIds = matches.map((m) => m.gameId)

  const topChampions = Array.from(champMap.entries())
    .map(([championId, stat]) => ({
      championId,
      games: stat.games,
      wins: stat.wins,
      winRate: Math.round((stat.wins / stat.games) * 100)
    }))
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
    .slice(0, 3)

  const tags: LivePlayerAnalysis['tags'] = []
  if (recentGames === 0) {
    tags.push({ label: '暂无公开战绩', tone: 'neutral' })
  } else {
    let winStreak = 0
    for (const w of recentForm) {
      if (w) winStreak++
      else break
    }
    let loseStreak = 0
    for (const w of recentForm) {
      if (!w) loseStreak++
      else break
    }

    if (winStreak >= 3) {
      tags.push({ label: `${winStreak} 连胜火热`, tone: 'positive' })
    } else if (loseStreak >= 3) {
      tags.push({ label: `${loseStreak} 连败注意`, tone: 'warning' })
    }

    if (winRate >= 65 && recentGames >= 5) {
      tags.push({ label: '大腿', tone: 'gold' })
    }
    if (avgKda >= 4.0) {
      tags.push({ label: '高 KDA', tone: 'positive' })
    }
    const hexCount = matches.filter(
      (m) => m.queueCategory === 'hex-aram' || m.queueCategory === 'arena'
    ).length
    if (hexCount >= Math.ceil(recentGames * 0.6)) {
      tags.push({ label: '海斗常客', tone: 'gold' })
    }
    if (tags.length === 0) {
      tags.push({ label: '状态平稳', tone: 'neutral' })
    }
  }

  return {
    cellId: input.cellId,
    teamId: input.teamId,
    puuid: input.puuid,
    summonerId: input.summonerId,
    gameName: input.gameName,
    tagLine: input.tagLine,
    profileIconId: input.profileIconId,
    assignedPosition: input.assignedPosition,
    selectedChampionId: input.selectedChampionId,
    championPickIntent: input.championPickIntent,
    isSelf: input.isSelf,
    recentGames,
    recentWins,
    winRate,
    avgKda,
    avgKills,
    avgDeaths,
    avgAssists,
    recentForm,
    recentGameIds,
    premade: null,
    topChampions,
    tags,
    recentMatches: matches.slice(0, 5)
  }
}
