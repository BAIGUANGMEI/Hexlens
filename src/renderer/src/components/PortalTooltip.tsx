import React, { useRef, useState } from 'react'
import { createPortal } from 'react-dom'

interface PortalTooltipProps {
  children: React.ReactNode
  content: React.ReactNode
  width?: number
}

export const PortalTooltip: React.FC<PortalTooltipProps> = ({
  children,
  content,
  width = 240
}) => {
  const triggerRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; placement: 'top' | 'bottom' } | null>(
    null
  )

  const handleEnter = (): void => {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const margin = 12
    const center = rect.left + rect.width / 2
    const clampedLeft = Math.max(
      margin,
      Math.min(window.innerWidth - width - margin, center - width / 2)
    )
    const placeBelow = rect.top < 155
    setPos({
      left: clampedLeft,
      top: placeBelow ? rect.bottom + 8 : rect.top - 8,
      placement: placeBelow ? 'bottom' : 'top'
    })
  }

  const handleLeave = (): void => {
    setPos(null)
  }

  return (
    <div
      ref={triggerRef}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      className="inline-flex items-center"
    >
      {children}
      {pos &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              width: `${width}px`,
              transform: pos.placement === 'top' ? 'translateY(-100%)' : 'none',
              zIndex: 9999
            }}
            className="pointer-events-none p-2.5 rounded-xl bg-white border border-slate-200 shadow-xl text-left"
          >
            {content}
          </div>,
          document.body
        )}
    </div>
  )
}
