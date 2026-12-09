import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppSettings,
  AugmentAdvisorMode,
  ChampSnipeConfig,
  ChampSnipeResultEvent,
  ChampionAugmentGuide,
  ChampionDrilldown,
  DbAugmentFullStat,
  DbMatchPage,
  DbMatchQueryParams,
  DbOverviewStats,
  DbPlayerPage,
  DbPlayerQueryParams,
  LcuConnectionState,
  LiveSessionSnapshot,
  LocalAnalyticsSnapshot,
  LocalChampionStat,
  MatchPageResult,
  MatchSummary,
  MmrSystemSummary,
  OverlayHudPayload,
  OverlayWatcherStatus,
  PlayerMmrProfile,
  PlayerSearchResult,
  QueueFilter,
  RecentSearchItem,
  StaticMetadataBundle,
  SyncProgressState,
  UpdateState
} from '@shared/types'

const hexlensApi = {
  window: {
    minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
    maximize: (): Promise<boolean> => ipcRenderer.invoke('window:maximize'),
    close: (): Promise<void> => ipcRenderer.invoke('window:close'),
    quit: (): Promise<void> => ipcRenderer.invoke('window:quit'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:isMaximized')
  },
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
    update: (patch: Partial<AppSettings>): Promise<AppSettings> =>
      ipcRenderer.invoke('settings:update', patch),
    onUpdated: (callback: (settings: AppSettings) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, s: AppSettings): void => callback(s)
      ipcRenderer.on('event:settings-updated', listener)
      return () => ipcRenderer.removeListener('event:settings-updated', listener)
    }
  },
  app: {
    getStatus: (): Promise<LcuConnectionState> => ipcRenderer.invoke('app:getStatus'),
    reconnectLcu: (): Promise<LcuConnectionState> => ipcRenderer.invoke('app:reconnectLcu'),
    onStatusChange: (callback: (state: LcuConnectionState) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: LcuConnectionState): void => {
        callback(state)
      }
      ipcRenderer.on('event:lcu-status', listener)
      return () => ipcRenderer.removeListener('event:lcu-status', listener)
    },
    onLiveSessionUpdate: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('event:live-session-updated', listener)
      return () => ipcRenderer.removeListener('event:live-session-updated', listener)
    },
    onAutoSwitchLive: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('event:auto-switch-live', listener)
      return () => ipcRenderer.removeListener('event:auto-switch-live', listener)
    },
    onMatchesSynced: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('event:matches-synced', listener)
      return () => ipcRenderer.removeListener('event:matches-synced', listener)
    },
    onToast: (callback: (message: string) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, msg: string): void => callback(msg)
      ipcRenderer.on('event:toast', listener)
      return () => ipcRenderer.removeListener('event:toast', listener)
    }
  },
  metadata: {
    get: (): Promise<StaticMetadataBundle> => ipcRenderer.invoke('metadata:get'),
    refresh: (): Promise<StaticMetadataBundle> => ipcRenderer.invoke('metadata:refresh')
  },
  summoner: {
    getCurrent: (): Promise<PlayerSearchResult | null> =>
      ipcRenderer.invoke('summoner:getCurrent'),
    search: (query: string): Promise<PlayerSearchResult> =>
      ipcRenderer.invoke('summoner:search', query),
    getRecentSearches: (): Promise<RecentSearchItem[]> =>
      ipcRenderer.invoke('summoner:getRecentSearches'),
    suggest: (prefix: string): Promise<RecentSearchItem[]> =>
      ipcRenderer.invoke('summoner:suggest', prefix),
    loadMoreMatches: (
      puuid: string,
      offset: number,
      pageSize = 20
    ): Promise<MatchPageResult> =>
      ipcRenderer.invoke('summoner:loadMoreMatches', puuid, offset, pageSize)
  },
  match: {
    getDetail: (gameId: number, focusPuuid?: string): Promise<MatchSummary> =>
      ipcRenderer.invoke('match:getDetail', gameId, focusPuuid)
  },
  live: {
    getSnapshot: (): Promise<LiveSessionSnapshot> => ipcRenderer.invoke('live:getSnapshot'),
    swapBenchChampion: (championId: number): Promise<boolean> =>
      ipcRenderer.invoke('live:swapBenchChampion', championId),
    getSnipeConfig: (): Promise<ChampSnipeConfig> => ipcRenderer.invoke('snipe:get'),
    updateSnipeConfig: (config: ChampSnipeConfig): Promise<ChampSnipeConfig> =>
      ipcRenderer.invoke('snipe:update', config),
    onSnipeConfig: (callback: (config: ChampSnipeConfig) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, cfg: ChampSnipeConfig): void =>
        callback(cfg)
      ipcRenderer.on('event:snipe-config', listener)
      return () => ipcRenderer.removeListener('event:snipe-config', listener)
    },
    onSnipeResult: (callback: (evt: ChampSnipeResultEvent) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, evt: ChampSnipeResultEvent): void =>
        callback(evt)
      ipcRenderer.on('event:snipe-result', listener)
      return () => ipcRenderer.removeListener('event:snipe-result', listener)
    }
  },
  analytics: {
    get: (
      puuid: string | null,
      queueFilter: QueueFilter = 'all'
    ): Promise<LocalAnalyticsSnapshot> => ipcRenderer.invoke('analytics:get', puuid, queueFilter),
    championDrilldown: (
      puuid: string | null,
      championId: number,
      queueFilter: QueueFilter = 'all',
      scope: 'self' | 'all' = 'self'
    ): Promise<ChampionDrilldown> =>
      ipcRenderer.invoke('analytics:championDrilldown', puuid, championId, queueFilter, scope),
    syncCurrent: (
      queueFilter: QueueFilter = 'all',
      maxMatches = 200
    ): Promise<{
      analytics: LocalAnalyticsSnapshot
      totalFetched: number
      newSaved: number
    }> => ipcRenderer.invoke('analytics:syncCurrent', queueFilter, maxMatches),
    onSyncProgress: (callback: (progress: SyncProgressState) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: SyncProgressState): void =>
        callback(progress)
      ipcRenderer.on('event:sync-progress', listener)
      return () => ipcRenderer.removeListener('event:sync-progress', listener)
    }
  },
  db: {
    clear: (): Promise<boolean> => ipcRenderer.invoke('db:clear'),
    openFolder: (): Promise<void> => ipcRenderer.invoke('shell:openDbFolder'),
    getOverview: (
      queueFilter: QueueFilter = 'all',
      scope: 'self' | 'all' = 'all'
    ): Promise<DbOverviewStats> => ipcRenderer.invoke('db:getOverview', queueFilter, scope),
    queryMatches: (params: DbMatchQueryParams): Promise<DbMatchPage> =>
      ipcRenderer.invoke('db:queryMatches', params),
    queryPlayers: (params: DbPlayerQueryParams): Promise<DbPlayerPage> =>
      ipcRenderer.invoke('db:queryPlayers', params),
    getChampionStats: (
      scope: 'self' | 'all' = 'all',
      queueFilter: QueueFilter = 'all'
    ): Promise<LocalChampionStat[]> =>
      ipcRenderer.invoke('db:getChampionStats', scope, queueFilter),
    getAugmentStats: (
      scope: 'self' | 'all' = 'all',
      queueFilter: QueueFilter = 'all'
    ): Promise<DbAugmentFullStat[]> => ipcRenderer.invoke('db:getAugmentStats', scope, queueFilter)
  },
  updater: {
    getState: (): Promise<UpdateState> => ipcRenderer.invoke('updater:getState'),
    check: (): Promise<UpdateState> => ipcRenderer.invoke('updater:check'),
    downloadAndInstall: (): Promise<UpdateState> =>
      ipcRenderer.invoke('updater:downloadAndInstall'),
    openReleasePage: (): Promise<void> => ipcRenderer.invoke('updater:openReleasePage'),
    onStateChange: (callback: (state: UpdateState) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: UpdateState): void =>
        callback(state)
      ipcRenderer.on('event:update-state', listener)
      return () => ipcRenderer.removeListener('event:update-state', listener)
    }
  },
  augment: {
    detectActive: (): Promise<{
      championId: number | null
      championName: string
      mode: AugmentAdvisorMode
      source: string
    }> => ipcRenderer.invoke('augment:detectActive'),
    getGuide: (
      championId: number,
      mode: AugmentAdvisorMode = 'hex-aram',
      forceRefresh = false
    ): Promise<ChampionAugmentGuide> =>
      ipcRenderer.invoke('augment:getGuide', championId, mode, forceRefresh),
    startWatcher: (
      overrideChampionId?: number | null,
      overrideMode?: AugmentAdvisorMode
    ): Promise<OverlayWatcherStatus> =>
      ipcRenderer.invoke('augment:startWatcher', overrideChampionId, overrideMode),
    stopWatcher: (): Promise<OverlayWatcherStatus> =>
      ipcRenderer.invoke('augment:stopWatcher'),
    getWatcherStatus: (): Promise<OverlayWatcherStatus> =>
      ipcRenderer.invoke('augment:getWatcherStatus'),
    onWatcherStatus: (callback: (status: OverlayWatcherStatus) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, st: OverlayWatcherStatus): void =>
        callback(st)
      ipcRenderer.on('event:watcher-status', listener)
      return () => ipcRenderer.removeListener('event:watcher-status', listener)
    }
  },
  overlay: {
    hide: (): Promise<void> => ipcRenderer.invoke('overlay:hide'),
    getLastHud: (): Promise<OverlayHudPayload> => ipcRenderer.invoke('overlay:getLastHud'),
    onHud: (callback: (data: OverlayHudPayload) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: OverlayHudPayload): void =>
        callback(data)
      ipcRenderer.on('event:overlay-hud', listener)
      return () => ipcRenderer.removeListener('event:overlay-hud', listener)
    }
  },
  capture: {
    onStart: (
      callback: (cfg: {
        sourceId: string
        sourceKind: 'wgc-window' | 'dxgi-screen'
        subRectNorm: { x: number; y: number; w: number; h: number }
        fastBand: { x: number; y: number; w: number; h: number }
        wideBand: { x: number; y: number; w: number; h: number }
        intervalMs: number
      }) => void
    ): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, cfg: Parameters<typeof callback>[0]): void =>
        callback(cfg)
      ipcRenderer.on('event:capture-start', listener)
      return () => ipcRenderer.removeListener('event:capture-start', listener)
    },
    onStop: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('event:capture-stop', listener)
      return () => ipcRenderer.removeListener('event:capture-stop', listener)
    },
    onPause: (callback: (paused: boolean) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, paused: boolean): void => callback(paused)
      ipcRenderer.on('event:capture-pause', listener)
      return () => ipcRenderer.removeListener('event:capture-pause', listener)
    },
    onForce: (callback: (wide: boolean) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, wide?: boolean): void =>
        callback(Boolean(wide))
      ipcRenderer.on('event:capture-force', listener)
      return () => ipcRenderer.removeListener('event:capture-force', listener)
    },
    sendFrame: (payload: {
      base64: string
      width: number
      height: number
      bandRel: { x: number; y: number; w: number; h: number }
      bandMode: 'fast' | 'wide'
      fp: string
      maxCh: number
      captureMs: number
      sourceKind: 'wgc-window' | 'dxgi-screen'
    }): void => {
      ipcRenderer.send('capture:frame', payload)
    },
    sendStatus: (payload: {
      kind: 'started' | 'error' | 'ended' | 'blank' | 'cards-gone'
      sourceKind?: 'wgc-window' | 'dxgi-screen'
      detail?: string
    }): void => {
      ipcRenderer.send('capture:status', payload)
    }
  },
  mmr: {
    getSummary: (
      queueCategory: QueueFilter = 'all',
      search = '',
      minGames = 1
    ): Promise<MmrSystemSummary> =>
      ipcRenderer.invoke('mmr:getSummary', queueCategory, search, minGames),
    recompute: (queueCategory: QueueFilter = 'all'): Promise<MmrSystemSummary> =>
      ipcRenderer.invoke('mmr:recompute', queueCategory),
    getPlayer: (
      puuid: string,
      queueCategory: QueueFilter = 'all'
    ): Promise<PlayerMmrProfile | null> =>
      ipcRenderer.invoke('mmr:getPlayer', puuid, queueCategory)
  }
}

export type HexLensApi = typeof hexlensApi

contextBridge.exposeInMainWorld('hexlens', hexlensApi)
