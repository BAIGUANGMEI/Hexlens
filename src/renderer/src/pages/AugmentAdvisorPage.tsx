import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Crosshair, Radio, RefreshCw, ScanEye, Search, Sparkles, Square } from 'lucide-react'
import type {
  AppSettings,
  AugmentAdvisorMode,
  AugmentRarity,
  AugmentTierGrade,
  ChampionAugmentGuide,
  ChampionAugmentRating,
  OverlayWatcherStatus,
  StaticMetadataBundle
} from '@shared/types'
import { PortalTooltip } from '../components/PortalTooltip'

interface AugmentAdvisorPageProps {
  metadata: StaticMetadataBundle
  settings: AppSettings
}

const GRADES: Array<{ grade: AugmentTierGrade; title: string; badge: string; border: string }> = [
  {
    grade: 'S',
    title: 'S 级 · 必拿核心',
    badge: 'bg-amber-500 text-white',
    border: 'border-amber-200 bg-amber-50/35'
  },
  {
    grade: 'A',
    title: 'A 级 · 优质推荐',
    badge: 'bg-emerald-600 text-white',
    border: 'border-emerald-200 bg-emerald-50/25'
  },
  {
    grade: 'B',
    title: 'B 级 · 常规可用',
    badge: 'bg-blue-600 text-white',
    border: 'border-blue-200 bg-blue-50/20'
  },
  {
    grade: 'C',
    title: 'C 级 · 偏弱备选',
    badge: 'bg-slate-500 text-white',
    border: 'border-slate-200 bg-slate-50/50'
  },
  {
    grade: 'D',
    title: 'D 级 · 慎选陷阱',
    badge: 'bg-rose-500 text-white',
    border: 'border-rose-200 bg-rose-50/25'
  }
]

const RARITY_FILTERS: Array<{ value: 'all' | AugmentRarity; label: string }> = [
  { value: 'all', label: '全部品质' },
  { value: 'prismatic', label: '棱彩' },
  { value: 'gold', label: '黄金' },
  { value: 'silver', label: '白银' }
]

const RARITY_PILL: Record<AugmentRarity, { text: string; cls: string }> = {
  prismatic: { text: '棱彩', cls: 'bg-violet-100 text-violet-700' },
  gold: { text: '黄金', cls: 'bg-amber-100 text-amber-700' },
  silver: { text: '白银', cls: 'bg-slate-200 text-slate-700' },
  unknown: { text: '海克斯', cls: 'bg-slate-100 text-slate-600' }
}

