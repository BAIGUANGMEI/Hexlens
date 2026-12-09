import { app, BrowserWindow, globalShortcut, ipcMain, screen, shell } from 'electron'
import path from 'path'
import { LcuConnector } from './lcu/connector'
import { LcuService } from './lcu/service'
import { MetadataManager } from './assets/metadata'
import { LocalDatabase } from './db/store'
import { SettingsStore } from './config/settings'
import { createAppNativeIcon, TrayManager } from './tray'
import { GitHubUpdater } from './updater/githubUpdater'
import { detectActiveChampion } from './lcu/liveClient'
import { AugmentAdvisorService } from './augments/advisor'
import { LiveAugmentOverlayController } from './augments/liveWatcher'
import { OverlayWindowManager } from './overlay'
import { HiddenMmrEngine } from './mmr/engine'
import { TeamCompAdvisor } from './comp/advisor'
import { ChampSelectSnipeEngine } from './lcu/snipe'
import { classifyQueue } from '@shared/queues'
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
  OverlayWatcherStatus,
  PlayerMmrProfile,
  PlayerSearchResult,
  QueueFilter
} from '@shared/types'

let mainWindow: BrowserWindow | null = null
let connector: LcuConnector
let db: LocalDatabase
let lcuService: LcuService
let metadataManager: MetadataManager
let settingsStore: SettingsStore
let trayManager: TrayManager
let updater: GitHubUpdater
let augmentAdvisor: AugmentAdvisorService
let overlayManager: OverlayWindowManager
let liveOverlayController: LiveAugmentOverlayController
let mmrEngine: HiddenMmrEngine
let compAdvisor: TeamCompAdvisor
let snipeEngine: ChampSelectSnipeEngine

let lastTrackedPuuid: string | null = null
let lastAdvisorChampionId: number | null = null
let lastAdvisorMode: AugmentAdvisorMode = 'hex-aram'
let isQuitting = false
let lastAutoAcceptAt = 0
let endOfGameSyncTimer: NodeJS.Timeout | null = null
let registeredShortcut: string | null = null
let registeredOverlayShortcut: string | null = null

function getConnectionState(): LcuConnectionState {
  return connector.getStatus()
}

function sendToRenderer(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args)
  }
}

function pushStatusToRenderer(): void {
  sendToRenderer('event:lcu-status', getConnectionState())
}

function showOrFocusWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function toggleWindowVisibility(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide()
  } else {
    showOrFocusWindow()
  }
}

function applyGlobalShortcut(accelerator: string): void {
  if (registeredShortcut) {
    try {
      globalShortcut.unregister(registeredShortcut)
    } catch {
      // ignore
    }
    registeredShortcut = null
  }
  const cleaned = accelerator.trim()
  if (!cleaned) return
  try {
    const ok = globalShortcut.register(cleaned, () => {
      toggleWindowVisibility()
    })
    if (ok) {
      registeredShortcut = cleaned
    }
  } catch {
    // ignore invalid accelerator
  }
}

function applyOverlayShortcut(accelerator: string): void {
  if (registeredOverlayShortcut) {
    try {
      globalShortcut.unregister(registeredOverlayShortcut)
    } catch {
      // ignore
    }
    registeredOverlayShortcut = null
  }
  const cleaned = accelerator.trim()
  if (!cleaned) return
  try {
    const ok = globalShortcut.register(cleaned, () => {
      void liveOverlayController.forceScanNow(lastAdvisorChampionId, lastAdvisorMode)
    })
    if (ok) {
      registeredOverlayShortcut = cleaned
    }
  } catch {
    // ignore invalid accelerator
  }
}

function resolveInitialBounds(): {
  width: number
  height: number
  x?: number
  y?: number
  isMaximized?: boolean
} {
  const saved = settingsStore.get().windowBounds
  if (!saved || saved.width < 900 || saved.height < 600) {
    return { width: 1280, height: 820 }
  }

  if (saved.x !== undefined && saved.y !== undefined) {
    const display = screen.getDisplayMatching({
      x: saved.x,
      y: saved.y,
      width: saved.width,
      height: saved.height
    })
    const area = display.workArea
    const inside =
      saved.x < area.x + area.width - 80 &&
      saved.x + saved.width > area.x + 80 &&
      saved.y < area.y + area.height - 60 &&
      saved.y + saved.height > area.y + 40
    if (inside) {
      return saved
    }
  }
  return { width: saved.width, height: saved.height, isMaximized: saved.isMaximized }
}

