import React, { useMemo, useState } from 'react'
import { Clock, Award, AlertCircle, Loader2, ChevronDown, Gauge } from 'lucide-react'
import { QUEUE_CATEGORY_LABELS } from '@shared/queues'
import type {
  PlayerSearchResult,
  QueueFilter,
  RecentSearchItem,
  StaticMetadataBundle,
  UiDensity
} from '@shared/types'
import { MatchCard } from '../components/MatchCard'
import { SearchAutocomplete } from '../components/SearchAutocomplete'
import { MatchListSkeleton } from '../components/Skeleton'
import { RecentFormStrip, WinRateRing } from '../components/Charts'
import { formatRanked } from '../utils/format'

interface SearchPageProps {
  queryInput: string
  onQueryInputChange: (val: string) => void
  onExecuteSearch: (query: string) => void
  onLoadMore: () => void
  result: PlayerSearchResult | null
  recentSearches: RecentSearchItem[]
  metadata: StaticMetadataBundle
  density: UiDensity
  loading: boolean
  loadingMore: boolean
  error: string | null
}

const FILTERS: QueueFilter[] = ['all', 'hex-aram', 'arena', 'aram', 'ranked', 'other']

export const SearchPage: React.FC<SearchPageProps> = ({
  queryInput,
  onQueryInputChange,
  onExecuteSearch,
  onLoadMore,
  result,
  recentSearches,
  metadata,
  density,
  loading,
  loadingMore,
  error
}) => {
  const [filter, setFilter] = useState<QueueFilter>('all')

  const filteredMatches = useMemo(() => {
    const list = result?.matches ?? []
    if (filter === 'all') return list
    return list.filter((m) => m.queueCategory === filter)
  }, [result, filter])

  const summary = useMemo(() => {
    const games = filteredMatches.length
    const wins = filteredMatches.filter((m) => m.focusParticipant.win).length
    return {
      games,
      wins,
      losses: games - wins,
      winRate: games > 0 ? Math.round((wins / games) * 100) : 0,
      form: filteredMatches.slice(0, 10).map((m) => m.focusParticipant.win)
    }
  }, [filteredMatches])

  return (
    <div className="space-y-5">
      <section className="card-surface rounded-2xl p-5 space-y-3">
        <SearchAutocomplete
          value={queryInput}
          onChange={onQueryInputChange}
          onSubmit={onExecuteSearch}
          placeholder="输入国服「游戏名#标签」查询战绩（自动联想历史与常开黑好友）"
          size="md"
          buttonLabel={loading ? '查询中' : '查询'}
          loading={loading}
        />

        {recentSearches.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 mr-1">
              <Clock className="w-3 h-3" />
              最近：
            </span>
            {recentSearches.slice(0, 8).map((item) => {
              const label = item.tagLine ? `${item.gameName}#${item.tagLine}` : item.gameName
              return (
                <button
                  key={item.puuid}
                  type="button"
                  onClick={() => {
                    onQueryInputChange(label)
                    onExecuteSearch(label)
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-xs text-slate-700 hover:text-blue-700 transition-colors"
                >
                  {item.gameName}
                  {item.tagLine && <span className="text-slate-400">#{item.tagLine}</span>}
                </button>
              )
            })}
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {loading && <MatchListSkeleton count={5} />}

      {!loading && result && (
        <div className="space-y-4">
          <section className="card-surface rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="relative w-12 h-12 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <img
                    src={`${metadata.profileIconBaseUrl}/${result.summoner.profileIconId}.png`}
                    alt={result.summoner.displayName}
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute bottom-0 inset-x-0 text-center text-[9px] font-mono bg-slate-900/75 text-white">
                    Lv.{result.summoner.summonerLevel}
                  </span>
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900">
                      {result.summoner.gameName}
                      {result.summoner.tagLine && (
                        <span className="text-slate-400 font-normal">#{result.summoner.tagLine}</span>
                      )}
                    </h2>
                    {result.fromCache && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
                        本地缓存
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 mt-1 text-xs text-slate-500 flex-wrap">
                    <span className="inline-flex items-center gap-1">
                      <Award className="w-3.5 h-3.5 text-amber-500" />
                      单双排：{formatRanked(result.summoner.rankedSolo)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Award className="w-3.5 h-3.5 text-blue-500" />
                      灵活组排：{formatRanked(result.summoner.rankedFlex)}
                    </span>
                    {result.mmr && (
                      <span
                        style={{
                          backgroundColor: `${result.mmr.tierColor}15`,
                          color: result.mmr.tierColor
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold tabular-nums"
                      >
                        <Gauge className="w-3 h-3" />
                        预估隐分 {result.mmr.mmr} · {result.mmr.equivalentTier}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <WinRateRing
                winRate={summary.winRate}
                wins={summary.wins}
                losses={summary.losses}
                size={56}
              />
            </div>

            {summary.form.length > 0 && (
              <div className="pt-2.5 border-t border-slate-100 flex items-center gap-2">
                <span className="text-[11px] text-slate-400">近期走势</span>
                <RecentFormStrip results={summary.form} />
              </div>
            )}
          </section>

          <div className="flex items-center gap-1.5 flex-wrap">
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

          {filteredMatches.length === 0 ? (
            <div className="card-surface rounded-xl py-12 text-center text-xs text-slate-400">
              该筛选模式下暂无战绩记录
            </div>
          ) : (
            <div className="space-y-2">
              {filteredMatches.map((match) => (
                <MatchCard
                  key={match.gameId}
                  match={match}
                  metadata={metadata}
                  focusPuuid={result.summoner.puuid}
                  density={density}
                  onInspectPlayer={(riotId) => {
                    onQueryInputChange(riotId)
                    onExecuteSearch(riotId)
                  }}
                />
              ))}

              {result.hasMore ? (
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
                        加载更多战绩（+20 场 · 当前已加载 {result.matches.length} 场）
                      </span>
                    </>
                  )}
                </button>
              ) : (
                <div className="py-3 text-center text-[11px] text-slate-400 tabular-nums">
                  已加载全部可查询战绩（共 {result.matches.length} 场）
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
