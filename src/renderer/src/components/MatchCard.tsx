import React, { useState } from 'react'
import { ChevronDown, ChevronUp, Loader2, Trophy } from 'lucide-react'
import type {
  MatchSummary,
  ParticipantRecord,
  StaticMetadataBundle,
  UiDensity
} from '@shared/types'
import { calcKda, formatDuration, formatNumber, formatRelativeTime } from '../utils/format'
import { AugmentBadge } from './AugmentBadge'
import { ItemStrip } from './ItemStrip'

interface MatchCardProps {
  match: MatchSummary
  metadata: StaticMetadataBundle
  focusPuuid?: string
  density?: UiDensity
  onInspectPlayer: (riotId: string) => void
}

const ChampionAvatar: React.FC<{
  championId: number
  level: number
  metadata: StaticMetadataBundle
  size?: 'sm' | 'lg'
}> = ({ championId, level, metadata, size = 'lg' }) => {
  const [err, setErr] = useState(false)
  const champ = metadata.champions[championId]
  const dim = size === 'lg' ? 'w-11 h-11' : 'w-8 h-8'

  return (
    <div
      className={`relative ${dim} rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shrink-0`}
    >
      {champ?.iconUrl && !err ? (
        <img
          src={champ.iconUrl}
          alt={champ.name}
          className="w-full h-full object-cover"
          onError={() => setErr(true)}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-[11px] font-semibold text-slate-600">
          {champ?.name?.slice(0, 2) ?? championId}
        </div>
      )}
      <span className="absolute bottom-0 right-0 px-1 text-[9px] font-mono font-semibold bg-slate-900/80 text-white rounded-tl">
        {level}
      </span>
    </div>
  )
}

const SpellIcon: React.FC<{ spellId: number; metadata: StaticMetadataBundle }> = ({
  spellId,
  metadata
}) => {
  const [err, setErr] = useState(false)
  const spell = metadata.spells[spellId]
  return (
    <div
      title={spell?.name ?? `技能 ${spellId}`}
      className="w-5 h-5 rounded overflow-hidden border border-slate-200 bg-slate-100"
    >
      {spell?.iconUrl && !err ? (
        <img
          src={spell.iconUrl}
          alt={spell.name}
          className="w-full h-full object-cover"
          onError={() => setErr(true)}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-[8px] text-slate-400">
          S
        </div>
      )}
    </div>
  )
}

