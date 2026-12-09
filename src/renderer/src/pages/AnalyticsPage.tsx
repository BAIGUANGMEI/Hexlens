import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  RefreshCw,
  ArrowUpDown,
  Users,
  ChevronRight,
  ChevronLeft,
  X,
  Database,
  FolderOpen,
  Search,
  Trophy,
  Flame,
  Swords,
  Clock,
  Sparkles,
  BarChart3,
  ListFilter,
  Shield
} from 'lucide-react'
import { QUEUE_CATEGORY_LABELS } from '@shared/queues'
import type {
  AugmentRarity,
  ChampionDrilldown,
  DbAugmentFullStat,
  DbMatchPage,
  DbOverviewStats,
  DbPlayerPage,
  LocalAnalyticsSnapshot,
  LocalChampionStat,
  QueueFilter,
  StaticMetadataBundle,
  SyncProgressState,
  UiDensity
} from '@shared/types'
import { AugmentBadge } from '../components/AugmentBadge'
import {
  ModeDistributionBar,
  TimeSlotBarChart,
  WinRateTrendChart
} from '../components/Charts'
import { MatchCard } from '../components/MatchCard'
import { PortalTooltip } from '../components/PortalTooltip'
import {
  formatDuration,
  formatNumber,
  formatRelativeTime,
  winRateColorClass
} from '../utils/format'

interface AnalyticsPageProps {
  analytics: LocalAnalyticsSnapshot | null
  queueFilter: QueueFilter
  onQueueFilterChange: (filter: QueueFilter) => void
  onSyncCurrent: () => void
  onInspectPlayer: (riotId: string) => void
  syncing: boolean
  syncProgress: SyncProgressState | null
  metadata: StaticMetadataBundle
  density?: UiDensity
}

type DbSubTab = 'overview' | 'matches' | 'players' | 'champions' | 'augments'
type ScopeMode = 'all' | 'self'
type ChampSortKey = 'games' | 'winRate' | 'kda' | 'avgDamage' | 'avgGold' | 'avgCs'
type AugSortKey = 'games' | 'winRate' | 'avgDamage'
type PlayerSortKey = 'games' | 'winRate' | 'mmr' | 'kda' | 'avgDamage' | 'lastPlayed'

const FILTERS: QueueFilter[] = ['all', 'hex-aram', 'arena', 'aram', 'ranked']

const RARITY_LABELS: Record<'all' | AugmentRarity, string> = {
  all: '全部稀有度',
  prismatic: '棱彩',
  gold: '黄金',
  silver: '白银',
  unknown: '其他'
}