function createWindow(): void {
  const initial = resolveInitialBounds()

  mainWindow = new BrowserWindow({
    width: initial.width,
    height: initial.height,
    x: initial.x,
    y: initial.y,
    minWidth: 1020,
    minHeight: 660,
    frame: false,
    show: false,
    icon: createAppNativeIcon(),
    backgroundColor: '#F6F7F9',
    title: 'HexLens · 英雄联盟战绩查询',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  if (initial.isMaximized) {
    mainWindow.maximize()
  }

  const revealWindow = (): void => {
    showOrFocusWindow()
  }

  mainWindow.once('ready-to-show', revealWindow)
  mainWindow.webContents.on('did-finish-load', revealWindow)

  let boundsTimer: NodeJS.Timeout | null = null
  const scheduleBoundsSave = (): void => {
    if (boundsTimer) clearTimeout(boundsTimer)
    boundsTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      const isMaximized = mainWindow.isMaximized()
      const b = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds()
      settingsStore.saveWindowBounds({
        width: b.width,
        height: b.height,
        x: b.x,
        y: b.y,
        isMaximized
      })
    }, 400)
  }

  mainWindow.on('resize', scheduleBoundsSave)
  mainWindow.on('move', scheduleBoundsSave)
  mainWindow.on('maximize', scheduleBoundsSave)
  mainWindow.on('unmaximize', scheduleBoundsSave)

  mainWindow.on('close', (event) => {
    if (!isQuitting && settingsStore.get().minimizeToTray) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function enrichMatchesWithMmr(matches: MatchSummary[]): MatchSummary[] {
  if (matches.length === 0) return matches
  const map = db.getMatchMmrMap(matches.map((m) => m.gameId))
  return matches.map((m) => {
    const info = map.get(m.gameId)
    if (!info) return m
    return {
      ...m,
      avgMmr: info.avgMmr,
      avgMmrTier: info.equivalentTier
    }
  })
}

async function handleAutoSyncAfterGame(): Promise<void> {
  if (!connector.getStatus().connected) return
  try {
    const current = await lcuService.getCurrentSummoner()
    lastTrackedPuuid = current.puuid
    await lcuService.getMatchHistory(current.puuid, 10)
    mmrEngine.recomputeAllCategories(lastTrackedPuuid)
    sendToRenderer('event:matches-synced')
    sendToRenderer('event:toast', '对局结束，最新战绩与隐藏分已自动更新')
  } catch {
    // ignore transient end-of-game sync failures
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize()
  })

  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize()
      return false
    }
    mainWindow.maximize()
    return true
  })

  ipcMain.handle('window:close', () => {
    if (settingsStore.get().minimizeToTray) {
      mainWindow?.hide()
    } else {
      isQuitting = true
      mainWindow?.close()
    }
  })

  ipcMain.handle('window:quit', () => {
    isQuitting = true
    app.quit()
  })

  ipcMain.handle('window:isMaximized', () => {
    return mainWindow?.isMaximized() ?? false
  })

  ipcMain.handle('settings:get', () => settingsStore.get())

  ipcMain.handle('settings:update', (_event, patch: Partial<AppSettings>) => {
    const updated = settingsStore.update(patch)
    if (patch.globalShortcut !== undefined) {
      applyGlobalShortcut(updated.globalShortcut)
    }
    if (patch.overlayShortcut !== undefined) {
      applyOverlayShortcut(updated.overlayShortcut)
    }
    if (patch.autoOverlay !== undefined) {
      liveOverlayController.setEnabled(updated.autoOverlay)
    }
    trayManager.updateMenu(updated.autoAccept, updated.globalShortcut, updated.overlayShortcut)
    sendToRenderer('event:settings-updated', updated)
    return updated
  })

  ipcMain.handle('app:getStatus', () => getConnectionState())

  ipcMain.handle('app:reconnectLcu', async () => {
    await connector.forceReconnect()
    pushStatusToRenderer()
    return getConnectionState()
  })

  ipcMain.handle('metadata:get', () => metadataManager.getBundle())

  ipcMain.handle('metadata:refresh', async () => {
    return metadataManager.refresh(true)
  })

  ipcMain.handle('summoner:getCurrent', async (): Promise<PlayerSearchResult | null> => {
    if (!connector.getStatus().connected) {
      const recent = db.getRecentSearches(1)
      if (recent.length > 0) {
        const cachedSummoner = db.getSummonerByPuuid(recent[0].puuid)
        if (cachedSummoner) {
          lastTrackedPuuid = cachedSummoner.puuid
          const cached = enrichMatchesWithMmr(
            db.getCachedMatchesForPuuid(cachedSummoner.puuid, 20, 'all', 0)
          )
          return {
            summoner: cachedSummoner,
            matches: cached,
            fromCache: true,
            hasMore: cached.length >= 20,
            nextOffset: cached.length,
            mmr: db.getPlayerMmr(cachedSummoner.puuid, 'all')
          }
        }
      }
      return null
    }

    const summoner = await lcuService.getCurrentSummoner()
    lastTrackedPuuid = summoner.puuid
    try {
      const page = await lcuService.getMatchHistoryPage(summoner.puuid, 0, 20)
      mmrEngine.recomputeAllCategories(lastTrackedPuuid)
      return {
        summoner,
        matches: enrichMatchesWithMmr(page.matches),
        fromCache: false,
        hasMore: page.hasMore,
        nextOffset: page.nextOffset,
        mmr: db.getPlayerMmr(summoner.puuid, 'all')
      }
    } catch {
      const cached = enrichMatchesWithMmr(
        db.getCachedMatchesForPuuid(summoner.puuid, 20, 'all', 0)
      )
      return {
        summoner,
        matches: cached,
        fromCache: true,
        hasMore: cached.length >= 20,
        nextOffset: cached.length,
        mmr: db.getPlayerMmr(summoner.puuid, 'all')
      }
    }
  })

  ipcMain.handle(
    'summoner:search',
    async (_event, query: string): Promise<PlayerSearchResult> => {
      const cleaned = query.trim().replace(/＃/g, '#').replace(/\s+#\s*/g, '#')
      if (!cleaned) {
        throw new Error('请输入「游戏名#标签」进行搜索')
      }

      if (connector.getStatus().connected) {
        const summoner = await lcuService.lookupSummoner(cleaned)
        try {
          const page = await lcuService.getMatchHistoryPage(summoner.puuid, 0, 20)
          mmrEngine.recomputeAllCategories(lastTrackedPuuid)
          return {
            summoner,
            matches: enrichMatchesWithMmr(page.matches),
            fromCache: false,
            hasMore: page.hasMore,
            nextOffset: page.nextOffset,
            mmr: db.getPlayerMmr(summoner.puuid, 'all')
          }
        } catch {
          const cached = enrichMatchesWithMmr(
            db.getCachedMatchesForPuuid(summoner.puuid, 20, 'all', 0)
          )
          return {
            summoner,
            matches: cached,
            fromCache: true,
            hasMore: cached.length >= 20,
            nextOffset: cached.length,
            mmr: db.getPlayerMmr(summoner.puuid, 'all')
          }
        }
      }

      const offline = db.findSummonerOffline(cleaned)
      if (offline) {
        const cached = enrichMatchesWithMmr(
          db.getCachedMatchesForPuuid(offline.puuid, 20, 'all', 0)
        )
        return {
          summoner: offline,
          matches: cached,
          fromCache: true,
          hasMore: cached.length >= 20,
          nextOffset: cached.length,
          mmr: db.getPlayerMmr(offline.puuid, 'all')
        }
      }

      throw new Error('未连接到英雄联盟客户端，且本地缓存中无该玩家记录，请先启动并登录游戏。')
    }
  )

  ipcMain.handle(
    'summoner:loadMoreMatches',
    async (_event, puuid: string, offset: number, pageSize = 20): Promise<MatchPageResult> => {
      if (connector.getStatus().connected) {
        try {
          const page = await lcuService.getMatchHistoryPage(puuid, offset, pageSize)
          mmrEngine.recomputeAllCategories(lastTrackedPuuid)
          return {
            ...page,
            matches: enrichMatchesWithMmr(page.matches)
          }
        } catch {
          // fall through to offline cache
        }
      }
      const cached = enrichMatchesWithMmr(db.getCachedMatchesForPuuid(puuid, pageSize, 'all', offset))
      return {
        matches: cached,
        fromCache: true,
        hasMore: cached.length >= pageSize,
        nextOffset: offset + cached.length
      }
    }
  )

  ipcMain.handle('summoner:getRecentSearches', () => {
    return db.getRecentSearches(12)
  })

  ipcMain.handle('summoner:suggest', (_event, prefix: string) => {
    return db.getSearchSuggestions(prefix, lastTrackedPuuid, 8)
  })

  ipcMain.handle(
    'match:getDetail',
    async (_event, gameId: number, focusPuuid?: string): Promise<MatchSummary> => {
      const cached = db.getMatchById(gameId, focusPuuid)
      if (cached && cached.isDetailLoaded) {
        return cached
      }
      return lcuService.getMatchDetail(gameId, focusPuuid)
    }
  )

  ipcMain.handle('live:getSnapshot', async (): Promise<LiveSessionSnapshot> => {
    if (!connector.getStatus().connected) {
      return {
        mode: 'idle',
        gameflowPhase: 'None',
        queueId: 0,
        queueName: '未连接客户端',
        allyTeam: [],
        enemyTeam: [],
        benchChampionIds: [],
        compAdvice: null,
        updatedAt: Date.now()
      }
    }
    const snap = await lcuService.getLiveSessionSnapshot()
    if (snap.mode !== 'idle') {
      mmrEngine.recomputeAllCategories(lastTrackedPuuid)
      const attach = (list: LiveSessionSnapshot['allyTeam']) =>
        list.map((p) => ({
          ...p,
          mmr: p.puuid ? db.getPlayerMmr(p.puuid, 'all') : null
        }))
      snap.allyTeam = attach(snap.allyTeam)
      snap.enemyTeam = attach(snap.enemyTeam)

      if (snap.mode === 'champ-select') {
        const selfSlot = snap.allyTeam.find((p) => p.isSelf)
        const queueCls = classifyQueue(snap.queueId)
        snap.compAdvice = await compAdvisor.buildAdvice({
          queueCategory: queueCls.category,
          allyChampionIds: snap.allyTeam.map(
            (p) => p.selectedChampionId || p.championPickIntent || 0
          ),
          selfChampionId:
            selfSlot?.selectedChampionId || selfSlot?.championPickIntent || 0,
          selfAssignedPosition: selfSlot?.assignedPosition ?? '',
          benchChampionIds: snap.benchChampionIds,
          metadata: metadataManager.getBundle(),
          selfPuuid: selfSlot?.puuid || lastTrackedPuuid
        })
      }
    }
    return snap
  })

  ipcMain.handle('live:swapBenchChampion', async (_event, championId: number) => {
    const ok = await lcuService.swapBenchChampion(championId)
    if (ok) {
      sendToRenderer('event:live-session-updated')
    }
    return ok
  })

  ipcMain.handle(
    'analytics:get',
    (_event, puuid: string | null, queueFilter: QueueFilter = 'all'): LocalAnalyticsSnapshot => {
      return db.getLocalAnalytics(puuid ?? lastTrackedPuuid, queueFilter)
    }
  )

  ipcMain.handle(
    'analytics:championDrilldown',
    (
      _event,
      puuid: string | null,
      championId: number,
      queueFilter: QueueFilter = 'all',
      scope: 'self' | 'all' = 'self'
    ): ChampionDrilldown => {
      const target = scope === 'all' ? null : puuid ?? lastTrackedPuuid
      return db.getChampionDrilldown(target, championId, queueFilter)
    }
  )

  ipcMain.handle(
    'db:getOverview',
    (_event, queueFilter: QueueFilter = 'all', scope: 'self' | 'all' = 'all'): DbOverviewStats => {
      return db.getDbOverview(lastTrackedPuuid, queueFilter, scope)
    }
  )

  ipcMain.handle('db:queryMatches', (_event, params: DbMatchQueryParams): DbMatchPage => {
    const search = (params.search ?? '').trim().toLowerCase()
    const matchingChampIds: number[] = []
    if (search) {
      const champs = metadataManager.getBundle().champions
      for (const c of Object.values(champs)) {
        if (
          c.name.toLowerCase().includes(search) ||
          c.title.toLowerCase().includes(search) ||
          c.key.toLowerCase().includes(search)
        ) {
          matchingChampIds.push(c.id)
        }
      }
    }
    return db.queryMatches(params, lastTrackedPuuid, matchingChampIds)
  })

  ipcMain.handle('db:queryPlayers', (_event, params: DbPlayerQueryParams): DbPlayerPage => {
    return db.queryPlayers(params, lastTrackedPuuid)
  })

  ipcMain.handle(
    'db:getChampionStats',
    (_event, scope: 'self' | 'all' = 'all', queueFilter: QueueFilter = 'all'): LocalChampionStat[] => {
      return db.getChampionStatsByScope(scope, lastTrackedPuuid, queueFilter)
    }
  )

  ipcMain.handle(
    'db:getAugmentStats',
    (_event, scope: 'self' | 'all' = 'all', queueFilter: QueueFilter = 'all'): DbAugmentFullStat[] => {
      return db.getFullAugmentStats(scope, lastTrackedPuuid, queueFilter)
    }
  )

  ipcMain.handle(
    'analytics:syncCurrent',
    async (
      _event,
      queueFilter: QueueFilter = 'all',
      maxMatches = 200
    ): Promise<{
      analytics: LocalAnalyticsSnapshot
      totalFetched: number
      newSaved: number
    }> => {
      if (!connector.getStatus().connected) {
        throw new Error('未连接到英雄联盟客户端，无法同步最新战绩')
      }
      const current = await lcuService.getCurrentSummoner()
      lastTrackedPuuid = current.puuid
      const stats = await lcuService.deepSyncMatches(current.puuid, maxMatches, (progress) => {
        sendToRenderer('event:sync-progress', progress)
      })
      mmrEngine.recomputeAllCategories(lastTrackedPuuid)
      return {
        analytics: db.getLocalAnalytics(current.puuid, queueFilter),
        totalFetched: stats.totalFetched,
        newSaved: stats.newSaved
      }
    }
  )

  ipcMain.handle('db:clear', () => {
    db.clearAll()
    lastTrackedPuuid = null
    return true
  })

  ipcMain.handle('shell:openDbFolder', () => {
    shell.showItemInFolder(db.getPath())
  })

  ipcMain.handle('snipe:get', () => snipeEngine.getConfig())
  ipcMain.handle('snipe:update', (_event, next: ChampSnipeConfig) => {
    snipeEngine.setConfig(next)
    const clean = snipeEngine.getConfig()
    settingsStore.update({ champSnipe: clean })
    sendToRenderer('event:snipe-config', clean)
    return clean
  })

  ipcMain.handle('updater:getState', () => updater.getState())
  ipcMain.handle('updater:check', () => updater.checkForUpdates(false))
  ipcMain.handle('updater:downloadAndInstall', () => updater.downloadAndInstall())
  ipcMain.handle('updater:openReleasePage', () => {
    updater.openReleasePage()
  })

  ipcMain.handle('augment:detectActive', async () => {
    const detected = await detectActiveChampion(
      connector,
      metadataManager.getBundle(),
      lastTrackedPuuid
    )
    if (detected.championId) {
      lastAdvisorChampionId = detected.championId
      lastAdvisorMode = detected.mode
    }
    return detected
  })

  ipcMain.handle(
    'augment:getGuide',
    async (
      _event,
      championId: number,
      mode: AugmentAdvisorMode = 'hex-aram',
      forceRefresh = false
    ): Promise<ChampionAugmentGuide> => {
      lastAdvisorChampionId = championId
      lastAdvisorMode = mode
      return augmentAdvisor.getChampionGuide(
        championId,
        mode,
        metadataManager.getBundle(),
        lastTrackedPuuid,
        forceRefresh
      )
    }
  )

  ipcMain.handle(
    'augment:startWatcher',
    async (
      _event,
      overrideChampionId?: number | null,
      overrideMode?: AugmentAdvisorMode
    ): Promise<OverlayWatcherStatus> => {
      if (overrideChampionId) lastAdvisorChampionId = overrideChampionId
      if (overrideMode) lastAdvisorMode = overrideMode
      return liveOverlayController.forceScanNow(overrideChampionId, overrideMode)
    }
  )

  ipcMain.handle('augment:stopWatcher', () => {
    liveOverlayController.stop()
    return liveOverlayController.getStatus()
  })

  ipcMain.handle('augment:getWatcherStatus', () => {
    return liveOverlayController.getStatus()
  })

  ipcMain.handle('overlay:hide', () => {
    overlayManager.hide()
  })

  ipcMain.handle('overlay:getLastHud', () => {
    return overlayManager.getLastPayload()
  })

  ipcMain.handle(
    'mmr:getSummary',
    (
      _event,
      queueCategory: QueueFilter = 'all',
      search = '',
      minGames = 1
    ): MmrSystemSummary => {
      const existing = db.getMmrLeaderboard(queueCategory, search, minGames, 150)
      if (existing.length === 0 && !search) {
        return mmrEngine.recomputeCategory(queueCategory, lastTrackedPuuid)
      }
      const allForDist = db.getMmrLeaderboard(queueCategory, '', 1, 5000)
      const buckets = [
        { label: '黑铁/青铜', minMmr: 0, maxMmr: 1174 },
        { label: '白银', minMmr: 1175, maxMmr: 1374 },
        { label: '黄金', minMmr: 1375, maxMmr: 1574 },
        { label: '铂金', minMmr: 1575, maxMmr: 1774 },
        { label: '翡翠', minMmr: 1775, maxMmr: 1974 },
        { label: '钻石', minMmr: 1975, maxMmr: 2224 },
        { label: '大师+', minMmr: 2225, maxMmr: 9999 }
      ]
      const selfProfile = lastTrackedPuuid
        ? db.getPlayerMmr(lastTrackedPuuid, queueCategory)
        : null
      return {
        queueCategory,
        totalPlayers: allForDist.length,
        totalMatchesUsed: db.getAllMatchesForMmr(queueCategory).length,
        anchoredPlayers: allForDist.filter((p) => p.rankAnchor !== null).length,
        computeMs: 0,
        selfProfile,
        leaderboard: existing,
        distribution: buckets.map((b) => ({
          tierLabel: b.label,
          minMmr: b.minMmr,
          count: allForDist.filter((p) => p.mmr >= b.minMmr && p.mmr <= b.maxMmr).length
        }))
      }
    }
  )

  ipcMain.handle(
    'mmr:recompute',
    (_event, queueCategory: QueueFilter = 'all'): MmrSystemSummary => {
      mmrEngine.recomputeAllCategories(lastTrackedPuuid)
      return mmrEngine.recomputeCategory(queueCategory, lastTrackedPuuid)
    }
  )

  ipcMain.handle(
    'mmr:getPlayer',
    (_event, puuid: string, queueCategory: QueueFilter = 'all'): PlayerMmrProfile | null => {
      return db.getPlayerMmr(puuid, queueCategory)
    }
  )
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showOrFocusWindow()
  })
}

