import React, { useEffect, useMemo, useState } from 'react'
import { Crown, RefreshCw, Search, Sparkles, X } from 'lucide-react'
import type { AugmentTierGrade, ChampionAugmentRating, OverlayScanResult } from '@shared/types'

const GRADE_STYLE: Record<
  AugmentTierGrade,
  { badge: string; ring: string; text: string }
> = {
  S: {
    badge: 'bg-amber-500 text-white',
    ring: 'border-amber-300 bg-amber-50/70',
    text: 'text-amber-700'
  },
  A: {
    badge: 'bg-emerald-600 text-white',
    ring: 'border-emerald-200 bg-emerald-50/50',
    text: 'text-emerald-700'
  },
  B: {
    badge: 'bg-blue-600 text-white',
    ring: 'border-blue-200 bg-blue-50/40',
    text: 'text-blue-700'
  },
  C: {
    badge: 'bg-slate-500 text-white',
    ring: 'border-slate-200 bg-slate-50/70',
    text: 'text-slate-600'
  },
  D: {
    badge: 'bg-rose-500 text-white',
    ring: 'border-rose-200 bg-rose-50/50',
    text: 'text-rose-700'
  }
}

const RARITY_LABEL: Record<string, { text: string; cls: string }> = {
  prismatic: { text: '棱彩', cls: 'bg-violet-100 text-violet-700' },
  gold: { text: '黄金', cls: 'bg-amber-100 text-amber-700' },
  silver: { text: '白银', cls: 'bg-slate-200 text-slate-700' },
  unknown: { text: '海克斯', cls: 'bg-slate-100 text-slate-600' }
}