const RARITY_PILL: Record<AugmentRarity, string> = {
  prismatic: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
  gold: 'bg-amber-50 text-amber-700 border-amber-200',
  silver: 'bg-slate-100 text-slate-600 border-slate-200',
  unknown: 'bg-slate-50 text-slate-500 border-slate-200'
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatDateShort(ts: number | null): string {
  if (!ts) return '—'
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}/${m}/${day}`
}

const PaginationBar: React.FC<{
  page: number
  pageSize: number
  total: number
  onPageChange: (nextPage: number) => void
}> = ({ page, pageSize, total, onPageChange }) => {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1
  const end = Math.min(total, page * pageSize)

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-slate-500 tabular-nums">
      <span>
        显示第 <strong className="text-slate-800">{start}</strong>–
        <strong className="text-slate-800">{end}</strong> 条，共{' '}
        <strong className="text-slate-800">{total}</strong> 条记录
      </span>
      <div className="inline-flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(1)}
          className="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
        >
          首页
        </button>
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 inline-flex items-center gap-0.5 disabled:opacity-40"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>上一页</span>
        </button>
        <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 inline-flex items-center gap-0.5 disabled:opacity-40"
        >
          <span>下一页</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(totalPages)}
          className="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
        >
          末页
        </button>
      </div>
    </div>
  )
}

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  analytics,
  queueFilter,
  onQueueFilterChange,
  onSyncCurrent,
  onInspectPlayer,
  syncing,
  syncProgress,
  metadata,
  density = 'comfortable'
}) => {
  const [subTab, setSubTab] = useState<DbSubTab>('overview')
  const [scope, setScope] = useState<ScopeMode>('all')

  // DB Overview state
  const [overview, setOverview] = useState<DbOverviewStats | null>(null)
  const [relationSearch, setRelationSearch] = useState('')

  // All Matches state
  const [matchSearch, setMatchSearch] = useState('')
  const [matchResultFilter, setMatchResultFilter] = useState<'all' | 'win' | 'loss'>('all')
  const [matchSortBy, setMatchSortBy] = useState<'newest' | 'oldest' | 'mmr' | 'duration'>('newest')
  const [matchPage, setMatchPage] = useState(1)
  const [matchData, setMatchData] = useState<DbMatchPage | null>(null)
  const [loadingMatches, setLoadingMatches] = useState(false)

  // All Players state
  const [playerSearch, setPlayerSearch] = useState('')
  const [playerMinGames, setPlayerMinGames] = useState(1)
  const [playerRelation, setPlayerRelation] = useState<'all' | 'ally' | 'enemy'>('all')
  const [playerSortBy, setPlayerSortBy] = useState<PlayerSortKey>('games')
  const [playerSortDesc, setPlayerSortDesc] = useState(true)
  const [playerPage, setPlayerPage] = useState(1)
  const [playerData, setPlayerData] = useState<DbPlayerPage | null>(null)
  const [loadingPlayers, setLoadingPlayers] = useState(false)

  // All Champions state
  const [champSearch, setChampSearch] = useState('')
  const [champMinGames, setChampMinGames] = useState(1)
  const [champSortKey, setChampSortKey] = useState<ChampSortKey>('games')
  const [champSortDesc, setChampSortDesc] = useState(true)
  const [champList, setChampList] = useState<LocalChampionStat[]>([])
  const [drilldown, setDrilldown] = useState<ChampionDrilldown | null>(null)
  const [loadingDrilldown, setLoadingDrilldown] = useState(false)

  // All Augments state
  const [augSearch, setAugSearch] = useState('')
  const [augRarity, setAugRarity] = useState<'all' | AugmentRarity>('all')
  const [augMinGames, setAugMinGames] = useState(1)
  const [augSortKey, setAugSortKey] = useState<AugSortKey>('games')
  const [augSortDesc, setAugSortDesc] = useState(true)
  const [augList, setAugList] = useState<DbAugmentFullStat[]>([])

  // Refresh DB overview whenever queueFilter, scope, or analytics cache count changes
  const refreshOverview = useCallback(async () => {
    try {
      const data = await window.hexlens.db.getOverview(queueFilter, scope)
      setOverview(data)
    } catch {
      // ignore
    }
  }, [queueFilter, scope])

  useEffect(() => {
    void refreshOverview()
  }, [refreshOverview, analytics?.totalCachedMatches])

  // Load All Matches when on 'matches' tab
  const loadMatches = useCallback(async () => {
    setLoadingMatches(true)
    try {
      const res = await window.hexlens.db.queryMatches({
        queueFilter,
        search: matchSearch,
        resultFilter: scope === 'self' ? matchResultFilter : 'all',
        onlySelf: scope === 'self',
        sortBy: matchSortBy,
        page: matchPage,
        pageSize: 20
      })
      setMatchData(res)
    } finally {
      setLoadingMatches(false)
    }
  }, [queueFilter, scope, matchSearch, matchResultFilter, matchSortBy, matchPage])

  useEffect(() => {
    if (subTab === 'matches') {
      void loadMatches()
    }
  }, [subTab, loadMatches, analytics?.totalCachedMatches])

  // Load All Players when on 'players' tab
  const loadPlayers = useCallback(async () => {
    setLoadingPlayers(true)
    try {
      const res = await window.hexlens.db.queryPlayers({
        queueFilter,
        search: playerSearch,
        minGames: playerMinGames,
        relation: playerRelation,
        sortBy: playerSortBy,
        sortDesc: playerSortDesc,
        page: playerPage,
        pageSize: 30
      })
      setPlayerData(res)
    } finally {
      setLoadingPlayers(false)
    }
  }, [
    queueFilter,
    playerSearch,
    playerMinGames,
    playerRelation,
    playerSortBy,
    playerSortDesc,
    playerPage
  ])

  useEffect(() => {
    if (subTab === 'players') {
      void loadPlayers()
    }
  }, [subTab, loadPlayers, analytics?.totalCachedMatches])

  // Load All Champions when on 'champions' tab
  useEffect(() => {
    if (subTab !== 'champions') return
    void window.hexlens.db.getChampionStats(scope, queueFilter).then((list) => {
      setChampList(list)
    })
  }, [subTab, scope, queueFilter, analytics?.totalCachedMatches])

  // Load All Augments when on 'augments' tab
  useEffect(() => {
    if (subTab !== 'augments') return
    void window.hexlens.db.getAugmentStats(scope, queueFilter).then((list) => {
      setAugList(list)
    })
  }, [subTab, scope, queueFilter, analytics?.totalCachedMatches])

  const openChampionDrilldown = async (championId: number): Promise<void> => {
    if (drilldown?.championId === championId) {
      setDrilldown(null)
      return
    }
    setLoadingDrilldown(true)
    try {
      const data = await window.hexlens.analytics.championDrilldown(
        analytics?.trackedSummoner?.puuid ?? null,
        championId,
        queueFilter,
        scope
      )
      setDrilldown(data)
    } finally {
      setLoadingDrilldown(false)
    }
  }

  const filteredChampions = useMemo(() => {
    const q = champSearch.trim().toLowerCase()
    const list = champList.filter((row) => {
      if (row.games < champMinGames) return false
      if (!q) return true
      const meta = metadata.champions[row.championId]
      return (
        meta?.name.toLowerCase().includes(q) ||
        meta?.title.toLowerCase().includes(q) ||
        meta?.key.toLowerCase().includes(q) ||
        String(row.championId).includes(q)
      )
    })
    list.sort((a, b) => {
      const diff = a[champSortKey] - b[champSortKey]
      return champSortDesc ? -diff : diff
    })
    return list
  }, [champList, champSearch, champMinGames, champSortKey, champSortDesc, metadata.champions])

  const filteredAugments = useMemo(() => {
    const q = augSearch.trim().toLowerCase()
    const list = augList.filter((row) => {
      if (row.games < augMinGames) return false
      const meta = metadata.augments[row.augmentId]
      const rarity: AugmentRarity = meta?.rarity ?? 'unknown'
      if (augRarity !== 'all' && rarity !== augRarity) return false
      if (!q) return true
      return (
        meta?.name.toLowerCase().includes(q) ||
        meta?.description.toLowerCase().includes(q) ||
        String(row.augmentId).includes(q)
      )
    })
    list.sort((a, b) => {
      const diff = a[augSortKey] - b[augSortKey]
      return augSortDesc ? -diff : diff
    })
    return list
  }, [augList, augSearch, augRarity, augMinGames, augSortKey, augSortDesc, metadata.augments])

  const filteredPartners = useMemo(() => {
    const q = relationSearch.trim().toLowerCase()
    const list = overview?.partners ?? analytics?.partnerStats ?? []
    if (!q) return list
    return list.filter((p) => `${p.gameName}#${p.tagLine}`.toLowerCase().includes(q))
  }, [overview, analytics, relationSearch])

  const filteredRivals = useMemo(() => {
    const q = relationSearch.trim().toLowerCase()
    const list = overview?.rivals ?? []
    if (!q) return list
    return list.filter((p) => `${p.gameName}#${p.tagLine}`.toLowerCase().includes(q))
  }, [overview, relationSearch])

  const handleChampSort = (key: ChampSortKey): void => {
    if (champSortKey === key) setChampSortDesc(!champSortDesc)
    else {
      setChampSortKey(key)
      setChampSortDesc(true)
    }
  }

  const handlePlayerSort = (key: PlayerSortKey): void => {
    setPlayerPage(1)
    if (playerSortBy === key) setPlayerSortDesc(!playerSortDesc)
    else {
      setPlayerSortBy(key)
      setPlayerSortDesc(true)
    }
  }

  const handleAugSort = (key: AugSortKey): void => {
    if (augSortKey === key) setAugSortDesc(!augSortDesc)
    else {
      setAugSortKey(key)
      setAugSortDesc(true)
    }
  }

  const drillChamp = drilldown ? metadata.champions[drilldown.championId] : undefined

  const SUB_TABS: Array<{
    id: DbSubTab
    label: string
    count?: number
    icon: React.ComponentType<{ className?: string }>
  }> = [
    { id: 'overview', label: '总览与极值', icon: BarChart3 },
    { id: 'matches', label: '全部对局', count: overview?.totalMatches, icon: Swords },
    { id: 'players', label: '全部玩家', count: overview?.totalUniquePlayers, icon: Users },
    { id: 'champions', label: '全量英雄', count: overview?.uniqueChampions, icon: Shield },
    { id: 'augments', label: '全量海克斯', count: overview?.uniqueAugments, icon: Sparkles }
  ]

  return (
    <div className="space-y-4">
      {/* Top Database Overview Banner */}
      <section className="card-surface rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm font-bold text-slate-900">本地数据库中心</h1>
                {overview?.earliestMatchAt && overview?.latestMatchAt && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 tabular-nums">
                    时间跨度 {formatDateShort(overview.earliestMatchAt)} ~{' '}
                    {formatDateShort(overview.latestMatchAt)}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                当前账号：{analytics?.trackedSummoner?.displayName ?? '未绑定'} · 本地 SQLite
                永久存储全部对局、10 人战绩、海克斯与隐分档案
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void window.hexlens.db.openFolder()}
              className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>打开目录</span>
            </button>
            <button
              type="button"
              onClick={onSyncCurrent}
              disabled={syncing}
              className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? '深度同步中...' : '深度同步（最多 200 场）'}</span>
            </button>
          </div>
        </div>

        {/* Sync Progress */}
        {syncing && syncProgress && syncProgress.active && (
          <div className="space-y-1.5 pt-1 tabular-nums">
            <div className="flex items-center justify-between text-xs">
              <span className="text-blue-700 font-medium">
                正在翻页同步第 {syncProgress.page}/{syncProgress.maxPages} 页 · 已拉取{' '}
                {syncProgress.totalFetched} 场（新增入库 {syncProgress.newSaved} 场）
              </span>
              <span className="text-slate-500 font-semibold">
                {Math.min(
                  100,
                  Math.round((syncProgress.page / Math.max(1, syncProgress.maxPages)) * 100)
                )}
                %
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-200"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((syncProgress.page / Math.max(1, syncProgress.maxPages)) * 100)
                  )}%`
                }}
              />
            </div>
          </div>
        )}

        {/* 5 Global SQLite KPI Tiles */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 tabular-nums">
          <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 px-3 py-2.5">
            <div className="text-[11px] text-slate-500">已存对局总数</div>
            <div className="text-lg font-extrabold text-slate-900 mt-0.5">
              {formatNumber(overview?.totalMatches ?? analytics?.totalCachedMatches ?? 0)}
            </div>
            <div className="text-[10px] text-slate-400">
              个人参战 {analytics?.totalTrackedGames ?? 0} 场
            </div>
          </div>
          <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 px-3 py-2.5">
            <div className="text-[11px] text-slate-500">对局人次记录</div>
            <div className="text-lg font-extrabold text-slate-900 mt-0.5">
              {formatNumber(overview?.totalParticipantRows ?? 0)}
            </div>
            <div className="text-[10px] text-slate-400">
              覆盖 {overview?.uniqueChampions ?? 0} 个英雄
            </div>
          </div>
          <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 px-3 py-2.5">
            <div className="text-[11px] text-slate-500">收录玩家总数</div>
            <div className="text-lg font-extrabold text-slate-900 mt-0.5">
              {formatNumber(overview?.totalUniquePlayers ?? analytics?.totalCachedSummoners ?? 0)}
            </div>
            <div className="text-[10px] text-slate-400">
              含段位锚点 {overview?.totalAnchoredPlayers ?? 0} 人
            </div>
          </div>
          <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 px-3 py-2.5">
            <div className="text-[11px] text-slate-500">海克斯选取记录</div>
            <div className="text-lg font-extrabold text-slate-900 mt-0.5">
              {formatNumber(overview?.totalAugmentPicks ?? 0)}
            </div>
            <div className="text-[10px] text-slate-400">
              覆盖 {overview?.uniqueAugments ?? 0} 种海克斯
            </div>
          </div>
          <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 px-3 py-2.5">
            <div className="text-[11px] text-slate-500">SQLite 文件体积</div>
            <div className="text-lg font-extrabold text-slate-900 mt-0.5">
              {formatBytes(overview?.dbSizeBytes ?? 0)}
            </div>
            <div className="text-[10px] text-slate-400 truncate" title={overview?.dbPath ?? ''}>
              hexlens.sqlite
            </div>
          </div>
        </div>

        {/* Mode Distribution Bar */}
        {overview && overview.modeBreakdown.length > 0 && (
          <ModeDistributionBar items={overview.modeBreakdown} />
        )}
      </section>

      {/* Sub-Tabs + Global Scope & Mode Filter Bar */}
      <section className="flex flex-wrap items-center justify-between gap-3">
        {/* Sub-tab Switcher */}
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-slate-200 shadow-2xs flex-wrap">
          {SUB_TABS.map((t) => {
            const Icon = t.icon
            const active = subTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSubTab(t.id)
                  setDrilldown(null)
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
                {typeof t.count === 'number' && t.count > 0 && (
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Scope + Mode Filters */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 text-xs">
            <button
              type="button"
              onClick={() => {
                setScope('all')
                setMatchPage(1)
                setDrilldown(null)
              }}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                scope === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
              }`}
            >
              全库视角
            </button>
            <button
              type="button"
              onClick={() => {
                setScope('self')
                setMatchPage(1)
                setDrilldown(null)
              }}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                scope === 'self' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
              }`}
            >
              仅当前账号
            </button>
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            {FILTERS.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setDrilldown(null)
                  setMatchPage(1)
                  setPlayerPage(1)
                  onQueueFilterChange(key)
                }}
                className={`px-2.5 py-1 rounded-lg text-xs transition-colors ${
                  queueFilter === key
                    ? 'bg-slate-900 text-white font-medium'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                }`}
              >
                {QUEUE_CATEGORY_LABELS[key]}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ============================================================
          TAB 1: 总览与极值 (Overview, Highlights, Trends, Partners & Rivals)
         ============================================================ */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          {/* Lifetime / DB Highlights */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 tabular-nums">
            {/* Max Damage */}
            <div className="card-surface rounded-2xl p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-rose-600">
                <Flame className="w-3.5 h-3.5" />
                <span>{scope === 'all' ? '全库最高单场伤害' : '个人最高单场伤害'}</span>
              </div>
              {overview?.highlights.maxDamage ? (
                <>
                  <div className="text-lg font-black text-slate-900">
                    {formatNumber(overview.highlights.maxDamage.value)}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 truncate">
                    {metadata.champions[overview.highlights.maxDamage.championId]?.iconUrl && (
                      <img
                        src={metadata.champions[overview.highlights.maxDamage.championId].iconUrl}
                        alt=""
                        className="w-4 h-4 rounded object-cover shrink-0"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => onInspectPlayer(overview.highlights.maxDamage!.playerName)}
                      className="hover:text-blue-600 truncate"
                    >
                      {overview.highlights.maxDamage.playerName}
                    </button>
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-400">暂无记录</div>
              )}
            </div>

            {/* Max Kills */}
            <div className="card-surface rounded-2xl p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-600">
                <Swords className="w-3.5 h-3.5" />
                <span>{scope === 'all' ? '全库最高单场击杀' : '个人最高单场击杀'}</span>
              </div>
              {overview?.highlights.maxKills ? (
                <>
                  <div className="text-lg font-black text-slate-900">
                    {overview.highlights.maxKills.value} 杀
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 truncate">
                    {metadata.champions[overview.highlights.maxKills.championId]?.iconUrl && (
                      <img
                        src={metadata.champions[overview.highlights.maxKills.championId].iconUrl}
                        alt=""
                        className="w-4 h-4 rounded object-cover shrink-0"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => onInspectPlayer(overview.highlights.maxKills!.playerName)}
                      className="hover:text-blue-600 truncate"
                    >
                      {overview.highlights.maxKills.playerName}
                    </button>
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-400">暂无记录</div>
              )}
            </div>

            {/* Highest MMR Match */}
            <div className="card-surface rounded-2xl p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-indigo-600">
                <Trophy className="w-3.5 h-3.5" />
                <span>最高质量均分局</span>
              </div>
              {overview?.highlights.highestMmrMatch ? (
                <>
                  <div className="text-lg font-black text-slate-900">
                    {overview.highlights.highestMmrMatch.avgMmr}{' '}
                    <span className="text-xs font-semibold text-indigo-600">
                      {overview.highlights.highestMmrMatch.tier}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {overview.highlights.highestMmrMatch.queueName} ·{' '}
                    {formatDateShort(overview.highlights.highestMmrMatch.gameCreation)}
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-400">暂无隐分数据</div>
              )}
            </div>

            {/* Longest Match */}
            <div className="card-surface rounded-2xl p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-sky-600">
                <Clock className="w-3.5 h-3.5" />
                <span>最长鏖战对局</span>
              </div>
              {overview?.highlights.longestMatch ? (
                <>
                  <div className="text-lg font-black text-slate-900">
                    {formatDuration(overview.highlights.longestMatch.duration)}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {overview.highlights.longestMatch.queueName} ·{' '}
                    {formatDateShort(overview.highlights.longestMatch.gameCreation)}
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-400">暂无记录</div>
              )}
            </div>

            {/* Personal Max Win Streak */}
            <div className="card-surface rounded-2xl p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-600">
                <Sparkles className="w-3.5 h-3.5" />
                <span>个人历史最长连胜</span>
              </div>
              <div className="text-lg font-black text-emerald-600">
                {overview?.highlights.maxWinStreak ?? 0} 连胜
              </div>
              <div className="text-[11px] text-slate-500">
                当前筛选总胜率{' '}
                <span className={`font-semibold ${winRateColorClass(analytics?.overallWinRate ?? 0)}`}>
                  {analytics?.overallWinRate ?? 0}%
                </span>
              </div>
            </div>
          </section>

          {/* Trend + Time-of-Day Charts */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="card-surface rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900">
                  个人近 30 场胜率走势（5 场滚动）
                </h2>
                <span className="text-[11px] text-slate-400">绿点胜 · 红点负</span>
              </div>
              <WinRateTrendChart points={analytics?.winRateTrend ?? []} />
            </div>

            <div className="card-surface rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900">个人时间段胜率分布</h2>
                <span className="text-[11px] text-slate-400">看看哪个时段状态最好</span>
              </div>
              <TimeSlotBarChart slots={analytics?.timeSlotStats ?? []} />
            </div>
          </section>

          {/* Partners & Rivals (Full Lists, Searchable) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-xs font-bold text-slate-800">
                社交交锋档案（同队开黑搭档 & 常见敌方对手）
              </h2>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  value={relationSearch}
                  onChange={(e) => setRelationSearch(e.target.value)}
                  placeholder="筛选搭档或对手名字..."
                  className="bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none w-44"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Allies */}
              <div className="card-surface rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-blue-600" />
                    <span>开黑搭档胜率榜（同队 ≥ 2 场）</span>
                  </h3>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    共 {filteredPartners.length} 人
                  </span>
                </div>

                {filteredPartners.length === 0 ? (
                  <div className="text-xs text-slate-400 py-8 text-center">
                    暂无同队 2 场以上的玩家记录
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[360px] overflow-y-auto pr-1">
                    {filteredPartners.map((partner) => {
                      const riotId = partner.tagLine
                        ? `${partner.gameName}#${partner.tagLine}`
                        : partner.gameName
                      const badge =
                        partner.games >= 3 && partner.winRate >= 60
                          ? { text: '上分搭子', cls: 'bg-emerald-50 text-emerald-700' }
                          : partner.games >= 3 && partner.winRate <= 40
                            ? { text: '毒奶警报', cls: 'bg-rose-50 text-rose-700' }
                            : null
                      return (
                        <div
                          key={partner.puuid}
                          className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onInspectPlayer(riotId)}
                                className="text-xs font-medium text-slate-800 hover:text-blue-600 truncate"
                              >
                                {riotId}
                              </button>
                              {badge && (
                                <span
                                  className={`text-[9px] font-medium px-1.5 py-0.5 rounded shrink-0 ${badge.cls}`}
                                >
                                  {badge.text}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 tabular-nums">
                              同队 {partner.games} 场 · {partner.wins}胜 {partner.losses}负 ·{' '}
                              {formatRelativeTime(partner.lastPlayedAt)}
                            </div>
                          </div>
                          <span
                            className={`text-xs font-bold tabular-nums shrink-0 ${winRateColorClass(
                              partner.winRate
                            )}`}
                          >
                            {partner.winRate}%
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Rivals (Enemies) */}
              <div className="card-surface rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <Swords className="w-3.5 h-3.5 text-rose-500" />
                    <span>常见敌方对手（对阵 ≥ 2 场，显示我方胜率）</span>
                  </h3>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    共 {filteredRivals.length} 人
                  </span>
                </div>

                {filteredRivals.length === 0 ? (
                  <div className="text-xs text-slate-400 py-8 text-center">
                    暂无对阵 2 场以上的常见对手
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[360px] overflow-y-auto pr-1">
                    {filteredRivals.map((rival) => {
                      const riotId = rival.tagLine
                        ? `${rival.gameName}#${rival.tagLine}`
                        : rival.gameName
                      const badge =
                        rival.games >= 3 && rival.winRate >= 65
                          ? { text: '提款机', cls: 'bg-emerald-50 text-emerald-700' }
                          : rival.games >= 3 && rival.winRate <= 35
                            ? { text: '苦主', cls: 'bg-rose-50 text-rose-700' }
                            : null
                      return (
                        <div
                          key={rival.puuid}
                          className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onInspectPlayer(riotId)}
                                className="text-xs font-medium text-slate-800 hover:text-blue-600 truncate"
                              >
                                {riotId}
                              </button>
                              {badge && (
                                <span
                                  className={`text-[9px] font-medium px-1.5 py-0.5 rounded shrink-0 ${badge.cls}`}
                                >
                                  {badge.text}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 tabular-nums">
                              对阵 {rival.games} 场 · 我方 {rival.wins}胜 {rival.losses}负 ·{' '}
                              {formatRelativeTime(rival.lastPlayedAt)}
                            </div>
                          </div>
                          <span
                            className={`text-xs font-bold tabular-nums shrink-0 ${winRateColorClass(
                              rival.winRate
                            )}`}
                          >
                            {rival.winRate}%
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ============================================================
          TAB 2: 全部对局 (Full Paginated Match Archive)
         ============================================================ */}
      {subTab === 'matches' && (
        <div className="space-y-3">
          <section className="card-surface rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap flex-1 min-w-[220px]">
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 focus-within:border-blue-400 focus-within:bg-white flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={matchSearch}
                  onChange={(e) => {
                    setMatchSearch(e.target.value)
                    setMatchPage(1)
                  }}
                  placeholder="搜玩家名、英雄名、模式或对局 ID..."
                  className="bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none w-full"
                />
                {matchSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setMatchSearch('')
                      setMatchPage(1)
                    }}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {scope === 'self' && (
                <div className="inline-flex items-center gap-1 text-xs">
                  {(
                    [
                      { id: 'all', label: '全部胜负' },
                      { id: 'win', label: '仅胜利' },
                      { id: 'loss', label: '仅失败' }
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setMatchResultFilter(opt.id)
                        setMatchPage(1)
                      }}
                      className={`px-2.5 py-1.5 rounded-lg border transition-colors ${
                        matchResultFilter === opt.id
                          ? 'bg-blue-50 border-blue-200 text-blue-700 font-medium'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs">
              <ListFilter className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={matchSortBy}
                onChange={(e) => {
                  setMatchSortBy(e.target.value as typeof matchSortBy)
                  setMatchPage(1)
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-700 outline-none"
              >
                <option value="newest">按时间：最新优先</option>
                <option value="oldest">按时间：最早优先</option>
                <option value="mmr">按质量：最高隐分局</option>
                <option value="duration">按时长：最长对局</option>
              </select>
            </div>
          </section>

          {loadingMatches ? (
            <div className="card-surface rounded-2xl py-14 text-center text-xs text-slate-400">
              正在查询本地对局库...
            </div>
          ) : !matchData || matchData.items.length === 0 ? (
            <div className="card-surface rounded-2xl py-14 text-center text-xs text-slate-400">
              当前筛选条件下没有匹配的对局记录
            </div>
          ) : (
            <>
              <div className="space-y-2.5">
                {matchData.items.map((match) => (
                  <MatchCard
                    key={match.gameId}
                    match={match}
                    metadata={metadata}
                    focusPuuid={analytics?.trackedSummoner?.puuid}
                    density={density}
                    onInspectPlayer={onInspectPlayer}
                  />
                ))}
              </div>
              <PaginationBar
                page={matchData.page}
                pageSize={matchData.pageSize}
                total={matchData.total}
                onPageChange={setMatchPage}
              />
            </>
          )}
        </div>
      )}

      {/* ============================================================
          TAB 3: 全部玩家 (Full Paginated Player Directory)
         ============================================================ */}
      {subTab === 'players' && (
        <div className="space-y-3">
          <section className="card-surface rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap flex-1 min-w-[220px]">
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 focus-within:border-blue-400 focus-within:bg-white flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={playerSearch}
                  onChange={(e) => {
                    setPlayerSearch(e.target.value)
                    setPlayerPage(1)
                  }}
                  placeholder="搜索玩家游戏名 / #标签..."
                  className="bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none w-full"
                />
                {playerSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlayerSearch('')
                      setPlayerPage(1)
                    }}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="inline-flex items-center gap-1 text-xs">
                {(
                  [
                    { id: 'all', label: '全部玩家' },
                    { id: 'ally', label: '同队过' },
                    { id: 'enemy', label: '对阵过' }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setPlayerRelation(opt.id)
                      setPlayerPage(1)
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border transition-colors ${
                      playerRelation === opt.id
                        ? 'bg-blue-50 border-blue-200 text-blue-700 font-medium'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">最少场次</span>
              {[1, 2, 5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => {
                    setPlayerMinGames(n)
                    setPlayerPage(1)
                  }}
                  className={`px-2 py-1 rounded-lg border tabular-nums ${
                    playerMinGames === n
                      ? 'bg-slate-900 text-white border-slate-900 font-medium'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {n === 1 ? '全部' : `≥${n}`}
                </button>
              ))}
            </div>
          </section>

          <section className="card-surface rounded-2xl overflow-hidden">
            {loadingPlayers ? (
              <div className="py-14 text-center text-xs text-slate-400">正在加载玩家库...</div>
            ) : !playerData || playerData.items.length === 0 ? (
              <div className="py-14 text-center text-xs text-slate-400">
                没有符合条件的本地玩家记录
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] text-slate-500 bg-slate-50">
                      <th className="py-2.5 px-4 font-medium">玩家</th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handlePlayerSort('mmr')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          隐藏分 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handlePlayerSort('games')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          场次 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handlePlayerSort('winRate')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          胜率 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handlePlayerSort('kda')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          KDA <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handlePlayerSort('avgDamage')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          场均伤害 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">常用英雄</th>
                      <th className="py-2.5 px-3 font-medium">同局关系</th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handlePlayerSort('lastPlayed')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          最近活跃 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {playerData.items.map((p) => {
                      const riotId = p.tagLine ? `${p.gameName}#${p.tagLine}` : p.gameName
                      const isSelf = p.puuid === analytics?.trackedSummoner?.puuid
                      return (
                        <tr
                          key={p.puuid}
                          className={`hover:bg-slate-50/80 transition-colors ${
                            isSelf ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={`${metadata.profileIconBaseUrl}/${p.profileIconId}.png`}
                                alt=""
                                className="w-7 h-7 rounded-lg object-cover border border-slate-200 bg-slate-100 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => onInspectPlayer(riotId)}
                                    className="font-semibold text-slate-900 hover:text-blue-600 truncate max-w-[160px]"
                                  >
                                    {p.gameName}
                                  </button>
                                  {p.tagLine && (
                                    <span className="text-[10px] text-slate-400">#{p.tagLine}</span>
                                  )}
                                  {isSelf && (
                                    <span className="text-[9px] px-1 rounded bg-blue-100 text-blue-700 font-semibold">
                                      我
                                    </span>
                                  )}
                                </div>
                                {p.rankedSoloText && (
                                  <div className="text-[10px] text-amber-600 font-medium">
                                    单双 {p.rankedSoloText}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            {p.mmr ? (
                              <div>
                                <span
                                  className="font-bold"
                                  style={{ color: p.mmrColor ?? '#1e293b' }}
                                >
                                  {p.mmr}
                                </span>
                                <div className="text-[10px] text-slate-400">{p.mmrTier}</div>
                              </div>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-800">{p.games}</td>
                          <td className="py-2.5 px-3">
                            <span className={`font-bold ${winRateColorClass(p.winRate)}`}>
                              {p.winRate}%
                            </span>
                            <div className="text-[10px] text-slate-400">
                              {p.wins}胜 {p.games - p.wins}负
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{p.kda}</div>
                            <div className="text-[10px] text-slate-400">
                              {p.avgKills}/{p.avgDeaths}/{p.avgAssists}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">
                            {formatNumber(p.avgDamage)}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1">
                              {p.topChampions.map((cid) => {
                                const cm = metadata.champions[cid]
                                return (
                                  <img
                                    key={cid}
                                    src={cm?.iconUrl}
                                    title={cm?.name ?? `#${cid}`}
                                    alt={cm?.name ?? ''}
                                    className="w-6 h-6 rounded-md object-cover border border-slate-200 bg-slate-100"
                                  />
                                )
                              })}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px]">
                            {isSelf ? (
                              <span className="text-blue-600 font-medium">本人</span>
                            ) : p.allyGames === 0 && p.enemyGames === 0 ? (
                              <span className="text-slate-300">—</span>
                            ) : (
                              <div className="space-y-0.5">
                                {p.allyGames > 0 && (
                                  <div className="text-blue-700">
                                    同队 {p.allyGames}场 ({Math.round((p.allyWins / p.allyGames) * 100)}%)
                                  </div>
                                )}
                                {p.enemyGames > 0 && (
                                  <div className="text-rose-600">
                                    对手 {p.enemyGames}场 (胜{Math.round((p.enemyWins / p.enemyGames) * 100)}%)
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-500">
                            {formatRelativeTime(p.lastPlayedAt)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {playerData && playerData.total > 0 && (
            <PaginationBar
              page={playerData.page}
              pageSize={playerData.pageSize}
              total={playerData.total}
              onPageChange={setPlayerPage}
            />
          )}
        </div>
      )}

      {/* ============================================================
          TAB 4: 全量英雄库 (All Champions + Full Drilldown w/ Matches)
         ============================================================ */}
      {subTab === 'champions' && (
        <div className="space-y-4">
          {/* Champion Drilldown Card */}
          {(drilldown || loadingDrilldown) && (
            <section className="card-surface rounded-2xl p-4 border-blue-200 space-y-4">
              {loadingDrilldown || !drilldown ? (
                <div className="py-6 text-center text-xs text-slate-400">正在加载单英雄复盘...</div>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                        {drillChamp?.iconUrl && (
                          <img
                            src={drillChamp.iconUrl}
                            alt={drillChamp.name}
                            className="w-full h-full object-cover"
                          />
                        )}
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          {drillChamp?.name ?? `英雄 #${drilldown.championId}`} ·{' '}
                          {scope === 'all' ? '全库复盘' : '个人历史复盘'}
                        </h3>
                        <p className="text-xs text-slate-500 tabular-nums">
                          共 {drilldown.games} 场 · {drilldown.wins}胜{' '}
                          {drilldown.games - drilldown.wins}负（胜率{' '}
                          <span className={`font-semibold ${winRateColorClass(drilldown.winRate)}`}>
                            {drilldown.winRate}%
                          </span>
                          ）
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDrilldown(null)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Item Winrates */}
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-700">常用出装胜率</div>
                      {drilldown.items.length === 0 ? (
                        <div className="text-xs text-slate-400">暂无出装记录</div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          {drilldown.items.map((it) => {
                            const meta = metadata.items[it.itemId]
                            return (
                              <div
                                key={it.itemId}
                                className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 border border-slate-100"
                              >
                                <PortalTooltip
                                  width={220}
                                  content={
                                    <>
                                      <div className="text-xs font-semibold text-slate-900 mb-1">
                                        {meta?.name ?? `装备 #${it.itemId}`}
                                      </div>
                                      <p className="text-[11px] text-slate-600 line-clamp-3">
                                        {meta?.plaintext || meta?.description || ''}
                                      </p>
                                    </>
                                  }
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <div className="w-7 h-7 rounded-md overflow-hidden border border-slate-200 bg-white shrink-0">
                                      {meta?.iconUrl && (
                                        <img
                                          src={meta.iconUrl}
                                          alt={meta.name}
                                          className="w-full h-full object-cover"
                                        />
                                      )}
                                    </div>
                                    <span className="text-[11px] font-medium text-slate-700 truncate max-w-[92px]">
                                      {meta?.name ?? `#${it.itemId}`}
                                    </span>
                                  </div>
                                </PortalTooltip>
                                <div className="text-right tabular-nums shrink-0">
                                  <div
                                    className={`text-[11px] font-bold ${winRateColorClass(it.winRate)}`}
                                  >
                                    {it.winRate}%
                                  </div>
                                  <div className="text-[10px] text-slate-400">{it.games}场</div>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {/* Augment Winrates on this champion */}
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-700">最适配海克斯强化符文</div>
                      {drilldown.augments.length === 0 ? (
                        <div className="text-xs text-slate-400">该英雄暂无海克斯强化符文记录</div>
                      ) : (
                        <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                          {drilldown.augments.map((aug) => (
                            <div
                              key={aug.augmentId}
                              className="flex items-center justify-between gap-2 py-1 px-2 rounded-lg bg-slate-50 border border-slate-100"
                            >
                              <AugmentBadge
                                augmentId={aug.augmentId}
                                meta={metadata.augments[aug.augmentId]}
                                size="sm"
                                showName
                              />
                              <div className="text-right tabular-nums shrink-0">
                                <span
                                  className={`text-xs font-bold ${winRateColorClass(aug.winRate)}`}
                                >
                                  {aug.winRate}%
                                </span>
                                <span className="text-[10px] text-slate-400 ml-1.5">
                                  {aug.games}场
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Recent Matches for this Champion */}
                  {drilldown.recentMatches.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <div className="text-xs font-semibold text-slate-700">
                        该英雄近期历史对局（最近 {drilldown.recentMatches.length} 场）
                      </div>
                      <div className="space-y-2">
                        {drilldown.recentMatches.map((m) => (
                          <MatchCard
                            key={m.gameId}
                            match={m}
                            metadata={metadata}
                            focusPuuid={
                              scope === 'self' ? analytics?.trackedSummoner?.puuid : undefined
                            }
                            density="compact"
                            onInspectPlayer={onInspectPlayer}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {/* Filter bar */}
          <section className="card-surface rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 focus-within:border-blue-400 focus-within:bg-white w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                value={champSearch}
                onChange={(e) => setChampSearch(e.target.value)}
                placeholder="搜英雄名 / 称号 / 英文..."
                className="bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none w-full"
              />
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">最少场次</span>
              {[1, 2, 5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setChampMinGames(n)}
                  className={`px-2 py-1 rounded-lg border tabular-nums ${
                    champMinGames === n
                      ? 'bg-slate-900 text-white border-slate-900 font-medium'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {n === 1 ? '全部' : `≥${n}`}
                </button>
              ))}
              <span className="text-[11px] text-slate-400 ml-2 tabular-nums">
                共 {filteredChampions.length} 个英雄
              </span>
            </div>
          </section>

          <section className="card-surface rounded-2xl overflow-hidden">
            {filteredChampions.length === 0 ? (
              <div className="py-14 text-center text-xs text-slate-400">
                暂无符合条件的英雄统计记录
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] text-slate-500 bg-slate-50">
                      <th className="py-2.5 px-4 font-medium">英雄（点击展开复盘）</th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handleChampSort('games')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          场次 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handleChampSort('winRate')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          胜率 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handleChampSort('kda')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          KDA <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handleChampSort('avgDamage')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          场均伤害 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handleChampSort('avgGold')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          场均经济 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handleChampSort('avgCs')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          场均补刀 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {filteredChampions.map((row) => {
                      const champ = metadata.champions[row.championId]
                      const isSelected = drilldown?.championId === row.championId
                      return (
                        <tr
                          key={row.championId}
                          onClick={() => void openChampionDrilldown(row.championId)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                                {champ?.iconUrl ? (
                                  <img
                                    src={champ.iconUrl}
                                    alt={champ.name}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400">
                                    {row.championId}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <div>
                                  <div className="font-semibold text-slate-900">
                                    {champ?.name ?? `英雄 #${row.championId}`}
                                  </div>
                                  <div className="text-[10px] text-slate-400">
                                    {row.wins}胜 {row.losses}负
                                  </div>
                                </div>
                                <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-700">{row.games}</td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2">
                              <span className={`font-bold w-11 ${winRateColorClass(row.winRate)}`}>
                                {row.winRate}%
                              </span>
                              <div className="w-16 h-1.5 rounded-full bg-slate-200 overflow-hidden hidden sm:block">
                                <div
                                  className={`h-full rounded-full ${
                                    row.winRate >= 52 ? 'bg-emerald-500' : 'bg-rose-400'
                                  }`}
                                  style={{ width: `${row.winRate}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{row.kda}</div>
                            <div className="text-[10px] text-slate-400">
                              {row.avgKills}/{row.avgDeaths}/{row.avgAssists}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">
                            {formatNumber(row.avgDamage)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">
                            {formatNumber(row.avgGold)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">{row.avgCs}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ============================================================
          TAB 5: 全量海克斯库 (All Augments — No 24-item cap!)
         ============================================================ */}
      {subTab === 'augments' && (
        <div className="space-y-3">
          <section className="card-surface rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap flex-1 min-w-[220px]">
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 focus-within:border-blue-400 focus-within:bg-white w-60">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={augSearch}
                  onChange={(e) => setAugSearch(e.target.value)}
                  placeholder="搜海克斯名称或效果..."
                  className="bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none w-full"
                />
              </div>

              <div className="inline-flex items-center gap-1 text-xs">
                {(['all', 'prismatic', 'gold', 'silver'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setAugRarity(r)}
                    className={`px-2.5 py-1.5 rounded-lg border transition-colors ${
                      augRarity === r
                        ? 'bg-blue-50 border-blue-200 text-blue-700 font-medium'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {RARITY_LABELS[r]}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">最少场次</span>
              {[1, 2, 5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setAugMinGames(n)}
                  className={`px-2 py-1 rounded-lg border tabular-nums ${
                    augMinGames === n
                      ? 'bg-slate-900 text-white border-slate-900 font-medium'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {n === 1 ? '全部' : `≥${n}`}
                </button>
              ))}
              <span className="text-[11px] text-slate-400 ml-2 tabular-nums">
                共 {filteredAugments.length} 种海克斯
              </span>
            </div>
          </section>

          <section className="card-surface rounded-2xl overflow-hidden">
            {filteredAugments.length === 0 ? (
              <div className="py-14 text-center text-xs text-slate-400">
                暂无符合条件的海克斯强化符文记录
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] text-slate-500 bg-slate-50">
                      <th className="py-2.5 px-4 font-medium">海克斯强化符文</th>
                      <th className="py-2.5 px-3 font-medium">稀有度</th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handleAugSort('games')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          选取次数 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handleAugSort('winRate')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          胜率 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => handleAugSort('avgDamage')}
                          className="inline-flex items-center gap-1 hover:text-blue-600"
                        >
                          场均伤害 <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-medium">常见搭配英雄</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {filteredAugments.map((row) => {
                      const meta = metadata.augments[row.augmentId]
                      const rarity: AugmentRarity = meta?.rarity ?? 'unknown'
                      return (
                        <tr key={row.augmentId} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-4">
                            <AugmentBadge
                              augmentId={row.augmentId}
                              meta={meta}
                              size="sm"
                              showName
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${RARITY_PILL[rarity]}`}
                            >
                              {RARITY_LABELS[rarity]}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-800">
                            {row.games}
                            <span className="text-[10px] text-slate-400 font-normal ml-1">
                              ({row.wins}胜)
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2">
                              <span className={`font-bold w-11 ${winRateColorClass(row.winRate)}`}>
                                {row.winRate}%
                              </span>
                              <div className="w-16 h-1.5 rounded-full bg-slate-200 overflow-hidden hidden sm:block">
                                <div
                                  className={`h-full rounded-full ${
                                    row.winRate >= 52 ? 'bg-emerald-500' : 'bg-rose-400'
                                  }`}
                                  style={{ width: `${row.winRate}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">
                            {formatNumber(row.avgDamage)}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1">
                              {row.topChampions.map((cid) => {
                                const cm = metadata.champions[cid]
                                return (
                                  <img
                                    key={cid}
                                    src={cm?.iconUrl}
                                    title={cm?.name ?? `#${cid}`}
                                    alt={cm?.name ?? ''}
                                    className="w-6 h-6 rounded-md object-cover border border-slate-200 bg-slate-100"
                                  />
                                )
                              })}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
