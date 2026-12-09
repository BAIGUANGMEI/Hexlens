import React, { useCallback, useEffect, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import type {
  AppSettings,
  LcuConnectionState,
  LiveSessionSnapshot,
  LocalAnalyticsSnapshot,
  PlayerSearchResult,
  QueueFilter,
  RecentSearchItem,
  StaticMetadataBundle,
  SyncProgressState,
  UpdateState
} from '@shared/types'
import { TitleBar } from './components/TitleBar'
import { Sidebar, type NavTab } from './components/Sidebar'
import { UpdateModal } from './components/UpdateModal'
import { OverviewPage } from './pages/OverviewPage'
import { SearchPage } from './pages/SearchPage'
import { ChampSelectPage } from './pages/ChampSelectPage'
import { AugmentAdvisorPage } from './pages/AugmentAdvisorPage'
import { MmrPage } from './pages/MmrPage'
import { AnalyticsPage } from './pages/AnalyticsPage'
import { SettingsPage } from './pages/SettingsPage'

const EMPTY_STATUS: LcuConnectionState = {
  connected: false,
  port: null,
  gameflowPhase: 'None',
  error: null,
  lastCheckedAt: 0
}

const DEFAULT_SETTINGS: AppSettings = {
  autoAccept: false,
  autoSwitchChampSelect: true,
  minimizeToTray: true,
  globalShortcut: 'Alt+H',
  overlayShortcut: 'Alt+A',
  autoOverlay: true,
  density: 'comfortable'
}

const EMPTY_METADATA: StaticMetadataBundle = {
  version: '15.6.1',
  fetchedAt: 0,
  champions: {},
  items: {},
  spells: {},
  augments: {},
  profileIconBaseUrl: 'https://ddragon.leagueoflegends.com/cdn/15.6.1/img/profileicon'
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTab>('overview')
  const [status, setStatus] = useState<LcuConnectionState>(EMPTY_STATUS)
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const [metadata, setMetadata] = useState<StaticMetadataBundle>(EMPTY_METADATA)
  const [updateState, setUpdateState] = useState<UpdateState | null>(null)
  const [updateModalOpen, setUpdateModalOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const [currentResult, setCurrentResult] = useState<PlayerSearchResult | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(false)
  const [overviewLoadingMore, setOverviewLoadingMore] = useState(false)

  const [searchInput, setSearchInput] = useState('')
  const [searchResult, setSearchResult] = useState<PlayerSearchResult | null>(null)
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchLoadingMore, setSearchLoadingMore] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [recentSearches, setRecentSearches] = useState<RecentSearchItem[]>([])

  const [liveSession, setLiveSession] = useState<LiveSessionSnapshot | null>(null)
  const [liveLoading, setLiveLoading] = useState(false)

  const [analytics, setAnalytics] = useState<LocalAnalyticsSnapshot | null>(null)
  const [analyticsFilter, setAnalyticsFilter] = useState<QueueFilter>('all')
  const [analyticsSyncing, setAnalyticsSyncing] = useState(false)
  const [syncProgress, setSyncProgress] = useState<SyncProgressState | null>(null)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev))
    }, 3200)
  }, [])

  const refreshRecentSearches = useCallback(async () => {
    try {
      const list = await window.hexlens.summoner.getRecentSearches()
      setRecentSearches(list)
    } catch {
      // ignore
    }
  }, [])

  const refreshAnalytics = useCallback(
    async (puuid: string | null = null, filter: QueueFilter = analyticsFilter) => {
      try {
        const snap = await window.hexlens.analytics.get(puuid, filter)
        setAnalytics(snap)
      } catch {
        // ignore
      }
    },
    [analyticsFilter]
  )

  const refreshOverview = useCallback(async () => {
    setOverviewLoading(true)
    try {
      const res = await window.hexlens.summoner.getCurrent()
      setCurrentResult(res)
      await refreshAnalytics(res?.summoner.puuid ?? null)
      await refreshRecentSearches()
    } catch {
      // ignore
    } finally {
      setOverviewLoading(false)
    }
  }, [refreshAnalytics, refreshRecentSearches])

  const refreshLiveSession = useCallback(async () => {
    setLiveLoading(true)
    try {
      const snap = await window.hexlens.live.getSnapshot()
      setLiveSession(snap)
    } catch {
      // ignore
    } finally {
      setLiveLoading(false)
    }
  }, [])

  const executeSearch = useCallback(
    async (query: string) => {
      const cleaned = query.trim()
      if (!cleaned) return
      setSearchInput(cleaned)
      setActiveTab('search')
      setSearchLoading(true)
      setSearchError(null)
      try {
        const res = await window.hexlens.summoner.search(cleaned)
        setSearchResult(res)
        await refreshRecentSearches()
        await refreshAnalytics(currentResult?.summoner.puuid ?? res.summoner.puuid)
      } catch (err) {
        setSearchError(err instanceof Error ? err.message : '搜索玩家失败')
      } finally {
        setSearchLoading(false)
      }
    },
    [currentResult?.summoner.puuid, refreshAnalytics, refreshRecentSearches]
  )

  const handleUpdateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const updated = await window.hexlens.settings.update(patch)
    setSettings(updated)
  }, [])

  const handleReconnect = useCallback(async () => {
    const next = await window.hexlens.app.reconnectLcu()
    setStatus(next)
    if (next.connected) {
      await Promise.all([refreshOverview(), refreshLiveSession()])
    }
  }, [refreshOverview, refreshLiveSession])

  const handleSyncAnalytics = useCallback(async () => {
    setAnalyticsSyncing(true)
    setSyncProgress({ active: true, page: 1, maxPages: 10, totalFetched: 0, newSaved: 0 })
    try {
      const res = await window.hexlens.analytics.syncCurrent(analyticsFilter, 200)
      setAnalytics(res.analytics)
      await refreshOverview()
      showToast(`深度同步完成：共扫描 ${res.totalFetched} 场，新增入库 ${res.newSaved} 场`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '同步失败')
    } finally {
      setAnalyticsSyncing(false)
      setSyncProgress(null)
    }
  }, [analyticsFilter, refreshOverview, showToast])

  const handleLoadMoreOverview = useCallback(async () => {
    if (!currentResult || overviewLoadingMore || !currentResult.hasMore) return
    setOverviewLoadingMore(true)
    try {
      const page = await window.hexlens.summoner.loadMoreMatches(
        currentResult.summoner.puuid,
        currentResult.nextOffset,
        20
      )
      setCurrentResult((prev) => {
        if (!prev) return prev
        const seen = new Set(prev.matches.map((m) => m.gameId))
        const appended = page.matches.filter((m) => !seen.has(m.gameId))
        return {
          ...prev,
          matches: [...prev.matches, ...appended],
          hasMore: page.hasMore,
          nextOffset: page.nextOffset
        }
      })
      await refreshAnalytics(currentResult.summoner.puuid)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载更多战绩失败')
    } finally {
      setOverviewLoadingMore(false)
    }
  }, [currentResult, overviewLoadingMore, refreshAnalytics, showToast])

  const handleLoadMoreSearch = useCallback(async () => {
    if (!searchResult || searchLoadingMore || !searchResult.hasMore) return
    setSearchLoadingMore(true)
    try {
      const page = await window.hexlens.summoner.loadMoreMatches(
        searchResult.summoner.puuid,
        searchResult.nextOffset,
        20
      )
      setSearchResult((prev) => {
        if (!prev) return prev
        const seen = new Set(prev.matches.map((m) => m.gameId))
        const appended = page.matches.filter((m) => !seen.has(m.gameId))
        return {
          ...prev,
          matches: [...prev.matches, ...appended],
          hasMore: page.hasMore,
          nextOffset: page.nextOffset
        }
      })
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载更多战绩失败')
    } finally {
      setSearchLoadingMore(false)
    }
  }, [searchResult, searchLoadingMore, showToast])

  useEffect(() => {
    const init = async (): Promise<void> => {
      const [st, cfg, meta, upd] = await Promise.all([
        window.hexlens.app.getStatus(),
        window.hexlens.settings.get(),
        window.hexlens.metadata.get(),
        window.hexlens.updater.getState()
      ])
      setStatus(st)
      setSettings(cfg)
      setMetadata(meta)
      setUpdateState(upd)
      await Promise.all([refreshOverview(), refreshLiveSession(), refreshRecentSearches()])
    }
    void init()

    const offStatus = window.hexlens.app.onStatusChange((next) => {
      setStatus((prev) => {
        if (!prev.connected && next.connected) {
          void refreshOverview()
        }
        return next
      })
    })

    const offSettings = window.hexlens.settings.onUpdated((cfg) => {
      setSettings(cfg)
    })

    const offLive = window.hexlens.app.onLiveSessionUpdate(() => {
      void refreshLiveSession()
    })

    const offAutoSwitch = window.hexlens.app.onAutoSwitchLive(() => {
      setActiveTab('champ-select')
      void refreshLiveSession()
    })

    const offSynced = window.hexlens.app.onMatchesSynced(() => {
      void refreshOverview()
    })

    const offToast = window.hexlens.app.onToast((msg) => {
      showToast(msg)
    })

    const offUpdate = window.hexlens.updater.onStateChange((state) => {
      setUpdateState(state)
    })

    const offSyncProgress = window.hexlens.analytics.onSyncProgress((progress) => {
      setSyncProgress(progress)
    })

    return () => {
      offStatus()
      offSettings()
      offLive()
      offAutoSwitch()
      offSynced()
      offToast()
      offUpdate()
      offSyncProgress()
    }
  }, [refreshOverview, refreshLiveSession, refreshRecentSearches, showToast])

  useEffect(() => {
    void refreshAnalytics(currentResult?.summoner.puuid ?? null, analyticsFilter)
  }, [analyticsFilter, currentResult?.summoner.puuid, refreshAnalytics])

  return (
    <div className="h-screen w-screen flex flex-col bg-[#F6F7F9] text-slate-900 overflow-hidden relative">
      <TitleBar
        status={status}
        settings={settings}
        updateState={updateState}
        onQuickSearch={(q) => void executeSearch(q)}
        onToggleAutoAccept={(enabled) => void handleUpdateSettings({ autoAccept: enabled })}
        onOpenUpdateModal={() => setUpdateModalOpen(true)}
        onOpenSettings={() => setActiveTab('settings')}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelect={(tab) => {
            setActiveTab(tab)
            if (tab === 'champ-select') void refreshLiveSession()
            if (tab === 'analytics')
              void refreshAnalytics(currentResult?.summoner.puuid ?? null, analyticsFilter)
          }}
          inChampSelect={Boolean(liveSession && liveSession.mode !== 'idle')}
        />

        <main className="flex-1 overflow-y-auto p-6">
          <div className="max-w-5xl mx-auto">
            {activeTab === 'overview' && (
              <OverviewPage
                status={status}
                currentResult={currentResult}
                analytics={analytics}
                metadata={metadata}
                density={settings.density}
                loading={overviewLoading}
                loadingMore={overviewLoadingMore}
                onRefresh={() => void refreshOverview()}
                onLoadMore={() => void handleLoadMoreOverview()}
                onReconnect={() => void handleReconnect()}
                onInspectPlayer={(riotId) => void executeSearch(riotId)}
                onOpenAnalytics={() => setActiveTab('analytics')}
              />
            )}

            {activeTab === 'search' && (
              <SearchPage
                queryInput={searchInput}
                onQueryInputChange={setSearchInput}
                onExecuteSearch={(q) => void executeSearch(q)}
                onLoadMore={() => void handleLoadMoreSearch()}
                result={searchResult}
                recentSearches={recentSearches}
                metadata={metadata}
                density={settings.density}
                loading={searchLoading}
                loadingMore={searchLoadingMore}
                error={searchError}
              />
            )}

            {activeTab === 'champ-select' && (
              <ChampSelectPage
                status={status}
                snapshot={liveSession}
                metadata={metadata}
                loading={liveLoading}
                onRefresh={() => void refreshLiveSession()}
                onInspectPlayer={(riotId) => void executeSearch(riotId)}
              />
            )}

            {activeTab === 'augments' && (
              <AugmentAdvisorPage metadata={metadata} settings={settings} />
            )}

            {activeTab === 'mmr' && (
              <MmrPage onInspectPlayer={(riotId) => void executeSearch(riotId)} />
            )}

            {activeTab === 'analytics' && (
              <AnalyticsPage
                analytics={analytics}
                queueFilter={analyticsFilter}
                onQueueFilterChange={setAnalyticsFilter}
                onSyncCurrent={() => void handleSyncAnalytics()}
                onInspectPlayer={(riotId) => void executeSearch(riotId)}
                syncing={analyticsSyncing}
                syncProgress={syncProgress}
                metadata={metadata}
                density={settings.density}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsPage
                status={status}
                settings={settings}
                metadata={metadata}
                analytics={analytics}
                updateState={updateState}
                onUpdateSettings={handleUpdateSettings}
                onReconnect={() => void handleReconnect()}
                onRefreshMetadata={async () => {
                  const fresh = await window.hexlens.metadata.refresh()
                  setMetadata(fresh)
                  showToast(`已更新至 ${fresh.version} 中文静态资源`)
                }}
                onCheckUpdate={async () => {
                  const next = await window.hexlens.updater.check()
                  setUpdateState(next)
                  if (next.phase === 'available') {
                    setUpdateModalOpen(true)
                  } else if (next.phase === 'up-to-date') {
                    showToast('当前已是最新版本')
                  }
                }}
                onDownloadAndInstall={async () => {
                  setUpdateModalOpen(true)
                  await window.hexlens.updater.downloadAndInstall()
                }}
                onClearDb={async () => {
                  await window.hexlens.db.clear()
                  setCurrentResult(null)
                  setSearchResult(null)
                  setRecentSearches([])
                  await refreshAnalytics(null, analyticsFilter)
                  showToast('已清空本地缓存数据库')
                }}
              />
            )}
          </div>
        </main>
      </div>

      {updateState && (
        <UpdateModal
          open={updateModalOpen}
          state={updateState}
          onClose={() => setUpdateModalOpen(false)}
          onDownloadAndInstall={() => void window.hexlens.updater.downloadAndInstall()}
          onOpenReleasePage={() => void window.hexlens.updater.openReleasePage()}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium shadow-lg flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  )
}
