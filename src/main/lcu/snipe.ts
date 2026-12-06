import { EventEmitter } from 'events'
import type { ChampSnipeConfig, ChampSnipeResultEvent } from '@shared/types'
import type { LcuConnector } from './connector'
import type { LcuService } from './service'
import type { MetadataManager } from '../assets/metadata'

interface RawChampSelectAction {
  id?: number
  actorCellId?: number
  championId?: number
  type?: string
  completed?: boolean
  isInProgress?: boolean
}

interface RawChampSelectPlayer {
  cellId?: number
  championId?: number
  championPickIntent?: number
}

interface RawChampSelectSession {
  localPlayerCellId?: number
  benchEnabled?: boolean
  benchChampions?: Array<{ championId?: number }>
  myTeam?: RawChampSelectPlayer[]
  theirTeam?: RawChampSelectPlayer[]
  actions?: RawChampSelectAction[][]
  bans?: {
    myTeamBans?: number[]
    theirTeamBans?: number[]
  }
  timer?: {
    phase?: string
  }
}

export class ChampSelectSnipeEngine extends EventEmitter {
  private config: ChampSnipeConfig = {
    enabled: false,
    championIds: [],
    autoLock: true,
    benchSnipe: true,
    disableAfterSuccess: true
  }
  private pollTimer: NodeJS.Timeout | null = null
  private inChampSelect = false
  private inFlight = false
  private lastActionAttemptAt = 0
  private lastFailedKey = ''
  private lastFailedAt = 0
  private pickableSet: Set<number> | null = null
  private pickableFetchedAt = 0

  constructor(
    private readonly connector: LcuConnector,
    private readonly lcuService: LcuService,
    private readonly metadataManager: MetadataManager
  ) {
    super()
  }

  public getConfig(): ChampSnipeConfig {
    return {
      ...this.config,
      championIds: [...this.config.championIds]
    }
  }

  public setConfig(next: ChampSnipeConfig): void {
    this.config = {
      enabled: Boolean(next.enabled),
      championIds: Array.isArray(next.championIds)
        ? Array.from(new Set(next.championIds.filter((id) => Number.isFinite(id) && id > 0))).slice(
            0,
            6
          )
        : [],
      autoLock: next.autoLock !== false,
      benchSnipe: next.benchSnipe !== false,
      disableAfterSuccess: next.disableAfterSuccess !== false
    }
    this.lastFailedKey = ''
    this.syncPolling()

    if (this.inChampSelect && this.config.enabled && this.config.championIds.length > 0) {
      void this.pollOnce()
    }
  }

  public onGameflowPhase(phase: string): void {
    const entering = phase === 'ChampSelect'
    if (entering !== this.inChampSelect) {
      this.inChampSelect = entering
      this.pickableSet = null
      this.pickableFetchedAt = 0
      this.lastFailedKey = ''
      this.syncPolling()
      if (entering && this.config.enabled && this.config.championIds.length > 0) {
        void this.pollOnce()
      }
    }
  }

  /**
   * Called directly from LCU WebSocket OnJsonApiEvent_lol-champ-select_v1_session
   * with 0ms debounce for instant reaction to bench drops or pick-turn transitions.
   */
  public onWsSessionPayload(rawData: unknown): void {
    if (!this.config.enabled || this.config.championIds.length === 0) return
    if (!rawData || typeof rawData !== 'object') return
    const session = rawData as RawChampSelectSession
    if (typeof session.localPlayerCellId !== 'number') return
    this.inChampSelect = true
    this.syncPolling()
    void this.evaluateSession(session)
  }

  public dispose(): void {
    this.stopPolling()
  }

