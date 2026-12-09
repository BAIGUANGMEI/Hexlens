import https from 'https'
import type { AugmentAdvisorMode, StaticMetadataBundle } from '@shared/types'
import type { LcuConnector } from './connector'

export interface ActiveChampionInfo {
  championId: number | null
  championName: string
  mode: AugmentAdvisorMode
  isAugmentMode: boolean
  rawGameMode: string
  queueId: number
  source: 'live-client' | 'champ-select' | 'gameflow' | 'none'
}

interface RawLiveAllGameData {
  activePlayer?: {
    riotId?: string
    riotIdGameName?: string
    summonerName?: string
  }
  allPlayers?: Array<{
    riotId?: string
    riotIdGameName?: string
    summonerName?: string
    championName?: string
    rawChampionName?: string
  }>
  gameData?: {
    gameMode?: string
  }
}

function fetchLiveClientJson<T>(path: string, timeoutMs = 1500): Promise<T | null> {
  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: 2999,
        path,
        method: 'GET',
        rejectUnauthorized: false,
        timeout: timeoutMs,
        headers: { Accept: 'application/json' }
      },
      (res) => {
        if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
          resolve(null)
          return
        }
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')) as T)
          } catch {
            resolve(null)
          }
        })
      }
    )
    req.on('timeout', () => {
      req.destroy()
      resolve(null)
    })
    req.on('error', () => resolve(null))
    req.end()
  })
}

function resolveChampionIdFromName(
  rawChampionName: string | undefined,
  displayChampionName: string | undefined,
  metadata: StaticMetadataBundle
): number | null {
  const keyCandidate = rawChampionName
    ? rawChampionName.replace(/^game_character_displayname_/i, '').trim().toLowerCase()
    : ''
  const nameCandidate = (displayChampionName ?? '').trim().toLowerCase()

  for (const champ of Object.values(metadata.champions)) {
    if (keyCandidate && champ.key.toLowerCase() === keyCandidate) {
      return champ.id
    }
    if (
      nameCandidate &&
      (champ.name.toLowerCase() === nameCandidate ||
        champ.title.toLowerCase() === nameCandidate ||
        champ.key.toLowerCase() === nameCandidate)
    ) {
      return champ.id
    }
  }
  return null
}

function inferModeFromGameMode(gameMode = '', queueId = 0): AugmentAdvisorMode {
  const upper = gameMode.toUpperCase()
  if (upper === 'CHERRY' || queueId === 1700 || queueId === 1710) {
    return 'arena'
  }
  return 'hex-aram'
}

export function isAugmentEligibleMode(gameMode = '', queueId = 0): boolean {
  const upper = gameMode.toUpperCase()
  if (
    upper === 'KIWI' ||
    upper.includes('MAYHEM') ||
    upper === 'CHERRY' ||
    queueId === 2400 ||
    queueId === 1700 ||
    queueId === 1710
  ) {
    return true
  }
  return false
}

export async function detectActiveChampion(
  connector: LcuConnector,
  metadata: StaticMetadataBundle,
  selfPuuid: string | null
): Promise<ActiveChampionInfo> {
  // 1. Try Riot official Live Client Data API (127.0.0.1:2999) when in-game
  const liveData = await fetchLiveClientJson<RawLiveAllGameData>('/liveclientdata/allgamedata')
  if (liveData?.activePlayer && Array.isArray(liveData.allPlayers)) {
    const activeRiotId = (liveData.activePlayer.riotId ?? '').toLowerCase()
    const activeName = (
      liveData.activePlayer.riotIdGameName ||
      liveData.activePlayer.summonerName ||
      ''
    ).toLowerCase()

    const matched = liveData.allPlayers.find((p) => {
      const pRiot = (p.riotId ?? '').toLowerCase()
      const pName = (p.riotIdGameName || p.summonerName || '').toLowerCase()
      return (activeRiotId && pRiot === activeRiotId) || (activeName && pName === activeName)
    })

    if (matched) {
      const champId = resolveChampionIdFromName(
        matched.rawChampionName,
        matched.championName,
        metadata
      )
      if (champId) {
        const rawMode = liveData.gameData?.gameMode ?? ''
        return {
          championId: champId,
          championName: metadata.champions[champId]?.name ?? matched.championName ?? `英雄 #${champId}`,
          mode: inferModeFromGameMode(rawMode),
          isAugmentMode: isAugmentEligibleMode(rawMode, 0),
          rawGameMode: rawMode,
          queueId: 0,
          source: 'live-client'
        }
      }
    }
  }

  // 2. Fallback to LCU ChampSelect / Gameflow session
  if (!connector.getStatus().connected) {
    return {
      championId: null,
      championName: '',
      mode: 'hex-aram',
      isAugmentMode: false,
      rawGameMode: '',
      queueId: 0,
      source: 'none'
    }
  }

  const phase = connector.getStatus().gameflowPhase

  if (phase === 'ChampSelect') {
    try {
      const [csRes, flowRes] = await Promise.all([
        connector.request<{
          localPlayerCellId?: number
          myTeam?: Array<{ cellId: number; championId?: number; championPickIntent?: number }>
        }>('GET', '/lol-champ-select/v1/session'),
        connector
          .request<{ gameData?: { queue?: { id?: number; gameMode?: string } } }>(
            'GET',
            '/lol-gameflow/v1/session'
          )
          .catch(() => null)
      ])
      const localSlot = csRes.data?.myTeam?.find(
        (m) => m.cellId === csRes.data?.localPlayerCellId
      )
      const champId = localSlot?.championId || localSlot?.championPickIntent || 0
      const queueId = flowRes?.data?.gameData?.queue?.id ?? 0
      const rawMode = flowRes?.data?.gameData?.queue?.gameMode ?? ''
      if (champId > 0) {
        return {
          championId: champId,
          championName: metadata.champions[champId]?.name ?? `英雄 #${champId}`,
          mode: inferModeFromGameMode(rawMode, queueId),
          isAugmentMode: isAugmentEligibleMode(rawMode, queueId),
          rawGameMode: rawMode,
          queueId,
          source: 'champ-select'
        }
      }
    } catch {
      // ignore
    }
  }

  try {
    const flowRes = await connector.request<{
      gameData?: {
        queue?: { id?: number; gameMode?: string }
        playerChampionSelections?: Array<{ puuid?: string; championId?: number }>
        teamOne?: Array<{ puuid?: string; championId?: number }>
        teamTwo?: Array<{ puuid?: string; championId?: number }>
      }
    }>('GET', '/lol-gameflow/v1/session')

    const gd = flowRes.data?.gameData
    if (gd && selfPuuid) {
      const sel = gd.playerChampionSelections?.find((s) => s.puuid === selfPuuid)
      const teamMatch = [...(gd.teamOne ?? []), ...(gd.teamTwo ?? [])].find(
        (p) => p.puuid === selfPuuid
      )
      const champId = sel?.championId || teamMatch?.championId || 0
      const queueId = gd.queue?.id ?? 0
      const rawMode = gd.queue?.gameMode ?? ''
      if (champId > 0) {
        return {
          championId: champId,
          championName: metadata.champions[champId]?.name ?? `英雄 #${champId}`,
          mode: inferModeFromGameMode(rawMode, queueId),
          isAugmentMode: isAugmentEligibleMode(rawMode, queueId),
          rawGameMode: rawMode,
          queueId,
          source: 'gameflow'
        }
      }
    }
  } catch {
    // ignore
  }

  return {
    championId: null,
    championName: '',
    mode: 'hex-aram',
    isAugmentMode: false,
    rawGameMode: '',
    queueId: 0,
    source: 'none'
  }
}