app.whenReady().then(async () => {
  try {
    const userDataDir = app.getPath('userData')
    settingsStore = new SettingsStore(userDataDir)
    db = new LocalDatabase(userDataDir)
    await db.init()

    mmrEngine = new HiddenMmrEngine(db)
    compAdvisor = new TeamCompAdvisor(db)
    const recentSelf = db.getRecentSearches(1)
    if (recentSelf.length > 0) {
      lastTrackedPuuid = recentSelf[0].puuid
    }
    mmrEngine.recomputeAllCategories(lastTrackedPuuid)

    metadataManager = new MetadataManager(userDataDir)
    void metadataManager.refresh(false)

    connector = new LcuConnector()
    lcuService = new LcuService(connector, db)
    snipeEngine = new ChampSelectSnipeEngine(connector, lcuService, metadataManager)
    augmentAdvisor = new AugmentAdvisorService(userDataDir, db)
    overlayManager = new OverlayWindowManager()
    liveOverlayController = new LiveAugmentOverlayController(
      connector,
      metadataManager,
      augmentAdvisor,
      overlayManager,
      () => lastTrackedPuuid
    )
    liveOverlayController.on('status-change', (st) => {
      sendToRenderer('event:watcher-status', st)
    })

    screen.on('display-metrics-changed', () => {
      overlayManager.syncBounds()
    })

    updater = new GitHubUpdater(() => {
      isQuitting = true
      app.quit()
    })

    updater.on('state-change', (state) => {
      sendToRenderer('event:update-state', state)
    })

    setTimeout(() => {
      void updater.checkForUpdates(true)
    }, 5000)

    trayManager = new TrayManager({
      onToggleWindow: () => toggleWindowVisibility(),
      onScanOverlay: () => {
        void liveOverlayController.forceScanNow(lastAdvisorChampionId, lastAdvisorMode)
      },
      onToggleAutoAccept: (enabled) => {
        const updated = settingsStore.update({ autoAccept: enabled })
        trayManager.updateMenu(updated.autoAccept, updated.globalShortcut, updated.overlayShortcut)
        sendToRenderer('event:settings-updated', updated)
      },
      onQuit: () => {
        isQuitting = true
        app.quit()
      }
    })

    const initialSettings = settingsStore.get()
    if (initialSettings.champSnipe) {
      snipeEngine.setConfig(initialSettings.champSnipe)
    }
    snipeEngine.on('config-changed', (cfg: ChampSnipeConfig) => {
      settingsStore.update({ champSnipe: cfg })
      sendToRenderer('event:snipe-config', cfg)
    })
    snipeEngine.on('sniped', (evt: ChampSnipeResultEvent) => {
      const actionLabel =
        evt.mode === 'bench' ? '从板凳席秒抢' : evt.mode === 'lock' ? '极速秒锁' : '已秒选'
      sendToRenderer('event:snipe-result', evt)
      sendToRenderer('event:toast', `⚡ ${actionLabel}「${evt.championName}」`)
      sendToRenderer('event:live-session-updated')
    })

    liveOverlayController.setEnabled(initialSettings.autoOverlay)
    trayManager.init(
      initialSettings.autoAccept,
      initialSettings.globalShortcut,
      initialSettings.overlayShortcut
    )
    applyGlobalShortcut(initialSettings.globalShortcut)
    applyOverlayShortcut(initialSettings.overlayShortcut)

    connector.on('connection-change', (st: { connected: boolean; gameflowPhase: string }) => {
      pushStatusToRenderer()
      if (st.connected) {
        liveOverlayController.onGameflowPhaseChange(st.gameflowPhase)
        snipeEngine.onGameflowPhase(st.gameflowPhase)
      } else {
        liveOverlayController.stop()
        snipeEngine.onGameflowPhase('None')
      }
    })

    connector.on('gameflow-change', (phase: string) => {
      pushStatusToRenderer()
      liveOverlayController.onGameflowPhaseChange(phase)
      snipeEngine.onGameflowPhase(phase)
      const currentSettings = settingsStore.get()

      if (phase === 'ReadyCheck' && currentSettings.autoAccept) {
        const now = Date.now()
        if (now - lastAutoAcceptAt > 3000) {
          lastAutoAcceptAt = now
          void lcuService.acceptReadyCheck().then((ok) => {
            if (ok) {
              sendToRenderer('event:toast', '已自动接受对局')
            }
          })
        }
      }

      if (phase === 'ChampSelect' || phase === 'InProgress' || phase === 'GameStart') {
        sendToRenderer('event:live-session-updated')
        if (currentSettings.autoSwitchChampSelect) {
          sendToRenderer('event:auto-switch-live')
        }
      }

      if (phase === 'EndOfGame' || phase === 'PreEndOfGame' || phase === 'WaitingForStats') {
        if (endOfGameSyncTimer) clearTimeout(endOfGameSyncTimer)
        endOfGameSyncTimer = setTimeout(() => {
          void handleAutoSyncAfterGame()
        }, 3500)
      }
    })

    let champSelectDebounce: NodeJS.Timeout | null = null
    connector.on('champ-select-change', (payload: { data?: unknown } | undefined) => {
      // Zero-debounce trigger for instant champion snipe / bench swap
      snipeEngine.onWsSessionPayload(payload?.data)
      if (champSelectDebounce) clearTimeout(champSelectDebounce)
      champSelectDebounce = setTimeout(() => {
        sendToRenderer('event:live-session-updated')
      }, 600)
    })

    registerIpcHandlers()
    createWindow()
    connector.start()
  } catch (err) {
    console.error('[HexLens] Startup error:', err)
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    } else {
      showOrFocusWindow()
    }
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  snipeEngine?.dispose()
  liveOverlayController?.dispose()
  overlayManager?.destroy()
  trayManager?.destroy()
})

app.on('before-quit', () => {
  isQuitting = true
  if (endOfGameSyncTimer) clearTimeout(endOfGameSyncTimer)
  snipeEngine?.dispose()
  liveOverlayController?.dispose()
  connector?.stop()
  db?.close()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