const PerformanceBadge: React.FC<{ badge?: 'MVP' | 'SVP' | null }> = ({ badge }) => {
  if (!badge) return null
  return (
    <span
      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
        badge === 'MVP'
          ? 'bg-amber-100 text-amber-700 border border-amber-200'
          : 'bg-violet-100 text-violet-700 border border-violet-200'
      }`}
    >
      {badge}
    </span>
  )
}

export const MatchCard: React.FC<MatchCardProps> = ({
  match,
  metadata,
  focusPuuid,
  density = 'comfortable',
  onInspectPlayer
}) => {
  const [expanded, setExpanded] = useState(false)
  const [detailTab, setDetailTab] = useState<'overview' | 'compare'>('overview')
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detailMatch, setDetailMatch] = useState<MatchSummary>(match)

  const p = detailMatch.focusParticipant
  const champ = metadata.champions[p.championId]
  const isArena = detailMatch.queueCategory === 'arena'
  const isHex = detailMatch.queueCategory === 'hex-aram'
  const isFirst = isArena && p.placement === 1
  const compact = density === 'compact'

  const accentBorder = isFirst
    ? 'border-l-amber-500'
    : p.win
      ? 'border-l-emerald-500'
      : 'border-l-rose-400'

  const resultLabel = isArena && p.placement ? `第 ${p.placement} 名` : p.win ? '胜利' : '失败'
  const resultColor = isFirst
    ? 'text-amber-600'
    : p.win
      ? 'text-emerald-600'
      : 'text-rose-600'

  const handleToggle = async (): Promise<void> => {
    const next = !expanded
    setExpanded(next)
    if (next && !detailMatch.isDetailLoaded) {
      setLoadingDetail(true)
      try {
        const full = await window.hexlens.match.getDetail(detailMatch.gameId, focusPuuid)
        setDetailMatch(full)
      } catch {
        // keep summary
      } finally {
        setLoadingDetail(false)
      }
    }
  }

  const maxDamage = Math.max(
    1,
    ...detailMatch.participants.map((item) => item.totalDamageDealtToChampions)
  )
  const maxTaken = Math.max(1, ...detailMatch.participants.map((item) => item.totalDamageTaken))
  const maxHeal = Math.max(1, ...detailMatch.participants.map((item) => item.totalHeal))

  const team100 = detailMatch.participants.filter((item) => item.teamId === 100)
  const team200 = detailMatch.participants.filter((item) => item.teamId !== 100)

  const renderOverviewRow = (row: ParticipantRecord): React.ReactNode => {
    const isMe = row.puuid && row.puuid === (focusPuuid ?? p.puuid)
    const rowChamp = metadata.champions[row.championId]
    const dmgPct = Math.max(4, Math.round((row.totalDamageDealtToChampions / maxDamage) * 100))
    const displayRiotId = row.tagLine ? `${row.gameName}#${row.tagLine}` : row.gameName

    return (
      <div
        key={`${row.puuid}-${row.championId}-${row.gameName}`}
        className={`grid grid-cols-[minmax(160px,1.4fr)_96px_115px_minmax(130px,1.1fr)_auto] items-center gap-3 px-3 py-2 rounded-lg text-xs ${
          isMe
            ? 'bg-blue-50/90 border border-blue-200'
            : 'bg-white hover:bg-slate-50 border border-slate-100'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <ChampionAvatar
            championId={row.championId}
            level={row.champLevel}
            metadata={metadata}
            size="sm"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onInspectPlayer(displayRiotId)}
                className={`font-medium truncate block text-left hover:text-blue-600 transition-colors ${
                  isMe ? 'text-blue-700' : 'text-slate-800'
                }`}
                title={`查询 ${displayRiotId}`}
              >
                {row.gameName}
                {row.tagLine && <span className="text-slate-400 font-normal">#{row.tagLine}</span>}
              </button>
              <PerformanceBadge badge={row.badge} />
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              {rowChamp?.name ?? `英雄 #${row.championId}`}
              {row.placement ? ` · 第 ${row.placement} 名` : ''}
            </div>
          </div>
        </div>

        <div className="tabular-nums">
          <div className="font-semibold text-slate-800">
            {row.kills} / <span className="text-rose-500">{row.deaths}</span> / {row.assists}
          </div>
          <div className="text-[10px] text-slate-400">
            KDA {calcKda(row.kills, row.deaths, row.assists)}
            {row.killParticipation !== undefined ? ` · 参团 ${row.killParticipation}%` : ''}
          </div>
        </div>

        <div className="tabular-nums">
          <div className="flex items-center justify-between text-[10px] text-slate-600 mb-1">
            <span>{formatNumber(row.totalDamageDealtToChampions)}</span>
            <span className="text-slate-400">
              {row.damageShare !== undefined ? `占比 ${row.damageShare}%` : `${row.cs} 补刀`}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
            <div
              className={`h-full rounded-full ${row.win ? 'bg-emerald-500' : 'bg-rose-400'}`}
              style={{ width: `${dmgPct}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {row.augments.length > 0 ? (
            row.augments.map((augId, i) => (
              <AugmentBadge
                key={`${augId}-${i}`}
                augmentId={augId}
                meta={metadata.augments[augId]}
                size="sm"
              />
            ))
          ) : (
            <span className="text-[10px] text-slate-300">—</span>
          )}
        </div>

        <ItemStrip items={row.items} itemsMap={metadata.items} size="sm" />
      </div>
    )
  }

  const renderCompareRow = (row: ParticipantRecord): React.ReactNode => {
    const isMe = row.puuid && row.puuid === (focusPuuid ?? p.puuid)
    const rowChamp = metadata.champions[row.championId]
    const dmgPct = Math.max(3, Math.round((row.totalDamageDealtToChampions / maxDamage) * 100))
    const takenPct = Math.max(3, Math.round((row.totalDamageTaken / maxTaken) * 100))
    const healPct = Math.max(3, Math.round((row.totalHeal / maxHeal) * 100))

    return (
      <div
        key={`cmp-${row.puuid}-${row.championId}-${row.gameName}`}
        className={`grid grid-cols-[minmax(150px,1.2fr)_1fr_1fr_1fr] items-center gap-4 px-3 py-2 rounded-lg text-xs tabular-nums ${
          isMe ? 'bg-blue-50/90 border border-blue-200' : 'bg-white border border-slate-100'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ChampionAvatar
            championId={row.championId}
            level={row.champLevel}
            metadata={metadata}
            size="sm"
          />
          <div className="min-w-0">
            <div className="font-medium text-slate-800 truncate flex items-center gap-1.5">
              <span className="truncate">{row.gameName}</span>
              <PerformanceBadge badge={row.badge} />
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              {rowChamp?.name ?? `#${row.championId}`} · {formatNumber(row.goldEarned)} G
            </div>
          </div>
        </div>

        {/* Damage Dealt */}
        <div>
          <div className="flex justify-between text-[10px] mb-1">
            <span className="text-slate-700 font-medium">
              {formatNumber(row.totalDamageDealtToChampions)}
            </span>
            <span className="text-slate-400">{row.damageShare ?? 0}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full rounded-full bg-rose-500" style={{ width: `${dmgPct}%` }} />
          </div>
        </div>

        {/* Damage Taken */}
        <div>
          <div className="flex justify-between text-[10px] mb-1">
            <span className="text-slate-700 font-medium">{formatNumber(row.totalDamageTaken)}</span>
            <span className="text-slate-400">{row.damageTakenShare ?? 0}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full rounded-full bg-blue-500" style={{ width: `${takenPct}%` }} />
          </div>
        </div>

        {/* Healing */}
        <div>
          <div className="flex justify-between text-[10px] mb-1">
            <span className="text-slate-700 font-medium">{formatNumber(row.totalHeal)}</span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${healPct}%` }} />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={`card-surface rounded-xl border-l-[3px] ${accentBorder} overflow-hidden`}>
      <div
        role="button"
        tabIndex={0}
        onClick={() => void handleToggle()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            void handleToggle()
          }
        }}
        className={`px-4 ${
          compact ? 'py-2' : 'py-3'
        } flex flex-wrap lg:flex-nowrap items-center justify-between gap-4 hover:bg-slate-50/70 cursor-pointer transition-colors`}
      >
        {/* Mode + Result */}
        <div className="w-28 shrink-0">
          <div className="flex items-center gap-1 flex-wrap">
            <span
              className={`inline-block text-[11px] font-medium px-1.5 py-0.5 rounded ${
                isHex
                  ? 'bg-blue-50 text-blue-700'
                  : isArena
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-slate-100 text-slate-600'
              }`}
            >
              {detailMatch.queueName}
            </span>
          </div>
          <div className={`text-sm font-bold mt-1 flex items-center gap-1.5 ${resultColor}`}>
            {isFirst && <Trophy className="w-3.5 h-3.5 text-amber-500" />}
            <span>{resultLabel}</span>
            <PerformanceBadge badge={p.badge} />
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            {formatRelativeTime(detailMatch.gameCreation)} · {formatDuration(detailMatch.gameDuration)}
          </div>
          {detailMatch.avgMmr && (
            <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
              均分 <span className="font-semibold text-slate-700">{detailMatch.avgMmr}</span>
              {detailMatch.avgMmrTier ? ` · ${detailMatch.avgMmrTier}` : ''}
            </div>
          )}
        </div>

        {/* Champion + Spells */}
        <div className="flex items-center gap-2 min-w-[144px]">
          <ChampionAvatar championId={p.championId} level={p.champLevel} metadata={metadata} />
          <div className="flex flex-col gap-1">
            <SpellIcon spellId={p.spell1Id} metadata={metadata} />
            <SpellIcon spellId={p.spell2Id} metadata={metadata} />
          </div>
          <div className="ml-1">
            <div className="text-sm font-semibold text-slate-900">
              {champ?.name ?? `英雄 #${p.championId}`}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              伤害 {formatNumber(p.totalDamageDealtToChampions)}
              {p.damageShare !== undefined ? ` (${p.damageShare}%)` : ''}
            </div>
          </div>
        </div>

        {/* KDA + KP% */}
        <div className="min-w-[120px] tabular-nums">
          <div className="text-sm font-bold text-slate-900">
            {p.kills} <span className="text-slate-300">/</span>{' '}
            <span className="text-rose-500">{p.deaths}</span>{' '}
            <span className="text-slate-300">/</span> {p.assists}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
            <span>
              KDA <span className="font-semibold text-slate-800">{calcKda(p.kills, p.deaths, p.assists)}</span>
            </span>
            {p.killParticipation !== undefined && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                参团 {p.killParticipation}%
              </span>
            )}
          </div>
        </div>

        {/* Items + Augments */}
        <div className="flex-1 flex flex-col items-start lg:items-end gap-1.5 min-w-[230px]">
          <ItemStrip items={p.items} itemsMap={metadata.items} size={compact ? 'sm' : 'md'} />
          {p.augments.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {p.augments.map((augId, idx) => (
                <AugmentBadge
                  key={`${augId}-${idx}`}
                  augmentId={augId}
                  meta={metadata.augments[augId]}
                  size="sm"
                  showName={!compact}
                />
              ))}
            </div>
          )}
        </div>

        <div className="text-slate-400 pl-1">
          {loadingDetail ? (
            <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
          ) : expanded ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </div>
      </div>

      {expanded && (
        <div className="border-t border-slate-200 bg-slate-50/80 px-4 py-3.5 space-y-3">
          {detailMatch.participants.length <= 1 ? (
            <div className="text-xs text-slate-400 py-3 text-center">该场对局暂无完整详情</div>
          ) : (
            <>
              {/* Dual-tab switcher */}
              <div className="flex items-center justify-between">
                <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setDetailTab('overview')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors ${
                      detailTab === 'overview'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    战绩总览
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab('compare')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors ${
                      detailTab === 'compare'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    数据对比
                  </button>
                </div>

                {detailTab === 'compare' ? (
                  <div className="flex items-center gap-4 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-rose-500" /> 输出伤害
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-blue-500" /> 承受伤害
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" /> 治疗护盾
                    </span>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-400">点击玩家名可直接查战绩</span>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-blue-600 px-1">
                  蓝色方 · {team100[0]?.win ? '胜利' : '失败'}
                </div>
                <div className="space-y-1">
                  {team100.map(detailTab === 'overview' ? renderOverviewRow : renderCompareRow)}
                </div>
              </div>

              {team200.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-rose-600 px-1">
                    红色方 · {team200[0]?.win ? '胜利' : '失败'}
                  </div>
                  <div className="space-y-1">
                    {team200.map(detailTab === 'overview' ? renderOverviewRow : renderCompareRow)}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