  private syncPolling(): void {
    const shouldPoll =
      this.inChampSelect && this.config.enabled && this.config.championIds.length > 0
    if (shouldPoll && !this.pollTimer) {
      this.pollTimer = setInterval(() => {
        void this.pollOnce()
      }, 180)
    } else if (!shouldPoll && this.pollTimer) {
      this.stopPolling()
    }
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  private async pollOnce(): Promise<void> {
    if (!this.config.enabled || this.config.championIds.length === 0) return
    if (this.inFlight) return
    try {
      const res = await this.connector.request<RawChampSelectSession>(
        'GET',
        '/lol-champ-select/v1/session'
      )
      if (res.status >= 200 && res.status < 300 && res.data) {
        await this.evaluateSession(res.data)
      }
    } catch {
      // session ended or LCU disconnected
    }
  }

  private async ensurePickableSet(): Promise<Set<number> | null> {
    if (this.pickableSet && Date.now() - this.pickableFetchedAt < 15000) {
      return this.pickableSet
    }
    const ids = await this.lcuService.getPickableChampionIds()
    if (ids.length > 0) {
      this.pickableSet = new Set(ids)
      this.pickableFetchedAt = Date.now()
      return this.pickableSet
    }
    return null
  }

  private emitSniped(championId: number, mode: ChampSnipeResultEvent['mode']): void {
    const champName =
      this.metadataManager.getBundle().champions[championId]?.name ?? `英雄 #${championId}`
    const evt: ChampSnipeResultEvent = {
      championId,
      championName: champName,
      mode,
      timestamp: Date.now()
    }
    this.emit('sniped', evt)
  }

  private disarmAfterSuccess(): void {
    if (!this.config.disableAfterSuccess) return
    this.config = { ...this.config, enabled: false }
    this.stopPolling()
    this.emit('config-changed', this.getConfig())
  }

  private async evaluateSession(session: RawChampSelectSession): Promise<void> {
    if (!this.config.enabled || this.config.championIds.length === 0) return
    if (this.inFlight) return

    const now = Date.now()
    if (now - this.lastActionAttemptAt < 160) return

    const localCellId = session.localPlayerCellId
    if (typeof localCellId !== 'number') return

    const myTeam = Array.isArray(session.myTeam) ? session.myTeam : []
    const mySlot = myTeam.find((p) => p.cellId === localCellId)
    if (!mySlot) return

    this.inFlight = true
    try {
      // ------------------------------------------------------------------
      // Mode 1: ARAM / 海克斯大乱斗 — Bench Instant Snipe
      // ------------------------------------------------------------------
      if (session.benchEnabled) {
        if (!this.config.benchSnipe) return

        const myCurrentId = Number(mySlot.championId ?? 0)
        const myRank = this.config.championIds.indexOf(myCurrentId)
        // Already holding our #1 favorite — never swap away
        if (myRank === 0) return

        const benchIds = new Set(
          (session.benchChampions ?? [])
            .map((b) => Number(b.championId ?? 0))
            .filter((id) => id > 0)
        )
        if (benchIds.size === 0) return

        // Only swap for a champion with strictly higher priority than what we currently hold
        const searchLimit = myRank === -1 ? this.config.championIds.length : myRank
        for (let i = 0; i < searchLimit; i++) {
          const targetId = this.config.championIds[i]
          if (!benchIds.has(targetId)) continue

          const failKey = `bench:${targetId}`
          if (failKey === this.lastFailedKey && Date.now() - this.lastFailedAt < 1000) {
            continue
          }

          this.lastActionAttemptAt = Date.now()
          const ok = await this.lcuService.swapBenchChampion(targetId)
          if (ok) {
            this.lastFailedKey = ''
            this.emitSniped(targetId, 'bench')
            this.disarmAfterSuccess()
            return
          } else {
            this.lastFailedKey = failKey
            this.lastFailedAt = Date.now()
          }
        }
        return
      }

      // ------------------------------------------------------------------
      // Mode 2: Blind Pick / Draft / Ranked / Arena — Instant Pick & Lock
      // ------------------------------------------------------------------
      const flatActions = (session.actions ?? []).flat()
      const myPick = flatActions.find(
        (a) => a.actorCellId === localCellId && a.type === 'pick' && !a.completed
      )
      if (!myPick || typeof myPick.id !== 'number') return

      const unavailable = new Set<number>()
      for (const id of session.bans?.myTeamBans ?? []) if (id > 0) unavailable.add(id)
      for (const id of session.bans?.theirTeamBans ?? []) if (id > 0) unavailable.add(id)
      for (const a of flatActions) {
        const cid = Number(a.championId ?? 0)
        if (cid <= 0) continue
        if (a.type === 'ban' && a.completed) unavailable.add(cid)
        if (a.type === 'pick' && a.actorCellId !== localCellId) unavailable.add(cid)
      }
      for (const p of [...myTeam, ...(session.theirTeam ?? [])]) {
        if (p.cellId !== localCellId && p.championId && p.championId > 0) {
          unavailable.add(p.championId)
        }
      }

      const pickable = await this.ensurePickableSet()
      let targetId: number | null = null
      for (const cid of this.config.championIds) {
        if (unavailable.has(cid)) continue
        if (pickable && !pickable.has(cid)) continue
        targetId = cid
        break
      }
      if (!targetId) return

      const phase = String(session.timer?.phase ?? '').toUpperCase()
      const isMyTurn = Boolean(myPick.isInProgress)

      // During Draft PLANNING phase, pre-hover our target so teammates don't ban it
      if (!isMyTurn) {
        if (phase === 'PLANNING' && Number(mySlot.championPickIntent ?? 0) !== targetId) {
          const failKey = `intent:${myPick.id}:${targetId}`
          if (failKey === this.lastFailedKey && Date.now() - this.lastFailedAt < 1500) return
          this.lastActionAttemptAt = Date.now()
          const ok = await this.lcuService.pickOrLockChampion(myPick.id, targetId, false)
          if (!ok) {
            this.lastFailedKey = failKey
            this.lastFailedAt = Date.now()
          }
        }
        return
      }

      // It IS our active pick turn!
      const alreadyHovered = Number(myPick.championId ?? 0) === targetId
      if (alreadyHovered && !this.config.autoLock) {
        return
      }

      const failKey = `pick:${myPick.id}:${targetId}:${this.config.autoLock ? 1 : 0}`
      if (failKey === this.lastFailedKey && Date.now() - this.lastFailedAt < 1000) return

      this.lastActionAttemptAt = Date.now()
      const ok = await this.lcuService.pickOrLockChampion(myPick.id, targetId, this.config.autoLock)
      if (ok) {
        this.lastFailedKey = ''
        this.emitSniped(targetId, this.config.autoLock ? 'lock' : 'pick')
        if (this.config.autoLock) {
          this.disarmAfterSuccess()
        }
      } else {
        this.lastFailedKey = failKey
        this.lastFailedAt = Date.now()
      }
    } finally {
      this.inFlight = false
    }
  }
}
