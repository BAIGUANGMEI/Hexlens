import React, { useEffect, useMemo, useState } from 'react'
import {
  Swords,
  RefreshCw,
  ExternalLink,
  Users,
  Shield,
  Gauge,
  Sparkles,
  ArrowLeftRight,
  Zap,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  CheckCircle2
} from 'lucide-react'
import { GAMEFLOW_ZH_MAP, POSITION_ZH_MAP } from '@shared/queues'
import type {
  AugmentTierGrade,
  ChampSnipeConfig,
  ChampSnipeResultEvent,
  ChampionPickRecommendation,
  LcuConnectionState,
  LivePlayerAnalysis,
  LiveSessionSnapshot,
  StaticMetadataBundle,
  TeamCompAdvice
} from '@shared/types'
import { LiveCardsSkeleton } from '../components/Skeleton'
import { winRateColorClass } from '../utils/format'

interface ChampSelectPageProps {
  status: LcuConnectionState
  snapshot: LiveSessionSnapshot | null
  metadata: StaticMetadataBundle
  loading: boolean
  onRefresh: () => void
  onInspectPlayer: (riotId: string) => void
}

const PREMADE_BADGE_COLORS = [
  'bg-indigo-50 text-indigo-700 border-indigo-200',
  'bg-amber-50 text-amber-700 border-amber-200',
  'bg-teal-50 text-teal-700 border-teal-200'
]

const COMP_GRADE_COLORS: Record<TeamCompAdvice['overallGrade'], string> = {
  S: 'bg-amber-500 text-white',
  A: 'bg-emerald-600 text-white',
  B: 'bg-blue-600 text-white',
  C: 'bg-rose-500 text-white'
}

const PICK_TIER_COLORS: Record<AugmentTierGrade, string> = {
  S: 'bg-amber-500 text-white',
  A: 'bg-emerald-600 text-white',
  B: 'bg-blue-600 text-white',
  C: 'bg-slate-500 text-white',
  D: 'bg-rose-500 text-white'
}

const DEFAULT_SNIPE_CONFIG: ChampSnipeConfig = {
  enabled: false,
  championIds: [],
  autoLock: true,
  benchSnipe: true,
  disableAfterSuccess: true
}

