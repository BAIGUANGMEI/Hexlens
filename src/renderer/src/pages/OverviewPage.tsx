import React, { useMemo, useState } from 'react'
import { RefreshCw, WifiOff, Award, Loader2, ChevronDown, Gauge } from 'lucide-react'
import { QUEUE_CATEGORY_LABELS } from '@shared/queues'
import type {
  LcuConnectionState,
  LocalAnalyticsSnapshot,
  PlayerSearchResult,
  QueueFilter,
  StaticMetadataBundle,
  UiDensity
} from '@shared/types'
import { MatchCard } from '../components/MatchCard'
import { RecentFormStrip, WinRateRing } from '../components/Charts'
import { OverviewSkeleton } from '../components/Skeleton'
import { formatRanked, winRateColorClass } from '../utils/format'

interface OverviewPageProps {
  status: LcuConnectionState
  currentResult: PlayerSearchResult | null
  analytics: LocalAnalyticsSnapshot | null
  metadata: StaticMetadataBundle
  density: UiDensity
  loading: boolean
  loadingMore: boolean
  onRefresh: () => void
  onLoadMore: () => void
  onReconnect: () => void
  onInspectPlayer: (riotId: string) => void
  onOpenAnalytics: () => void
}

const FILTERS: QueueFilter[] = ['all', 'hex-aram', 'arena', 'aram', 'ranked']

