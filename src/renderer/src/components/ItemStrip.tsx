import React, { useState } from 'react'
import type { ItemMeta } from '@shared/types'
import { PortalTooltip } from './PortalTooltip'

interface ItemStripProps {
  items: number[]
  itemsMap: Record<number, ItemMeta>
  size?: 'sm' | 'md'
}

const ItemSlot: React.FC<{
  itemId: number
  meta?: ItemMeta
  size: 'sm' | 'md'
  isTrinket?: boolean
}> = ({ itemId, meta, size, isTrinket }) => {
  const [failed, setFailed] = useState(false)
  const dim = size === 'sm' ? 'w-6 h-6' : 'w-7 h-7'

  if (!itemId || itemId <= 0) {
    return (
      <div
        className={`${dim} ${
          isTrinket ? 'rounded-full' : 'rounded-md'
        } bg-slate-100 border border-slate-200/80`}
      />
    )
  }

  const slotEl = (
    <div
      className={`${dim} ${
        isTrinket ? 'rounded-full' : 'rounded-md'
      } overflow-hidden bg-slate-100 border border-slate-200`}
    >
      {meta?.iconUrl && !failed ? (
        <img
          src={meta.iconUrl}
          alt={meta.name}
          className="w-full h-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-[9px] text-slate-400">
          {itemId}
        </div>
      )}
    </div>
  )

  if (!meta) return slotEl

  return (
    <PortalTooltip
      width={230}
      content={
        <>
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-xs font-semibold text-slate-900">{meta.name}</span>
            {meta.goldTotal > 0 && (
              <span className="text-[10px] font-mono text-amber-600">{meta.goldTotal} G</span>
            )}
          </div>
          <p className="text-[11px] leading-relaxed text-slate-600 line-clamp-4">
            {meta.plaintext || meta.description}
          </p>
        </>
      }
    >
      {slotEl}
    </PortalTooltip>
  )
}

export const ItemStrip: React.FC<ItemStripProps> = ({ items, itemsMap, size = 'md' }) => {
  const mainSlots = [0, 1, 2, 3, 4, 5].map((idx) => items[idx] ?? 0)
  const trinket = items[6] ?? 0

  return (
    <div className="flex items-center gap-1">
      {mainSlots.map((id, idx) => (
        <ItemSlot key={idx} itemId={id} meta={itemsMap[id]} size={size} />
      ))}
      <div className="ml-0.5">
        <ItemSlot itemId={trinket} meta={itemsMap[trinket]} size={size} isTrinket />
      </div>
    </div>
  )
}
