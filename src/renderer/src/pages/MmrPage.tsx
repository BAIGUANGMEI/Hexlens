import React, { useCallback, useEffect, useState } from 'react'
import { Gauge, RefreshCw, Search, Info } from 'lucide-react'
import { QUEUE_CATEGORY_LABELS } from '@shared/queues'
import type { MmrConfidence, MmrSystemSummary, QueueFilter } from '@shared/types'
import { winRateColorClass } from '../utils/format'

interface MmrPageProps {
  onInspectPlayer: (riotId: string) => void
}

const MODES: QueueFilter[] = ['all', 'hex-aram', 'arena', 'aram', 'ranked']

const CONFIDENCE_BADGE: Record<MmrConfidence, { text: string; cls: string }> = {
  high: { text: '高置信度', cls: 'bg-emerald-50 text-emerald-700' },
  medium: { text: '中置信度', cls: 'bg-blue-50 text-blue-700' },
  low: { text: '样本较少', cls: 'bg-slate-100 text-slate-500' }
}

export const MmrPage: React.FC<MmrPageProps> = ({ onInspectPlayer }) => {
  const [mode, setMode] = useState<QueueFilter>('all')
  const [search, setSearch] = useState('')
  const [minGames, setMinGames] = useState(1)
  const [summary, setSummary] = useState<MmrSystemSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [recomputing, setRecomputing] = useState(false)

  const loadSummary = useCallback(async () => {
    setLoading(true)
    try {
      const res = await window.hexlens.mmr.getSummary(mode, search, minGames)
      setSummary(res)
    } finally {
      setLoading(false)
    }
  }, [mode, search, minGames])

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadSummary()
    }, 120)
    return () => clearTimeout(timer)
  }, [loadSummary])

  const handleRecompute = async (): Promise<void> => {
    setRecomputing(true)
    try {
      const res = await window.hexlens.mmr.recompute(mode)
      setSummary(res)
      if (search || minGames > 1) {
        await loadSummary()
      }
    } finally {
      setRecomputing(false)
    }
  }

  const maxBucket = Math.max(1, ...(summary?.distribution.map((d) => d.count) ?? [1]))
  const self = summary?.selfProfile

  return (
    <div className="space-y-5">
      {/* Header + Self MMR Hero */}
      <section className="card-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Gauge className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">全库隐藏分（MMR）估算系统</h1>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                已建模{' '}
                <span className="font-semibold text-slate-800">{summary?.totalPlayers ?? 0}</span>{' '}
                名玩家 · 基于{' '}
                <span className="font-semibold text-slate-800">{summary?.totalMatchesUsed ?? 0}</span>{' '}
                场对局与{' '}
                <span className="font-semibold text-slate-800">{summary?.anchoredPlayers ?? 0}</span>{' '}
                个段位锚点
                {summary?.computeMs ? ` · 耗时 ${summary.computeMs}ms` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={recomputing}
            onClick={() => void handleRecompute()}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${recomputing ? 'animate-spin' : ''}`} />
            <span>{recomputing ? '计算中...' : '重算全库隐分'}</span>
          </button>
        </div>

        {/* Self Profile Strip */}
        {self && (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 flex flex-wrap items-center justify-between gap-4 tabular-nums">
            <div className="flex items-center gap-4">
              <div>
                <div className="text-[11px] text-slate-400">
                  我的预估隐分（{QUEUE_CATEGORY_LABELS[mode]}）
                </div>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="text-2xl font-black text-slate-900">{self.mmr}</span>
                  <span className="text-xs text-slate-400">±{self.uncertainty}</span>
                  <span
                    style={{ backgroundColor: `${self.tierColor}18`, color: self.tierColor }}
                    className="text-xs font-bold px-2 py-0.5 rounded-md"
                  >
                    约 {self.equivalentTier}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-6 text-xs">
              <div>
                <div className="text-[11px] text-slate-400">库内分位</div>
                <div className="font-bold text-blue-600 mt-0.5">超过 {self.percentile}% 玩家</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">同局平均隐分</div>
                <div className="font-bold text-slate-800 mt-0.5">{self.lobbyAvgMmr}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">样本与置信度</div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="font-semibold text-slate-700">{self.games} 场</span>
                  <span
                    className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                      CONFIDENCE_BADGE[self.confidence].cls
                    }`}
                  >
                    {CONFIDENCE_BADGE[self.confidence].text}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Mode Switch + Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4 items-stretch">
        {/* Controls */}
        <section className="card-surface rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`px-3 py-1.5 rounded-lg text-xs transition-colors ${
                  mode === m
                    ? 'bg-blue-600 text-white font-medium'
                    : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                {QUEUE_CATEGORY_LABELS[m]}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索全库任意玩家隐分（游戏名 / #标签）..."
                className="w-full h-9 pl-8 pr-3 rounded-lg bg-slate-50 focus:bg-white border border-slate-200 focus:border-blue-500 focus:outline-none text-xs text-slate-900 placeholder:text-slate-400"
              />
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
              {[
                { val: 1, label: '全部玩家' },
                { val: 2, label: '≥2 场' },
                { val: 5, label: '≥5 场' }
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setMinGames(opt.val)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    minGames === opt.val
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Tier Distribution Histogram */}
        <section className="card-surface rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">库内隐分段位分布</span>
            <span className="text-[11px] text-slate-400">按预估等效段位</span>
          </div>
          <div className="flex items-end justify-between gap-1.5 h-20 pt-2">
            {(summary?.distribution ?? []).map((b) => {
              const hPct = b.count > 0 ? Math.max(12, Math.round((b.count / maxBucket) * 100)) : 4
              return (
                <div key={b.tierLabel} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                  <span className="text-[10px] text-slate-500 tabular-nums">{b.count}</span>
                  <div
                    className={`w-full rounded-t-md transition-all ${
                      b.count > 0 ? 'bg-blue-500/80' : 'bg-slate-100'
                    }`}
                    style={{ height: `${hPct}%` }}
                  />
                  <span className="text-[9px] text-slate-400 truncate max-w-full">{b.tierLabel}</span>
                </div>
              )
            })}
          </div>
        </section>
      </div>

      {/* Leaderboard Table */}
      <section className="card-surface rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-900">
            所有玩家隐藏分排行（Top {summary?.leaderboard.length ?? 0}）
          </h2>
          <span className="text-[11px] text-slate-400">点击玩家名可直接搜索战绩</span>
        </div>

        {loading && !summary ? (
          <div className="py-12 text-center text-xs text-slate-400">正在加载隐分榜...</div>
        ) : !summary || summary.leaderboard.length === 0 ? (
          <div className="py-14 text-center text-xs text-slate-400">
            暂无符合条件的玩家隐分记录，请先同步战绩或放宽筛选条件。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500 bg-slate-50">
                  <th className="py-2.5 px-4 font-medium w-14">排名</th>
                  <th className="py-2.5 px-3 font-medium">玩家</th>
                  <th className="py-2.5 px-3 font-medium">预估隐分</th>
                  <th className="py-2.5 px-3 font-medium">等效段位</th>
                  <th className="py-2.5 px-3 font-medium">场次 / 胜率</th>
                  <th className="py-2.5 px-3 font-medium">同局均分</th>
                  <th className="py-2.5 px-3 font-medium">置信度</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {summary.leaderboard.map((row, idx) => {
                  const isSelf = self && row.puuid === self.puuid
                  const riotId = row.tagLine ? `${row.gameName}#${row.tagLine}` : row.gameName
                  const conf = CONFIDENCE_BADGE[row.confidence]
                  return (
                    <tr
                      key={row.puuid}
                      className={`transition-colors ${
                        isSelf ? 'bg-blue-50/70' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono text-slate-400 font-semibold">
                        #{idx + 1}
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => onInspectPlayer(riotId)}
                          className="font-semibold text-slate-900 hover:text-blue-600 transition-colors text-left"
                        >
                          {row.gameName}
                          {row.tagLine && (
                            <span className="text-slate-400 font-normal">#{row.tagLine}</span>
                          )}
                          {isSelf && (
                            <span className="ml-1.5 text-[10px] px-1.5 py-0.2 rounded bg-blue-100 text-blue-700">
                              我
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="font-bold text-slate-900">{row.mmr}</span>
                        <span className="text-[10px] text-slate-400 ml-1">±{row.uncertainty}</span>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          style={{ backgroundColor: `${row.tierColor}16`, color: row.tierColor }}
                          className="text-[11px] font-semibold px-2 py-0.5 rounded-md"
                        >
                          {row.equivalentTier}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="text-slate-700 font-medium">{row.games} 场</span>
                        <span className={`ml-2 font-bold ${winRateColorClass(row.winRate)}`}>
                          {row.winRate}%
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{row.lobbyAvgMmr}</td>
                      <td className="py-2.5 px-3">
                        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${conf.cls}`}>
                          {conf.text}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Algorithm Explanation */}
      <section className="card-surface rounded-2xl p-4 text-xs text-slate-500 flex items-start gap-2.5 leading-relaxed">
        <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-slate-700">算法原理：</span>
          结合「明面排位段位锚点（黑铁 800 → 王者 2650+）」+「同局匹配共现图 8 轮阻尼扩散（弱化高频开黑权重）」+「按时间顺序的团队 Elo 与局内 MVP/表现微调」，为本地数据库中所有遇过的玩家动态收敛隐藏分与不确定度 ±σ。随着同步对局和搜索玩家越多，全库隐分锚定会越来越精确。
        </div>
      </section>
    </div>
  )
}
