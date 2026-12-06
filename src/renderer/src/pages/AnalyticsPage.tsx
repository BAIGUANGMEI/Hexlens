import React, { useMemo, useState } from 'react'
import { RefreshCw, ArrowUpDown, Users, ChevronRight, X } from 'lucide-react'
import { QUEUE_CATEGORY_LABELS } from '@shared/queues'
import type {
  ChampionDrilldown,
  LocalAnalyticsSnapshot,
  QueueFilter,
  StaticMetadataBundle,
  SyncProgressState
} from '@shared/types'
import { AugmentBadge } from '../components/AugmentBadge'
import {
  ModeDistributionBar,
  TimeSlotBarChart,
  WinRateTrendChart
} from '../components/Charts'
import { PortalTooltip } from '../components/PortalTooltip'
import { formatNumber, winRateColorClass } from '../utils/format'

interface AnalyticsPageProps {
  analytics: LocalAnalyticsSnapshot | null
  queueFilter: QueueFilter
  onQueueFilterChange: (filter: QueueFilter) => void
  onSyncCurrent: () => void
  onInspectPlayer: (riotId: string) => void
  syncing: boolean
  syncProgress: SyncProgressState | null
  metadata: StaticMetadataBundle
}

type SortKey = 'games' | 'winRate' | 'kda' | 'avgDamage' | 'avgGold'