export const OverviewPage: React.FC<OverviewPageProps> = ({
  status,
  currentResult,
  analytics,
  metadata,
  density,
  loading,
  loadingMore,
  onRefresh,
  onLoadMore,
  onReconnect,
  onInspectPlayer,
  onOpenAnalytics
}) => {
  const [filter, setFilter] = useState<QueueFilter>('all')

  const filteredMatches = useMemo(() => {
    const list = currentResult?.matches ?? []
    if (filter === 'all') return list
    return list.filter((m) => m.queueCategory === filter)
  }, [currentResult, filter])

  const recentStats = useMemo(() => {
    const list = filteredMatches
    const games = list.length
    const wins = list.filter((m) => m.focusParticipant.win).length
    let k = 0
    let d = 0
    let a = 0
    for (const m of list) {
      k += m.focusParticipant.kills
      d += m.focusParticipant.deaths
      a += m.focusParticipant.assists
    }
    return {
      games,
      wins,
      losses: games - wins,
      winRate: games > 0 ? Math.round((wins / games) * 100) : 0,
      kda: games > 0 ? ((k + a) / Math.max(1, d)).toFixed(2) : '0.00',
      form: list.slice(0, 10).map((m) => m.focusParticipant.win)
    }
  }, [filteredMatches])

  if (loading && !currentResult) {
    return <OverviewSkeleton />
  }

  if (!currentResult && !loading) {
    return (
      <div className="h-full flex items-center justify-center py-16">
        <div className="card-surface max-w-md w-full rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center">
            <WifiOff className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-slate-900">等待连接英雄联盟客户端</h2>
            <p className="text-xs leading-relaxed text-slate-500">
              请先登录国服英雄联盟客户端，软件会自动识别本机账号并加载近期战绩。
            </p>
            {status.error && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
                {status.error}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onReconnect}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            重新检测客户端
          </button>
        </div>
      </div>
    )
  }

  const summoner = currentResult?.summoner
  const avatarUrl = summoner
    ? `${metadata.profileIconBaseUrl}/${summoner.profileIconId}.png`
    : ''

  return (
    <div className="space-y-5">
      {/* Summoner Header + SVG Winrate Ring + Recent Form */}
      <section className="card-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="relative w-14 h-14 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
              {avatarUrl && (
                <img
                  src={avatarUrl}
                  alt={summoner?.displayName}
                  className="w-full h-full object-cover"
                />
              )}
              <span className="absolute bottom-0 inset-x-0 text-center text-[10px] font-mono font-semibold bg-slate-900/75 text-white">
                Lv.{summoner?.summonerLevel ?? 1}
              </span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900">
                  {summoner?.gameName ?? '加载中...'}
                  {summoner?.tagLine && (
                    <span className="text-slate-400 font-normal ml-1">#{summoner.tagLine}</span>
                  )}
                </h1>
                {currentResult?.fromCache && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
                    本地缓存
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 mt-1.5 text-xs text-slate-500 flex-wrap">
                <span className="inline-flex items-center gap-1">
                  <Award className="w-3.5 h-3.5 text-amber-500" />
                  单双排：{formatRanked(summoner?.rankedSolo)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Award className="w-3.5 h-3.5 text-blue-500" />
                  灵活组排：{formatRanked(summoner?.rankedFlex)}
                </span>
                {currentResult?.mmr && (
                  <span
                    style={{
                      backgroundColor: `${currentResult.mmr.tierColor}15`,
                      color: currentResult.mmr.tierColor
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold tabular-nums"
                  >
                    <Gauge className="w-3 h-3" />
                    预估隐分 {currentResult.mmr.mmr} · {currentResult.mmr.equivalentTier}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-6">
            <WinRateRing
              winRate={recentStats.winRate}
              wins={recentStats.wins}
              losses={recentStats.losses}
              size={60}
            />
            <div className="hidden sm:block text-right tabular-nums">
              <div className="text-[11px] text-slate-400">综合 KDA</div>
              <div className="text-lg font-bold text-slate-900">{recentStats.kda}</div>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-600' : ''}`} />
              <span>{loading ? '同步中' : '刷新'}</span>
            </button>
          </div>
        </div>

        {recentStats.form.length > 0 && (
          <div className="pt-3 border-t border-slate-100 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">近 10 场状态</span>
              <RecentFormStrip results={recentStats.form} />
            </div>
            <span className="text-[11px] text-slate-400 tabular-nums">
              本地已累计 {analytics?.totalCachedMatches ?? 0} 场对局（每局结束自动入库）
            </span>
          </div>
        )}
      </section>

      {/* Main Split */}
      <div className="grid grid-cols-1 xl:grid-cols-[260px_1fr] gap-5 items-start">
        <section className="card-surface rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">常用英雄</h2>
            <button
              type="button"
              onClick={onOpenAnalytics}
              className="text-xs text-blue-600 hover:text-blue-700"
            >
              全部统计
            </button>
          </div>

          {!analytics || analytics.championStats.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">暂无本地英雄统计</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {analytics.championStats.slice(0, 6).map((stat) => {
                const champ = metadata.champions[stat.championId]
                return (
                  <div
                    key={stat.championId}
                    className="flex items-center justify-between gap-2.5 py-2.5 first:pt-1 last:pb-1"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                        {champ?.iconUrl ? (
                          <img
                            src={champ.iconUrl}
                            alt={champ.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400">
                            {stat.championId}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 truncate">
                          {champ?.name ?? `英雄 #${stat.championId}`}
                        </div>
                        <div className="text-[10px] text-slate-400 tabular-nums">
                          KDA {stat.kda} · {stat.avgKills}/{stat.avgDeaths}/{stat.avgAssists}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 tabular-nums">
                      <div className={`text-xs font-bold ${winRateColorClass(stat.winRate)}`}>
                        {stat.winRate}%
                      </div>
                      <div className="text-[10px] text-slate-400">{stat.games} 场</div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-sm font-semibold text-slate-900">近期战绩</h2>
            <div className="flex items-center gap-1 flex-wrap">
              {FILTERS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-2.5 py-1 rounded-lg text-xs transition-colors ${
                    filter === key
                      ? 'bg-blue-600 text-white font-medium'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {QUEUE_CATEGORY_LABELS[key]}
                </button>
              ))}
            </div>
          </div>

          {filteredMatches.length === 0 ? (
            <div className="card-surface rounded-xl py-12 text-center text-xs text-slate-400">
              当前筛选模式下暂无对局记录
            </div>
          ) : (
            <div className="space-y-2">
              {filteredMatches.map((match) => (
                <MatchCard
                  key={match.gameId}
                  match={match}
                  metadata={metadata}
                  focusPuuid={summoner?.puuid}
                  density={density}
                  onInspectPlayer={onInspectPlayer}
                />
              ))}

              {currentResult?.hasMore ? (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                  className="w-full py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-medium text-slate-600 hover:text-blue-600 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      <span>正在加载更早对局...</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>
                        加载更多战绩（+20 场 · 当前已加载 {currentResult.matches.length} 场）
                      </span>
                    </>
                  )}
                </button>
              ) : (
                <div className="py-3 text-center text-[11px] text-slate-400 tabular-nums">
                  已加载全部可查询战绩（共 {currentResult?.matches.length ?? 0} 场）
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
