import React, { useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { AugmentMeta, AugmentRarity } from '@shared/types'
import { PortalTooltip } from './PortalTooltip'

interface AugmentBadgeProps {
  augmentId: number
  meta?: AugmentMeta
  size?: 'sm' | 'md'
  showName?: boolean
}

const RARITY_STYLES: Record<
  AugmentRarity,
  { border: string; bg: string; label: string; badgeText: string; iconBg: string }
> = {
  prismatic: {
    border: 'border-violet-300',
    bg: 'bg-violet-50',
    label: '棱彩',
    badgeText: 'text-violet-700',
    iconBg: 'bg-violet-600'
  },
  gold: {
    border: 'border-amber-300',
    bg: 'bg-amber-50',
    label: '黄金',
    badgeText: 'text-amber-700',
    iconBg: 'bg-amber-500'
  },
  silver: {
    border: 'border-slate-300',
    bg: 'bg-slate-100',
    label: '白银',
    badgeText: 'text-slate-700',
    iconBg: 'bg-slate-500'
  },
  unknown: {
    border: 'border-slate-200',
    bg: 'bg-slate-50',
    label: '海克斯',
    badgeText: 'text-slate-600',
    iconBg: 'bg-slate-400'
  }
}

export const AugmentBadge: React.FC<AugmentBadgeProps> = ({
  augmentId,
  meta,
  size = 'md',
  showName = false
}) => {
  const [imgError, setImgError] = useState(false)
  const rarity = meta?.rarity ?? 'unknown'
  const style = RARITY_STYLES[rarity]
  const name = meta?.name ?? `符文 #${augmentId}`
  const desc = meta?.description ?? '暂无详细描述，可在设置页刷新中文元数据。'
  const iconSizeClass = size === 'sm' ? 'w-5 h-5' : 'w-6 h-6'

  return (
    <PortalTooltip
      width={248}
      content={
        <>
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-xs font-semibold text-slate-900">{name}</span>
            <span
              className={`text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 ${style.bg} ${style.badgeText}`}
            >
              {style.label}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-600 whitespace-pre-line">{desc}</p>
        </>
      }
    >
      <div
        className={`inline-flex items-center gap-1.5 rounded-md border ${style.border} ${style.bg} ${
          showName ? 'pr-2 pl-0.5 py-0.5' : 'p-0.5'
        } cursor-default`}
      >
        <div
          className={`${iconSizeClass} rounded overflow-hidden flex items-center justify-center ${style.iconBg} shrink-0`}
        >
          {meta?.iconUrl && !imgError ? (
            <img
              src={meta.iconUrl}
              alt={name}
              className="w-full h-full object-cover"
              onError={() => setImgError(true)}
            />
          ) : (
            <Sparkles className="w-3 h-3 text-white" />
          )}
        </div>
        {showName && (
          <span className={`text-[11px] font-medium whitespace-nowrap ${style.badgeText}`}>
            {name}
          </span>
        )}
      </div>
    </PortalTooltip>
  )
}