export const AugmentAdvisorPage: React.FC<AugmentAdvisorPageProps> = ({ metadata, settings }) => {
  const [championId, setChampionId] = useState<number>(157)
  const [mode, setMode] = useState<AugmentAdvisorMode>('hex-aram')
  const [detectedSource, setDetectedSource] = useState<string>('none')
  const [guide, setGuide] = useState<ChampionAugmentGuide | null>(null)
  const [loading, setLoading] = useState(false)
  const [watcherStatus, setWatcherStatus] = useState<OverlayWatcherStatus | null>(null)

  const [champSearch, setChampSearch] = useState('')
  const [champMenuOpen, setChampMenuOpen] = useState(false)
  const [rarityFilter, setRarityFilter] = useState<'all' | AugmentRarity>('all')
  const [augmentSearch, setAugmentSearch] = useState('')

  const allChampions = useMemo(() => {
    return Object.values(metadata.champions).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }, [metadata.champions])

  const filteredChampions = useMemo(() => {
    const q = champSearch.trim().toLowerCase()
    if (!q) return allChampions.slice(0, 40)
    return allChampions
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          c.key.toLowerCase().includes(q)
      )
      .slice(0, 30)
  }, [allChampions, champSearch])

  const loadGuide = useCallback(
    async (cid: number, targetMode: AugmentAdvisorMode, forceRefresh = false) => {
      setLoading(true)
      try {
        const res = await window.hexlens.augment.getGuide(cid, targetMode, forceRefresh)
        setGuide(res)
      } finally {
        setLoading(false)
      }
    },
    []
  )

  const detectCurrent = useCallback(async () => {
    const detected = await window.hexlens.augment.detectActive()
    setDetectedSource(detected.source)
    if (detected.championId) {
      setChampionId(detected.championId)
      setMode(detected.mode)
      await loadGuide(detected.championId, detected.mode, false)
    } else {
      await loadGuide(championId, mode, false)
    }
  }, [championId, mode, loadGuide])

  useEffect(() => {
    void detectCurrent()
    void window.hexlens.augment.getWatcherStatus().then(setWatcherStatus)
    const off = window.hexlens.augment.onWatcherStatus(setWatcherStatus)
    return () => off()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSelectChampion = (id: number): void => {
    setChampionId(id)
    setChampMenuOpen(false)
    setChampSearch('')
    void loadGuide(id, mode, false)
  }

  const handleModeChange = (nextMode: AugmentAdvisorMode): void => {
    setMode(nextMode)
    void loadGuide(championId, nextMode, false)
  }

  const handleToggleWatcher = async (): Promise<void> => {
    if (watcherStatus?.running) {
      const st = await window.hexlens.augment.stopWatcher()
      setWatcherStatus(st)
    } else {
      const st = await window.hexlens.augment.startWatcher(championId, mode)
      setWatcherStatus(st)
    }
  }

  const filteredAugments = useMemo(() => {
    const list = guide?.augments ?? []
    const q = augmentSearch.trim().toLowerCase()
    return list.filter((a) => {
      if (rarityFilter !== 'all' && a.rarity !== rarityFilter) return false
      if (q && !a.name.toLowerCase().includes(q) && !a.description.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [guide, rarityFilter, augmentSearch])

  const groupedByGrade = useMemo(() => {
    const map = new Map<AugmentTierGrade, ChampionAugmentRating[]>()
    for (const g of GRADES) map.set(g.grade, [])
    for (const item of filteredAugments) {
      map.get(item.grade)?.push(item)
    }
    return map
  }, [filteredAugments])

  const selectedChamp = metadata.champions[championId]

  return (
    <div className="space-y-5">
      {/* Top Control Banner */}
      <section className="card-surface rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
              {selectedChamp?.iconUrl ? (
                <img
                  src={selectedChamp.iconUrl}
                  alt={selectedChamp.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-slate-400">
                  <Sparkles className="w-5 h-5" />
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base font-bold text-slate-900">
                  {selectedChamp?.name ?? `英雄 #${championId}`} · 海克斯强度指南
                </h1>
                {guide && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
                    版本 {guide.patch}
                  </span>
                )}
                {detectedSource !== 'none' && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                    已自动识别当前对局英雄
                  </span>
                )}
                {watcherStatus?.running && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium inline-flex items-center gap-1">
                    <Radio className="w-3 h-3 animate-pulse" />
                    实时监听中
                    {watcherStatus.lastScanMs > 0 ? ` · ${watcherStatus.lastScanMs}ms` : ''}
                    {watcherStatus.detectedCount > 0
                      ? ` · 已贴标 ${watcherStatus.detectedCount} 卡`
                      : ''}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                对局中自动贴在 3 张 / 4 张（城邦）海克斯卡片上方显示 S~D 等级与「推荐」徽章，点刷新海克斯自动秒更新；也可按{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[11px] text-slate-700">
                  {settings.overlayShortcut || 'Alt+A'}
                </kbd>{' '}
                强制重扫（需无边框窗口模式）。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void detectCurrent()}
              className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors"
            >
              <Crosshair className="w-3.5 h-3.5" />
              识别当前英雄
            </button>

            <button
              type="button"
              onClick={() => void handleToggleWatcher()}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                watcherStatus?.running
                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                  : 'bg-blue-600 hover:bg-blue-700 text-white'
              }`}
            >
              {watcherStatus?.running ? (
                <>
                  <Square className="w-3 h-3" />
                  <span>停止实时贴标</span>
                </>
              ) : (
                <>
                  <ScanEye className="w-3.5 h-3.5" />
                  <span>开启实时贴标</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Mode, Champion Picker, Rarity & Search */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Mode Switch */}
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => handleModeChange('hex-aram')}
                className={`px-3 py-1 rounded-md font-medium transition-colors ${
                  mode === 'hex-aram'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                海克斯大乱斗
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('arena')}
                className={`px-3 py-1 rounded-md font-medium transition-colors ${
                  mode === 'arena'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                斗魂竞技场
              </button>
            </div>

            {/* Champion Picker */}
            <div className="relative">
              <input
                type="text"
                value={champSearch}
                onFocus={() => setChampMenuOpen(true)}
                onBlur={() => setTimeout(() => setChampMenuOpen(false), 180)}
                onChange={(e) => {
                  setChampSearch(e.target.value)
                  setChampMenuOpen(true)
                }}
                placeholder={`切换英雄（当前：${selectedChamp?.name ?? championId}）`}
                className="w-48 h-8 px-3 rounded-lg bg-slate-50 focus:bg-white border border-slate-200 focus:border-blue-500 focus:outline-none text-xs text-slate-800 placeholder:text-slate-400"
              />
              {champMenuOpen && (
                <div className="absolute left-0 top-full mt-1 z-40 w-56 max-h-64 overflow-y-auto rounded-xl bg-white border border-slate-200 shadow-xl py-1">
                  {filteredChampions.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault()
                        handleSelectChampion(c.id)
                      }}
                      className="w-full px-3 py-1.5 text-left text-xs hover:bg-blue-50 flex items-center gap-2 text-slate-700"
                    >
                      <img
                        src={c.iconUrl}
                        alt={c.name}
                        className="w-5 h-5 rounded object-cover shrink-0"
                      />
                      <span className="font-medium truncate">{c.name}</span>
                      <span className="text-[10px] text-slate-400 truncate">{c.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Rarity Pills */}
            <div className="flex items-center gap-1">
              {RARITY_FILTERS.map((rf) => (
                <button
                  key={rf.value}
                  type="button"
                  onClick={() => setRarityFilter(rf.value)}
                  className={`px-2.5 py-1 rounded-lg text-xs transition-colors ${
                    rarityFilter === rf.value
                      ? 'bg-blue-600 text-white font-medium'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {rf.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={augmentSearch}
                onChange={(e) => setAugmentSearch(e.target.value)}
                placeholder="筛选符文名称..."
                className="w-40 h-8 pl-8 pr-2.5 rounded-lg bg-slate-50 focus:bg-white border border-slate-200 focus:border-blue-500 focus:outline-none text-xs text-slate-800 placeholder:text-slate-400"
              />
            </div>

            <button
              type="button"
              onClick={() => void loadGuide(championId, mode, true)}
              disabled={loading}
              title="刷新该英雄最新强度数据"
              className="h-8 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-600 inline-flex items-center justify-center transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-600' : ''}`} />
            </button>
          </div>
        </div>
      </section>

      {/* Tier Groups */}
      {loading && !guide ? (
        <div className="card-surface rounded-2xl py-16 text-center text-xs text-slate-400">
          正在加载当前版本海克斯强度数据...
        </div>
      ) : (
        <div className="space-y-4">
          {GRADES.map((g) => {
            const items = groupedByGrade.get(g.grade) ?? []
            if (items.length === 0) return null

            return (
              <section key={g.grade} className={`card-surface rounded-2xl p-4 border ${g.border}`}>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-md text-xs font-black ${g.badge}`}>
                      {g.grade}
                    </span>
                    <h2 className="text-xs font-bold text-slate-900">{g.title}</h2>
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums">{items.length} 个</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                  {items.map((item) => {
                    const rp = RARITY_PILL[item.rarity] ?? RARITY_PILL.unknown
                    return (
                      <PortalTooltip
                        key={item.augmentId}
                        width={256}
                        content={
                          <>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-xs font-semibold text-slate-900">
                                {item.name}
                              </span>
                              <span
                                className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${rp.cls}`}
                              >
                                {rp.text}
                              </span>
                            </div>
                            <p className="text-[11px] leading-relaxed text-slate-600 whitespace-pre-line">
                              {item.description}
                            </p>
                          </>
                        }
                      >
                        <div className="w-full p-2.5 rounded-xl bg-white border border-slate-200/80 hover:border-blue-300 flex items-center justify-between gap-2 transition-colors">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-8 h-8 rounded-lg overflow-hidden bg-slate-800 shrink-0 flex items-center justify-center">
                              {item.iconUrl ? (
                                <img
                                  src={item.iconUrl}
                                  alt={item.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <Sparkles className="w-4 h-4 text-white" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {item.name}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className={`text-[9px] font-medium px-1.5 rounded ${rp.cls}`}>
                                  {rp.text}
                                </span>
                                {item.avgPlacement && (
                                  <span className="text-[10px] text-slate-400 tabular-nums">
                                    #{item.avgPlacement}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {item.personalGames ? (
                            <div className="text-right tabular-nums shrink-0">
                              <div className="text-[11px] font-bold text-blue-600">
                                {item.personalWinRate}%
                              </div>
                              <div className="text-[9px] text-slate-400">
                                个人{item.personalGames}场
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </PortalTooltip>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
