import React from 'react'
import type { QueueFilter, TimeSlotStat, TrendPoint } from '@shared/types'

export const WinRateRing: React.FC<{
  winRate: number
  wins: number
  losses: number
  size?: number
}> = ({ winRate, wins, losses, size = 68 }) => {
  const stroke = 6
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0, Math.min(100, winRate))
  const dashOffset = circumference * (1 - clamped / 100)
  const strokeColor = clamped >= 55 ? '#059669' : clamped >= 48 ? '#2563EB' : '#E11D48'

  return (
    <div className="flex items-center gap-3">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#E5E7EB"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-xs font-bold text-slate-900 tabular-nums">{clamped}%</span>
        </div>
      </div>
      <div className="text-xs tabular-nums">
        <div className="font-semibold text-slate-800">近期胜率</div>
        <div className="text-slate-500 mt-0.5">
          <span className="text-emerald-600 font-medium">{wins}胜</span>{' '}
          <span className="text-rose-500 font-medium">{losses}负</span>
        </div>
      </div>
    </div>
  )
}

export const RecentFormStrip: React.FC<{ results: boolean[] }> = ({ results }) => {
  if (results.length === 0) return null
  return (
    <div className="flex items-center gap-1">
      {results.slice(0, 10).map((win, idx) => (
        <span
          key={idx}
          title={win ? '胜利' : '失败'}
          className={`w-5 h-5 rounded-md text-[10px] font-bold flex items-center justify-center ${
            win ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
          }`}
        >
          {win ? '胜' : '负'}
        </span>
      ))}
    </div>
  )
}

const MODE_COLORS: Record<Exclude<QueueFilter, 'all'>, string> = {
  'hex-aram': 'bg-blue-500',
  arena: 'bg-amber-500',
  aram: 'bg-sky-400',
  ranked: 'bg-emerald-500',
  other: 'bg-slate-400'
}

export const ModeDistributionBar: React.FC<{
  items: Array<{
    category: Exclude<QueueFilter, 'all'>
    label: string
    games: number
    winRate: number
  }>
}> = ({ items }) => {
  const total = items.reduce((sum, i) => sum + i.games, 0)
  if (total === 0) return null

  return (
    <div className="space-y-2">
      <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden flex gap-0.5">
        {items.map((item) => {
          const pct = (item.games / total) * 100
          if (pct <= 0) return null
          return (
            <div
              key={item.category}
              className={`${MODE_COLORS[item.category]} h-full transition-all`}
              style={{ width: `${pct}%` }}
              title={`${item.label}：${item.games} 场 (${Math.round(pct)}%)`}
            />
          )
        })}
      </div>
      <div className="flex items-center gap-3 flex-wrap text-[11px] text-slate-600 tabular-nums">
        {items.map((item) => (
          <span key={item.category} className="inline-flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${MODE_COLORS[item.category]}`} />
            <span>{item.label}</span>
            <span className="text-slate-400">
              {item.games}场 ({item.winRate}%)
            </span>
          </span>
        ))}
      </div>
    </div>
  )
}

export const WinRateTrendChart: React.FC<{ points: TrendPoint[] }> = ({ points }) => {
  if (points.length < 2) {
    return (
      <div className="h-36 flex items-center justify-center text-xs text-slate-400">
        对局达到 2 场以上后生成走势曲线
      </div>
    )
  }

  const width = 460
  const height = 140
  const padX = 24
  const padY = 16
  const innerW = width - padX * 2
  const innerH = height - padY * 2

  const coords = points.map((p, idx) => {
    const x = padX + (idx / Math.max(1, points.length - 1)) * innerW
    const y = padY + (1 - p.rollingWinRate / 100) * innerH
    return { ...p, x, y }
  })

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
  const midY = padY + innerH * 0.5

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-36 overflow-visible">
      <defs>
        <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2563EB" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0.01" />
        </linearGradient>
      </defs>

      {/* 50% reference line */}
      <line
        x1={padX}
        y1={midY}
        x2={width - padX}
        y2={midY}
        stroke="#CBD5E1"
        strokeDasharray="4 4"
        strokeWidth="1"
      />
      <text x={4} y={midY + 3} fontSize="9" fill="#94A3B8">
        50%
      </text>

      <path d={areaPath} fill="url(#trendGrad)" />
      <path d={linePath} fill="none" stroke="#2563EB" strokeWidth="2" strokeLinejoin="round" />

      {coords.map((c) => (
        <circle
          key={c.gameId}
          cx={c.x}
          cy={c.y}
          r={3}
          fill={c.win ? '#059669' : '#E11D48'}
          stroke="#FFFFFF"
          strokeWidth="1.2"
        >
          <title>
            第 {c.index} 场：{c.win ? '胜' : '负'}（近 5 场滚动胜率 {c.rollingWinRate}%）
          </title>
        </circle>
      ))}
    </svg>
  )
}

export const TimeSlotBarChart: React.FC<{ slots: TimeSlotStat[] }> = ({ slots }) => {
  const hasAny = slots.some((s) => s.games > 0)
  if (!hasAny) {
    return (
      <div className="h-36 flex items-center justify-center text-xs text-slate-400">
        暂无时段数据
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {slots.map((slot) => {
        const color =
          slot.games === 0
            ? 'bg-slate-200'
            : slot.winRate >= 55
              ? 'bg-emerald-500'
              : slot.winRate >= 48
                ? 'bg-blue-500'
                : 'bg-rose-400'
        return (
          <div key={slot.slotKey} className="space-y-1 tabular-nums">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-700 font-medium">
                {slot.label}{' '}
                <span className="text-[10px] text-slate-400 font-normal">{slot.range}</span>
              </span>
              <span className="text-slate-600">
                {slot.games > 0 ? (
                  <>
                    <span className="font-semibold text-slate-900">{slot.winRate}%</span>{' '}
                    <span className="text-[10px] text-slate-400">({slot.games}场)</span>
                  </>
                ) : (
                  <span className="text-slate-400 text-[11px]">0 场</span>
                )}
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full ${color} transition-all`}
                style={{ width: `${slot.games > 0 ? Math.max(6, slot.winRate) : 0}%` }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}