const ChampSnipePanel: React.FC<{
  metadata: StaticMetadataBundle
}> = ({ metadata }) => {
  const [config, setConfig] = useState<ChampSnipeConfig>(DEFAULT_SNIPE_CONFIG)
  const [query, setQuery] = useState('')
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [lastResult, setLastResult] = useState<ChampSnipeResultEvent | null>(null)

  useEffect(() => {
    void window.hexlens.live.getSnipeConfig().then((cfg) => {
      if (cfg) setConfig(cfg)
    })
    const offCfg = window.hexlens.live.onSnipeConfig((cfg) => {
      setConfig(cfg)
    })
    const offRes = window.hexlens.live.onSnipeResult((evt) => {
      setLastResult(evt)
    })
    return () => {
      offCfg()
      offRes()
    }
  }, [])

  const allChampions = useMemo(() => {
    return Object.values(metadata.champions).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }, [metadata.champions])

  const filteredChampions = useMemo(() => {
    const q = query.trim().toLowerCase()
    const picked = new Set(config.championIds)
    const pool = allChampions.filter((c) => !picked.has(c.id))
    if (!q) return pool.slice(0, 12)
    return pool
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          c.key.toLowerCase().includes(q)
      )
      .slice(0, 12)
  }, [allChampions, query, config.championIds])

  const commit = async (next: ChampSnipeConfig): Promise<void> => {
    setConfig(next)
    const saved = await window.hexlens.live.updateSnipeConfig(next)
    setConfig(saved)
  }

  const addChampion = (cid: number): void => {
    if (config.championIds.includes(cid) || config.championIds.length >= 6) return
    const nextIds = [...config.championIds, cid]
    setQuery('')
    setDropdownOpen(false)
    void commit({ ...config, championIds: nextIds })
  }

  const removeChampion = (cid: number): void => {
    const nextIds = config.championIds.filter((id) => id !== cid)
    void commit({
      ...config,
      championIds: nextIds,
      enabled: nextIds.length === 0 ? false : config.enabled
    })
  }

  const moveChampion = (idx: number, delta: -1 | 1): void => {
    const target = idx + delta
    if (target < 0 || target >= config.championIds.length) return
    const nextIds = [...config.championIds]
    const tmp = nextIds[idx]
    nextIds[idx] = nextIds[target]
    nextIds[target] = tmp
    void commit({ ...config, championIds: nextIds })
  }

  const toggleEnabled = (): void => {
    if (!config.enabled && config.championIds.length === 0) return
    void commit({ ...config, enabled: !config.enabled })
  }

  const isArmed = config.enabled && config.championIds.length > 0

  return (
    <section
      className={`card-surface rounded-2xl p-4 space-y-3 transition-colors ${
        isArmed ? 'border-emerald-300/90 bg-emerald-50/20' : ''
      }`}
    >
      {/* Header + Master Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              isArmed ? 'bg-emerald-600 text-white shadow-sm' : 'bg-amber-50 text-amber-600'
            }`}
          >
            <Zap className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900">房间强抢英雄</h2>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full font-medium inline-flex items-center gap-1 ${
                  isArmed
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {isArmed && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
                <span>{isArmed ? '已布防 · 选人/板凳实时监听' : '未开启'}</span>
              </span>
              {lastResult && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>
                    已{lastResult.mode === 'bench' ? '板凳秒抢' : lastResult.mode === 'lock' ? '秒锁' : '秒选'}
                    「{lastResult.championName}」
                  </span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              提前设置优先级英雄队列（最多 6 个）：自选/排位到轮次毫秒级秒选秒锁，大乱斗/海克斯板凳席一出现即秒抢。
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleEnabled}
          disabled={!config.enabled && config.championIds.length === 0}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
            isArmed
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
              : 'bg-slate-900 hover:bg-slate-800 text-white'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          <span>{isArmed ? '关闭强抢' : '开启强抢'}</span>
        </button>
      </div>

      {/* Priority Queue + Search Picker */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
        {config.championIds.map((cid, idx) => {
          const meta = metadata.champions[cid]
          return (
            <div
              key={cid}
              className="inline-flex items-center gap-1.5 pl-1.5 pr-1.5 py-1 rounded-xl bg-white border border-slate-200 shadow-2xs"
            >
              <span
                className={`text-[10px] font-black px-1.5 py-0.5 rounded-md tabular-nums ${
                  idx === 0 ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                #{idx + 1}
              </span>
              {meta?.iconUrl && (
                <img
                  src={meta.iconUrl}
                  alt={meta.name}
                  className="w-6 h-6 rounded-md object-cover border border-slate-200"
                />
              )}
              <span className="text-xs font-semibold text-slate-800 max-w-[84px] truncate">
                {meta?.name ?? `#${cid}`}
              </span>
              <div className="inline-flex items-center gap-0.5 ml-0.5">
                {idx > 0 && (
                  <button
                    type="button"
                    title="提高优先级"
                    onClick={() => moveChampion(idx, -1)}
                    className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                )}
                {idx < config.championIds.length - 1 && (
                  <button
                    type="button"
                    title="降低优先级"
                    onClick={() => moveChampion(idx, 1)}
                    className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  title="移除"
                  onClick={() => removeChampion(cid)}
                  className="p-0.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )
        })}

        {/* Add Hero Search Box */}
        {config.championIds.length < 6 && (
          <div className="relative">
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 focus-within:border-blue-400 focus-within:bg-white transition-colors">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                value={query}
                onFocus={() => setDropdownOpen(true)}
                onBlur={() => setTimeout(() => setDropdownOpen(false), 160)}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setDropdownOpen(true)
                }}
                placeholder="添加强抢英雄（搜中文/称号/英文）"
                className="bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none w-52"
              />
            </div>

            {dropdownOpen && filteredChampions.length > 0 && (
              <div className="absolute left-0 top-full mt-1.5 w-64 max-h-60 overflow-y-auto rounded-xl bg-white border border-slate-200 shadow-lg z-30 py-1">
                {filteredChampions.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      addChampion(c.id)
                    }}
                    className="w-full px-3 py-1.5 hover:bg-blue-50 flex items-center gap-2.5 text-left transition-colors"
                  >
                    <img
                      src={c.iconUrl}
                      alt={c.name}
                      className="w-6 h-6 rounded-md object-cover border border-slate-200 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800 truncate">{c.name}</div>
                      <div className="text-[10px] text-slate-400 truncate">{c.title}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {config.championIds.length > 0 && (
          <button
            type="button"
            onClick={() => void commit({ ...config, enabled: false, championIds: [] })}
            className="text-[11px] text-slate-400 hover:text-rose-600 px-1.5 py-1 transition-colors"
          >
            清空队列
          </button>
        )}
      </div>

      {/* Mode Checkboxes */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={config.autoLock}
            onChange={(e) => void commit({ ...config, autoLock: e.target.checked })}
            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>匹配/排位自动秒锁（关闭则仅预选）</span>
        </label>

        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={config.benchSnipe}
            onChange={(e) => void commit({ ...config, benchSnipe: e.target.checked })}
            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>大乱斗/海克斯板凳席秒抢</span>
        </label>

        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={config.disableAfterSuccess}
            onChange={(e) => void commit({ ...config, disableAfterSuccess: e.target.checked })}
            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>抢到后自动关闭强抢</span>
        </label>
      </div>
    </section>
  )
}

const CompAdvisorPanel: React.FC<{
  advice: TeamCompAdvice
  onSwapBench: (championId: number) => Promise<void>
}> = ({ advice, onSwapBench }) => {
  const [swappingId, setSwappingId] = useState<number | null>(null)
  const hasBench = advice.benchRecommendations.length > 0
  const picks: ChampionPickRecommendation[] = hasBench
    ? advice.benchRecommendations
    : advice.poolRecommendations

  const handleSwap = async (cid: number): Promise<void> => {
    setSwappingId(cid)
    try {
      await onSwapBench(cid)
    } finally {
      setSwappingId(null)
    }
  }

  return (
    <section className="card-surface rounded-2xl p-4 space-y-3.5 border-blue-200/80">
      {/* Top Diagnosis Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl font-black text-base flex items-center justify-center shrink-0 shadow-sm ${
              COMP_GRADE_COLORS[advice.overallGrade]
            }`}
          >
            {advice.overallGrade}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900">实时阵容诊断与补位推荐</h2>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                v{advice.patch}
              </span>
              {advice.tags.map((t, idx) => (
                <span
                  key={idx}
                  className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                    t.tone === 'good'
                      ? 'bg-emerald-50 text-emerald-700'
                      : t.tone === 'warn'
                        ? 'bg-rose-50 text-rose-700'
                        : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {t.label}
                </span>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{advice.summary}</p>
          </div>
        </div>

        {/* Role Composition Counts */}
        <div className="flex items-center gap-2 text-[11px] tabular-nums shrink-0">
          <span className="px-2 py-1 rounded-lg bg-orange-50 text-orange-700 font-medium">
            物理 {advice.adCount}
          </span>
          <span className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-medium">
            法术 {advice.apCount}
          </span>
          <span className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-medium">
            前排 {advice.frontlineCount}
          </span>
          <span className="px-2 py-1 rounded-lg bg-sky-50 text-sky-700 font-medium">
            辅助 {advice.supportCount}
          </span>
        </div>
      </div>

      {/* Recommendations */}
      {picks.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              {hasBench
                ? '备选池（板凳席）最优换人推荐'
                : '最适配当前阵容的英雄推荐（版本强度 + 补位 + 个人胜率）'}
            </span>
            {hasBench && (
              <span className="text-[11px] text-slate-400">点击「换上」可直接与板凳席交换</span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {picks.map((pick, idx) => (
              <div
                key={pick.championId}
                className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition-colors ${
                  idx === 0
                    ? 'bg-blue-50/50 border-blue-200'
                    : 'bg-slate-50/70 border-slate-200/80'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative w-9 h-9 rounded-lg overflow-hidden border border-slate-200 bg-white shrink-0">
                    {pick.championIconUrl && (
                      <img
                        src={pick.championIconUrl}
                        alt={pick.championName}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <span
                      className={`absolute bottom-0 right-0 px-1 text-[9px] font-black leading-tight rounded-tl ${
                        PICK_TIER_COLORS[pick.grade]
                      }`}
                    >
                      {pick.grade}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate flex items-center gap-1">
                      <span className="truncate">{pick.championName}</span>
                      {idx === 0 && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-700 font-semibold shrink-0">
                          首选
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 flex-wrap mt-0.5">
                      {pick.reasons.map((r, rIdx) => (
                        <span
                          key={rIdx}
                          className="text-[10px] px-1.5 py-0.2 rounded bg-white border border-slate-200 text-slate-600"
                        >
                          {r}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {hasBench && (
                  <button
                    type="button"
                    disabled={swappingId !== null}
                    onClick={() => void handleSwap(pick.championId)}
                    className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors disabled:opacity-50"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>{swappingId === pick.championId ? '切换中' : '换上'}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

const PlayerCard: React.FC<{
  player: LivePlayerAnalysis
  metadata: StaticMetadataBundle
  side: 'ally' | 'enemy'
  onInspectPlayer: (riotId: string) => void
}> = ({ player, metadata, side, onInspectPlayer }) => {
  const champId = player.selectedChampionId || player.championPickIntent
  const pickedChamp = champId ? metadata.champions[champId] : undefined
  const posLabel =
    POSITION_ZH_MAP[player.assignedPosition.toLowerCase()] ?? (player.assignedPosition || '自由位')
  const riotId = player.tagLine ? `${player.gameName}#${player.tagLine}` : player.gameName
  const premadeClass = player.premade
    ? PREMADE_BADGE_COLORS[(player.premade.groupId - 1) % PREMADE_BADGE_COLORS.length]
    : ''

  return (
    <div
      className={`card-surface rounded-2xl p-3.5 flex flex-col justify-between gap-3 ${
        player.isSelf
          ? 'ring-1 ring-blue-500/50'
          : side === 'enemy'
            ? 'border-t-2 border-t-rose-400'
            : 'border-t-2 border-t-blue-400'
      }`}
    >
      <div className="space-y-2.5">
        {/* Avatar + Name */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
            {pickedChamp?.iconUrl ? (
              <img
                src={pickedChamp.iconUrl}
                alt={pickedChamp.name}
                className="w-full h-full object-cover"
              />
            ) : (
              <img
                src={`${metadata.profileIconBaseUrl}/${player.profileIconId}.png`}
                alt={player.gameName}
                className="w-full h-full object-cover"
              />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 truncate flex items-center gap-1">
              <span className="truncate">{player.gameName}</span>
              {player.isSelf && (
                <span className="text-[10px] px-1 rounded bg-blue-50 text-blue-600 shrink-0">我</span>
              )}
            </div>
            <div className="text-[10px] text-slate-400 truncate mt-0.5">
              {pickedChamp ? pickedChamp.name : '未锁定'} · {posLabel}
            </div>
          </div>
        </div>

        {/* Premade + Smart Tags */}
        <div className="flex flex-wrap gap-1">
          {player.premade && (
            <span
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border inline-flex items-center gap-1 ${premadeClass}`}
            >
              <Users className="w-2.5 h-2.5" />
              {player.premade.label}
            </span>
          )}
          {player.tags.map((tag, i) => (
            <span
              key={i}
              className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md ${
                tag.tone === 'positive'
                  ? 'bg-emerald-50 text-emerald-700'
                  : tag.tone === 'warning'
                    ? 'bg-rose-50 text-rose-700'
                    : tag.tone === 'gold'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-slate-100 text-slate-500'
              }`}
            >
              {tag.label}
            </span>
          ))}
        </div>

        {/* Winrate & KDA & MMR */}
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5 tabular-nums">
          {player.mmr && (
            <div className="flex items-center justify-between pb-1.5 mb-1 border-b border-slate-200/70">
              <span className="text-[10px] text-slate-500 inline-flex items-center gap-1">
                <Gauge className="w-3 h-3 text-blue-500" />
                预估隐分
              </span>
              <span className="text-xs font-bold text-slate-900">
                {player.mmr.mmr}{' '}
                <span
                  style={{ color: player.mmr.tierColor }}
                  className="text-[10px] font-semibold"
                >
                  {player.mmr.equivalentTier}
                </span>
              </span>
            </div>
          )}
          <div className="flex items-baseline justify-between">
            <span className="text-[11px] text-slate-500">近 {player.recentGames} 场胜率</span>
            <span className={`text-base font-bold ${winRateColorClass(player.winRate)}`}>
              {player.winRate}%
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
            <div
              className={`h-full rounded-full ${
                player.winRate >= 55
                  ? 'bg-emerald-500'
                  : player.winRate >= 45
                    ? 'bg-blue-500'
                    : 'bg-rose-400'
              }`}
              style={{ width: `${player.winRate}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>
              {player.avgKills}/{player.avgDeaths}/{player.avgAssists}
            </span>
            <span className="font-semibold text-slate-800">KDA {player.avgKda}</span>
          </div>
        </div>

        {/* Form */}
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-slate-400">近期</span>
          <div className="flex items-center gap-1">
            {player.recentForm.length === 0 ? (
              <span className="text-slate-300">—</span>
            ) : (
              player.recentForm.map((win, idx) => (
                <span
                  key={idx}
                  className={`w-4 h-4 rounded text-[9px] font-bold flex items-center justify-center ${
                    win ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {win ? '胜' : '负'}
                </span>
              ))
            )}
          </div>
        </div>

        {/* Top Champions */}
        <div className="space-y-1">
          {player.topChampions.map((tc) => {
            const c = metadata.champions[tc.championId]
            return (
              <div key={tc.championId} className="flex items-center justify-between text-[11px] py-0.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="w-5 h-5 rounded overflow-hidden bg-slate-100 shrink-0">
                    {c?.iconUrl && (
                      <img src={c.iconUrl} alt={c.name} className="w-full h-full object-cover" />
                    )}
                  </div>
                  <span className="text-slate-700 truncate">{c?.name ?? `#${tc.championId}`}</span>
                </div>
                <span className="tabular-nums text-slate-400 shrink-0">
                  <span className={winRateColorClass(tc.winRate)}>{tc.winRate}%</span> · {tc.games}场
                </span>
              </div>
            )
          })}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onInspectPlayer(riotId)}
        className="w-full py-1.5 rounded-lg bg-slate-100 hover:bg-blue-50 text-xs font-medium text-slate-600 hover:text-blue-700 flex items-center justify-center gap-1 transition-colors"
      >
        <span>查看战绩</span>
        <ExternalLink className="w-3 h-3" />
      </button>
    </div>
  )
}

export const ChampSelectPage: React.FC<ChampSelectPageProps> = ({
  status,
  snapshot,
  metadata,
  loading,
  onRefresh,
  onInspectPlayer
}) => {
  const phaseLabel =
    GAMEFLOW_ZH_MAP[snapshot?.gameflowPhase ?? status.gameflowPhase] ?? status.gameflowPhase
  const isActive = snapshot && snapshot.mode !== 'idle'
  const isInProgress = snapshot?.mode === 'in-progress'

  return (
    <div className="space-y-5">
      <section className="card-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Swords className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-slate-900">
                {isInProgress ? '对局中 10 人透视' : '选人助手'}
              </h1>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                  isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                }`}
              >
                {isActive ? `${snapshot.queueName} · ${phaseLabel}` : phaseLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              选人阶段分析己方 5 人与开黑车队；进入加载/对局后自动切换为敌我 10 人全视角分析。
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 flex items-center gap-1.5 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-600' : ''}`} />
          <span>刷新</span>
        </button>
      </section>

      {/* Always-available Champ Select Snipe / Auto-Lock / Bench-Grab Panel */}
      {!isInProgress && <ChampSnipePanel metadata={metadata} />}

      {loading && !isActive && <LiveCardsSkeleton />}

      {!loading && !isActive && (
        <section className="card-surface rounded-2xl py-16 px-6 text-center space-y-2">
          <h2 className="text-sm font-semibold text-slate-800">当前状态：{phaseLabel}</h2>
          <p className="text-xs text-slate-400">
            进入选人界面会自动展示己方队友与开黑标记；进入加载界面后将自动展示敌我 10 人战绩。
          </p>
        </section>
      )}

      {isActive && (
        <div className="space-y-5">
          {/* Team Composition & Bench Swap Advisor (Champ Select) */}
          {snapshot.mode === 'champ-select' && snapshot.compAdvice && (
            <CompAdvisorPanel
              advice={snapshot.compAdvice}
              onSwapBench={async (cid) => {
                await window.hexlens.live.swapBenchChampion(cid)
                onRefresh()
              }}
            />
          )}

          {/* Ally Team */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-700">
                <Shield className="w-3.5 h-3.5" />
                <span>己方阵营（{snapshot.allyTeam.length} 人）</span>
              </div>
              {(() => {
                const rated = snapshot.allyTeam.filter((p) => p.mmr)
                if (rated.length === 0) return null
                const avg = Math.round(
                  rated.reduce((s, p) => s + (p.mmr?.mmr ?? 0), 0) / rated.length
                )
                return (
                  <span className="text-xs font-semibold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full tabular-nums">
                    己方均分 {avg}
                  </span>
                )
              })()}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5">
              {snapshot.allyTeam.map((player) => (
                <PlayerCard
                  key={`${player.cellId}-${player.puuid}`}
                  player={player}
                  metadata={metadata}
                  side="ally"
                  onInspectPlayer={onInspectPlayer}
                />
              ))}
            </div>
          </div>

          {/* Enemy Team (InProgress) */}
          {snapshot.enemyTeam.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-600">
                  <Shield className="w-3.5 h-3.5" />
                  <span>敌方阵营（{snapshot.enemyTeam.length} 人）</span>
                </div>
                {(() => {
                  const rated = snapshot.enemyTeam.filter((p) => p.mmr)
                  if (rated.length === 0) return null
                  const avg = Math.round(
                    rated.reduce((s, p) => s + (p.mmr?.mmr ?? 0), 0) / rated.length
                  )
                  return (
                    <span className="text-xs font-semibold text-rose-700 bg-rose-50 px-2.5 py-0.5 rounded-full tabular-nums">
                      敌方均分 {avg}
                    </span>
                  )
                })()}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5">
                {snapshot.enemyTeam.map((player) => (
                  <PlayerCard
                    key={`${player.cellId}-${player.puuid}`}
                    player={player}
                    metadata={metadata}
                    side="enemy"
                    onInspectPlayer={onInspectPlayer}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