const FILTERS: QueueFilter[] = ['all', 'hex-aram', 'arena', 'aram', 'ranked']

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  analytics,
  queueFilter,
  onQueueFilterChange,
  onSyncCurrent,
  onInspectPlayer,
  syncing,
  syncProgress,
  metadata
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('games')
  const [sortDesc, setSortDesc] = useState(true)
  const [drilldown, setDrilldown] = useState<ChampionDrilldown | null>(null)
  const [loadingDrilldown, setLoadingDrilldown] = useState(false)

  const handleSort = (key: SortKey): void => {
    if (sortKey === key) {
      setSortDesc(!sortDesc)
    } else {
      setSortKey(key)
      setSortDesc(true)
    }
  }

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
        queueFilter
      )
      setDrilldown(data)
    } finally {
      setLoadingDrilldown(false)
    }
  }

  const sortedChampions = useMemo(() => {
    const list = [...(analytics?.championStats ?? [])]
    list.sort((a, b) => {
      const diff = a[sortKey] - b[sortKey]
      return sortDesc ? -diff : diff
    })
    return list
  }, [analytics, sortKey, sortDesc])

  const drillChamp = drilldown ? metadata.champions[drilldown.championId] : undefined

  return (
    <div className="space-y-5">
      {/* Header + Mode Breakdown Bar */}
      <section className="card-surface rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-sm font-bold text-slate-900">本地战绩统计</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              统计账号：{analytics?.trackedSummoner?.displayName ?? '暂无'} · 已缓存{' '}
              {analytics?.totalCachedMatches ?? 0} 场对局
            </p>
          </div>

          <button
            type="button"
            onClick={onSyncCurrent}
            disabled={syncing}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? '深度同步中...' : '深度同步（最多 200 场）'}</span>
          </button>
        </div>

        {syncing && syncProgress && syncProgress.active && (
          <div className="space-y-1.5 pt-1 tabular-nums">
            <div className="flex items-center justify-between text-xs">
              <span className="text-blue-700 font-medium">
                正在翻页同步第 {syncProgress.page}/{syncProgress.maxPages} 页 · 已拉取{' '}
                {syncProgress.totalFetched} 场（新增入库 {syncProgress.newSaved} 场）
              </span>
              <span className="text-slate-500 font-semibold">
                {Math.min(100, Math.round((syncProgress.page / Math.max(1, syncProgress.maxPages)) * 100))}%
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

        {analytics && analytics.modeBreakdown.length > 0 && (
          <ModeDistributionBar items={analytics.modeBreakdown} />
        )}
      </section>

      {/* Filters */}
      <section className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {FILTERS.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setDrilldown(null)
                onQueueFilterChange(key)
              }}
              className={`px-2.5 py-1 rounded-lg text-xs transition-colors ${
                queueFilter === key
                  ? 'bg-blue-600 text-white font-medium'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {QUEUE_CATEGORY_LABELS[key]}
            </button>
          ))}
        </div>

        {analytics && analytics.totalTrackedGames > 0 && (
          <div className="text-xs text-slate-500 tabular-nums">
            共 <span className="font-semibold text-slate-900">{analytics.totalTrackedGames}</span> 场 ·
            胜率{' '}
            <span className={`font-bold ${winRateColorClass(analytics.overallWinRate)}`}>
              {analytics.overallWinRate}%
            </span>
          </div>
        )}
      </section>

      {/* Trend + Time-of-Day Row */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card-surface rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-900">近 30 场胜率走势（5 场滚动）</h2>
            <span className="text-[11px] text-slate-400">绿点胜 · 红点负</span>
          </div>
          <WinRateTrendChart points={analytics?.winRateTrend ?? []} />
        </div>

        <div className="card-surface rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-900">时间段胜率分布</h2>
            <span className="text-[11px] text-slate-400">看看哪个时段状态最好</span>
          </div>
          <TimeSlotBarChart slots={analytics?.timeSlotStats ?? []} />
        </div>
      </section>

      {/* Champion Drilldown Card (when user clicks a champion row) */}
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
                      {drillChamp?.name ?? `英雄 #${drilldown.championId}`} · 个人历史复盘
                    </h3>
                    <p className="text-xs text-slate-500 tabular-nums">
                      共 {drilldown.games} 场 · {drilldown.wins}胜 {drilldown.games - drilldown.wins}负（胜率{' '}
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
                              <div className={`text-[11px] font-bold ${winRateColorClass(it.winRate)}`}>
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
                    <div className="space-y-1.5">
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
                            <span className={`text-xs font-bold ${winRateColorClass(aug.winRate)}`}>
                              {aug.winRate}%
                            </span>
                            <span className="text-[10px] text-slate-400 ml-1.5">{aug.games}场</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* Main Split: Champion Table + Partners & Augments */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_300px] gap-5 items-start">
        <section className="card-surface rounded-2xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-900">常用英雄胜率排行</h2>
            <span className="text-[11px] text-slate-400">点击任意英雄展开出装与符文复盘</span>
          </div>

          {sortedChampions.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-400">
              暂无本地缓存统计，请连接游戏后同步战绩。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] text-slate-500 bg-slate-50">
                    <th className="py-2.5 px-4 font-medium">英雄</th>
                    <th className="py-2.5 px-3 font-medium">
                      <button
                        type="button"
                        onClick={() => handleSort('games')}
                        className="inline-flex items-center gap-1 hover:text-blue-600"
                      >
                        场次 <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium">
                      <button
                        type="button"
                        onClick={() => handleSort('winRate')}
                        className="inline-flex items-center gap-1 hover:text-blue-600"
                      >
                        胜率 <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium">
                      <button
                        type="button"
                        onClick={() => handleSort('kda')}
                        className="inline-flex items-center gap-1 hover:text-blue-600"
                      >
                        KDA <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium">
                      <button
                        type="button"
                        onClick={() => handleSort('avgDamage')}
                        className="inline-flex items-center gap-1 hover:text-blue-600"
                      >
                        场均伤害 <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium">
                      <button
                        type="button"
                        onClick={() => handleSort('avgGold')}
                        className="inline-flex items-center gap-1 hover:text-blue-600"
                      >
                        场均经济 <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {sortedChampions.map((row) => {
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
                        <td className="py-2.5 px-3 text-slate-700">{formatNumber(row.avgDamage)}</td>
                        <td className="py-2.5 px-3 text-slate-600">{formatNumber(row.avgGold)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right Sidebar: Partner Leaderboard + Augments */}
        <div className="space-y-4">
          <section className="card-surface rounded-2xl p-4 space-y-3">
            <h2 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-blue-600" />
              开黑搭档胜率榜（同队 ≥ 2 场）
            </h2>

            {!analytics || analytics.partnerStats.length === 0 ? (
              <div className="text-xs text-slate-400 py-6 text-center">暂无同队 2 场以上的好友记录</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {analytics.partnerStats.slice(0, 8).map((partner) => {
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
                            {partner.gameName}
                          </button>
                          {badge && (
                            <span className={`text-[9px] font-medium px-1.5 py-0.5 rounded shrink-0 ${badge.cls}`}>
                              {badge.text}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 tabular-nums">
                          同队 {partner.games} 场 · {partner.wins}胜 {partner.losses}负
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
          </section>

          <section className="card-surface rounded-2xl p-4 space-y-3">
            <h2 className="text-xs font-semibold text-slate-900">个人强化符文胜率</h2>
            {!analytics || analytics.augmentStats.length === 0 ? (
              <div className="text-xs text-slate-400 py-6 text-center">暂无强化符文记录</div>
            ) : (
              <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1">
                {analytics.augmentStats.map((item) => (
                  <div
                    key={item.augmentId}
                    className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 last:border-0"
                  >
                    <AugmentBadge
                      augmentId={item.augmentId}
                      meta={metadata.augments[item.augmentId]}
                      size="sm"
                      showName
                    />
                    <div className="text-right tabular-nums shrink-0">
                      <div className={`text-xs font-bold ${winRateColorClass(item.winRate)}`}>
                        {item.winRate}%
                      </div>
                      <div className="text-[10px] text-slate-400">{item.games} 场</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