export const OverlayView: React.FC = () => {
  const [data, setData] = useState<OverlayScanResult | null>(null)
  const [scanning, setScanning] = useState(false)
  const [keyword, setKeyword] = useState('')

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    const root = document.getElementById('root')
    if (root) root.style.background = 'transparent'

    void window.hexlens.overlay.getLastResult().then((last) => {
      if (last) setData(last)
    })

    const offData = window.hexlens.overlay.onData((next) => {
      setData(next)
      setScanning(false)
    })
    const offScan = window.hexlens.overlay.onScanning((flag) => {
      setScanning(flag)
    })

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        void window.hexlens.overlay.hide()
      }
    }
    window.addEventListener('keydown', onKeyDown)

    return () => {
      offData()
      offScan()
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const quickSearchHits = useMemo<ChampionAugmentRating[]>(() => {
    const q = keyword.trim().toLowerCase()
    if (!q || !data?.allRatings) return []
    return data.allRatings
      .filter((a) => a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q))
      .slice(0, 4)
  }, [keyword, data])

  const handleRescan = async (): Promise<void> => {
    setScanning(true)
    try {
      const next = await window.hexlens.overlay.rescan()
      setData(next)
    } finally {
      setScanning(false)
    }
  }

  return (
    <div className="p-2 w-full h-full select-none">
      <div className="w-full rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
        {/* Draggable Top Bar */}
        <div className="titlebar-drag px-3.5 py-2 border-b border-slate-200/80 bg-slate-50/90 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {data?.championIconUrl ? (
              <img
                src={data.championIconUrl}
                alt={data.championName}
                className="w-6 h-6 rounded-md border border-slate-200 object-cover shrink-0"
              />
            ) : (
              <div className="w-6 h-6 rounded-md bg-blue-600 text-white flex items-center justify-center shrink-0">
                <Sparkles className="w-3.5 h-3.5" />
              </div>
            )}
            <span className="text-xs font-bold text-slate-900 truncate">
              {data?.championName ?? '海克斯强度提示'}
            </span>
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 shrink-0">
              {data?.mode === 'arena' ? '斗魂竞技场' : '海克斯大乱斗'}
            </span>
            {data?.patch && (
              <span className="text-[10px] text-slate-400 font-mono shrink-0">v{data.patch}</span>
            )}
          </div>

          <div className="titlebar-no-drag flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleRescan()}
              className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
              <span>{scanning ? '识别中' : '重新识别'}</span>
            </button>
            <button
              type="button"
              onClick={() => void window.hexlens.overlay.hide()}
              title="关闭悬浮窗 (Esc)"
              className="w-6 h-6 rounded-lg hover:bg-slate-200/80 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 3-Card OCR Results */}
        <div className="p-3 space-y-2.5">
          {data?.error && (
            <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              {data.error}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2.5">
            {(data?.slots ?? []).map((slot) => {
              const r = slot.rating
              const style = r ? GRADE_STYLE[r.grade] : null
              const rarityInfo = r ? RARITY_LABEL[r.rarity] ?? RARITY_LABEL.unknown : null

              return (
                <div
                  key={slot.slot}
                  className={`rounded-xl border p-2.5 transition-all relative ${
                    r && style
                      ? `${style.ring} ${slot.isBest ? 'ring-2 ring-amber-400 shadow-sm' : ''}`
                      : 'border-slate-200 bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <span className="text-[10px] font-medium text-slate-500">{slot.slotLabel}</span>
                    {slot.isBest && r && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500 text-white inline-flex items-center gap-0.5">
                        <Crown className="w-2.5 h-2.5" />
                        首选
                      </span>
                    )}
                  </div>

                  {r && style ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-8 h-8 rounded-lg overflow-hidden bg-slate-800 border border-slate-200 shrink-0 flex items-center justify-center">
                            {r.iconUrl ? (
                              <img
                                src={r.iconUrl}
                                alt={r.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Sparkles className="w-4 h-4 text-white" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">{r.name}</div>
                            {rarityInfo && (
                              <span
                                className={`inline-block text-[9px] font-medium px-1.5 py-0.2 rounded mt-0.5 ${rarityInfo.cls}`}
                              >
                                {rarityInfo.text}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span
                            className={`inline-flex items-center justify-center w-7 h-7 rounded-lg text-sm font-black ${style.badge}`}
                          >
                            {r.grade}
                          </span>
                          <div className={`text-[10px] font-semibold mt-0.5 ${style.text}`}>
                            {r.gradeLabel}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-slate-500 tabular-nums pt-0.5 border-t border-slate-200/60">
                        {r.avgPlacement ? (
                          <span>均名次 #{r.avgPlacement} · 前四 {r.top4Rate}%</span>
                        ) : (
                          <span>当前英雄 T{r.tierNum} 评级</span>
                        )}
                        {r.personalGames ? (
                          <span className="font-semibold text-blue-600">
                            个人 {r.personalWinRate}% ({r.personalGames}场)
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="py-3 text-center">
                      <div className="text-[11px] text-slate-400">未识别到此卡</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        请确保处于无边框模式或在下方秒搜
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Quick Search / S-Tier Fallback Strip */}
          <div className="pt-1 flex items-center gap-2">
            <div className="relative w-52 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="手动秒搜符文名（如 冲拳）"
                className="w-full h-7 pl-7 pr-2.5 rounded-lg bg-slate-100 focus:bg-white border border-slate-200 focus:border-blue-500 focus:outline-none text-[11px] text-slate-900 placeholder:text-slate-400"
              />
            </div>

            <div className="flex-1 flex items-center gap-1.5 overflow-x-auto">
              {keyword.trim() ? (
                quickSearchHits.length > 0 ? (
                  quickSearchHits.map((item) => {
                    const st = GRADE_STYLE[item.grade]
                    return (
                      <span
                        key={item.augmentId}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] shrink-0"
                      >
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${st.badge}`}
                        >
                          {item.grade}
                        </span>
                        <span className="font-medium text-slate-800">{item.name}</span>
                        <span className={`text-[10px] ${st.text}`}>{item.gradeLabel}</span>
                      </span>
                    )
                  })
                ) : (
                  <span className="text-[11px] text-slate-400">未匹配到符文</span>
                )
              ) : (
                <>
                  <span className="text-[10px] font-medium text-amber-700 shrink-0">S 级推荐：</span>
                  {(data?.topRecommended ?? []).slice(0, 6).map((item) => (
                    <span
                      key={item.augmentId}
                      className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-800 shrink-0"
                    >
                      {item.name}
                    </span>
                  ))}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
