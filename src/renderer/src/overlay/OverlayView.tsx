import React, { useEffect, useState } from 'react'
import type { AugmentTierGrade, OverlayHudPayload } from '@shared/types'

const TIER_STYLES: Record<
  AugmentTierGrade,
  { border: string; grade: string; bg: string }
> = {
  S: {
    bg: 'bg-slate-950/88',
    border: 'border-amber-400/90',
    grade: 'text-amber-300'
  },
  A: {
    bg: 'bg-slate-950/85',
    border: 'border-emerald-400/80',
    grade: 'text-emerald-300'
  },
  B: {
    bg: 'bg-slate-950/82',
    border: 'border-sky-400/70',
    grade: 'text-sky-300'
  },
  C: {
    bg: 'bg-slate-950/80',
    border: 'border-slate-400/60',
    grade: 'text-slate-300'
  },
  D: {
    bg: 'bg-slate-950/80',
    border: 'border-rose-400/70',
    grade: 'text-rose-300'
  }
}

export const OverlayView: React.FC = () => {
  const [hud, setHud] = useState<OverlayHudPayload | null>(null)

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    const root = document.getElementById('root')
    if (root) root.style.background = 'transparent'

    void window.hexlens.overlay.getLastHud().then((initial) => {
      if (initial) setHud(initial)
    })

    const off = window.hexlens.overlay.onHud((payload) => {
      setHud(payload)
    })

    return () => {
      off()
    }
  }, [])

  if (!hud || !hud.visible || hud.badges.length === 0) {
    return null
  }

  return (
    <div className="fixed inset-0 pointer-events-none select-none overflow-hidden">
      {hud.badges.map((badge) => {
        const isUnrated = badge.gradeLabel === '待定'
        const style = TIER_STYLES[badge.grade]
        const leftPct = Math.max(6, Math.min(94, badge.xCenterRatio * 100))

        return (
          <div
            key={`${badge.augmentId}-${Math.round(leftPct)}`}
            style={{
              left: `${leftPct}%`,
              bottom: '6px',
              transform: 'translateX(-50%)'
            }}
            className="fixed transition-all duration-120 ease-out"
          >
            <div
              className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border shadow-sm ${
                isUnrated
                  ? 'bg-slate-950/75 border-slate-500/50'
                  : badge.isBest
                    ? 'bg-slate-950/92 border-amber-400 shadow-[0_2px_12px_rgba(245,158,11,0.35)]'
                    : `${style.bg} ${style.border}`
              }`}
            >
              {isUnrated ? (
                <span className="text-[11px] font-semibold text-slate-300 tracking-wide">待定</span>
              ) : (
                <>
                  <span className={`text-sm font-black leading-none tracking-tight ${style.grade}`}>
                    {badge.grade}
                  </span>
                  {badge.isBest && (
                    <>
                      <span className="w-1 h-1 rounded-full bg-amber-400" />
                      <span className="text-[11px] font-bold text-amber-300 leading-none">
                        推荐
                      </span>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
