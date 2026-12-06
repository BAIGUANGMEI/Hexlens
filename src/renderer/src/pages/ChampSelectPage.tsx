import React from 'react'
import { Swords, RefreshCw, ExternalLink, Users, Shield, Gauge } from 'lucide-react'
import { GAMEFLOW_ZH_MAP, POSITION_ZH_MAP } from '@shared/queues'
import type {
  LcuConnectionState,
  LivePlayerAnalysis,
  LiveSessionSnapshot,
  StaticMetadataBundle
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
