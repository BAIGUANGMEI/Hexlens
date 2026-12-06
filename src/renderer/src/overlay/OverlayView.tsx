import React, { useEffect, useState } from 'react'
import { Crown } from 'lucide-react'
import type { AugmentTierGrade, OverlayHudPayload } from '@shared/types'

const TIER_VISUALS: Record<
  AugmentTierGrade,
  { pill: string; gradeBox: string; text: string; glow: string }
> = {
  S: {
    pill: 'bg-white/95 border-amber-400',
    gradeBox: 'bg-gradient-to-br from-amber-400 to-orange-500 text-white',
    text: 'text-amber-700',
    glow: 'shadow-[0_6px_22px_rgba(245,158,11,0.45)]'
  },
  A: {
    pill: 'bg-white/95 border-emerald-400',
    gradeBox: 'bg-emerald-600 text-white',
    text: 'text-emerald-700',
    glow: 'shadow-[0_6px_18px_rgba(5,150,105,0.3)]'
  },
  B: {
    pill: 'bg-white/95 border-blue-300',
    gradeBox: 'bg-blue-600 text-white',
    text: 'text-blue-700',
    glow: 'shadow-[0_4px_14px_rgba(37,99,235,0.22)]'
  },
  C: {
    pill: 'bg-white/92 border-slate-300',
    gradeBox: 'bg-slate-500 text-white',
    text: 'text-slate-600',
    glow: 'shadow-[0_4px_12px_rgba(15,23,42,0.18)]'
  },
  D: {
    pill: 'bg-white/92 border-rose-300',
    gradeBox: 'bg-rose-500 text-white',
    text: 'text-rose-700',
    glow: 'shadow-[0_4px_12px_rgba(225,29,72,0.22)]'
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
        const visual = TIER_VISUALS[badge.grade]
        const leftPct = Math.max(6, Math.min(94, badge.xCenterRatio * 100))
        // Anchor directly above the card title text so it sits cleanly inside the top of the card
        const topPct = Math.max(5, Math.min(88, badge.yRatio * 100))

        return (
          <div
            key={`${badge.augmentId}-${Math.round(leftPct)}`}
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              transform: 'translate(-50%, -140%)'
            }}
            className="fixed transition-all duration-150 ease-out"
          >
            <div className="flex flex-col items-center gap-1">
              {badge.isBest && (
                <div className="px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 text-white text-[11px] font-bold tracking-wide shadow-md inline-flex items-center gap-1">
                  <Crown className="w-3 h-3" />
                  <span>推荐</span>
                </div>
              )}

              <div
                className={`inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-xl border-2 backdrop-blur-md ${visual.pill} ${visual.glow}`}
              >
                <span
                  className={`w-7 h-7 rounded-lg text-sm font-black flex items-center justify-center leading-none ${visual.gradeBox}`}
                >
                  {badge.grade}
                </span>
                <div className="leading-tight">
                  <div className={`text-xs font-extrabold ${visual.text}`}>{badge.gradeLabel}</div>
                  {badge.personalGames ? (
                    <div className="text-[10px] font-semibold text-blue-600 tabular-nums">
                      个人 {badge.personalWinRate}%
                    </div>
                  ) : badge.avgPlacement ? (
                    <div className="text-[10px] font-medium text-slate-500 tabular-nums">
                      均#{badge.avgPlacement}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
