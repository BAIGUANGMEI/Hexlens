import React, { useEffect, useRef, useState } from 'react'
import { Search, Users } from 'lucide-react'
import type { RecentSearchItem } from '@shared/types'

interface SearchAutocompleteProps {
  value: string
  onChange: (val: string) => void
  onSubmit: (query: string) => void
  placeholder?: string
  size?: 'sm' | 'md'
  buttonLabel?: string
  loading?: boolean
}

export const SearchAutocomplete: React.FC<SearchAutocompleteProps> = ({
  value,
  onChange,
  onSubmit,
  placeholder = '搜索召唤师（游戏名#标签）',
  size = 'sm',
  buttonLabel = '查询',
  loading = false
}) => {
  const [open, setOpen] = useState(false)
  const [suggestions, setSuggestions] = useState<RecentSearchItem[]>([])
  const [activeIdx, setActiveIdx] = useState(-1)
  const wrapperRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const list = await window.hexlens.summoner.suggest(value)
        if (!cancelled) {
          setSuggestions(list)
          setActiveIdx(-1)
        }
      } catch {
        // ignore
      }
    }, 100)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [value, open])

  useEffect(() => {
    const handleOutside = (e: MouseEvent): void => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [])

  const sanitize = (raw: string): string => raw.trim().replace(/＃/g, '#').replace(/\s+#\s*/g, '#')

  const triggerSearch = (raw: string): void => {
    const cleaned = sanitize(raw)
    if (!cleaned) return
    onChange(cleaned)
    setOpen(false)
    onSubmit(cleaned)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (!open || suggestions.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((prev) => (prev + 1) % suggestions.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1))
    } else if (e.key === 'Enter' && activeIdx >= 0) {
      e.preventDefault()
      const item = suggestions[activeIdx]
      const label = item.tagLine ? `${item.gameName}#${item.tagLine}` : item.gameName
      triggerSearch(label)
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  const isSmall = size === 'sm'

  return (
    <div ref={wrapperRef} className="relative w-full">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          triggerSearch(value)
        }}
        className="relative flex items-center gap-2"
      >
        <div className="relative flex-1">
          <Search
            className={`${
              isSmall ? 'w-3.5 h-3.5 left-3' : 'w-4 h-4 left-3.5'
            } text-slate-400 absolute top-1/2 -translate-y-1/2 pointer-events-none`}
          />
          <input
            type="text"
            value={value}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              onChange(e.target.value)
              setOpen(true)
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className={
              isSmall
                ? 'w-full h-8 pl-8 pr-14 rounded-lg bg-slate-100 hover:bg-slate-100/80 focus:bg-white border border-transparent focus:border-blue-500 focus:outline-none text-xs text-slate-900 placeholder:text-slate-400 transition-colors'
                : 'w-full h-10 pl-10 pr-4 rounded-xl bg-slate-50 focus:bg-white border border-slate-200 focus:border-blue-500 focus:outline-none text-sm text-slate-900 placeholder:text-slate-400 transition-colors'
            }
          />
          {isSmall && (
            <button
              type="submit"
              disabled={loading}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2 py-0.5 rounded-md bg-white hover:bg-blue-50 text-[11px] font-medium text-slate-600 hover:text-blue-600 border border-slate-200 transition-colors"
            >
              {buttonLabel}
            </button>
          )}
        </div>
        {!isSmall && (
          <button
            type="submit"
            disabled={loading}
            className="px-5 h-10 rounded-xl bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white flex items-center gap-1.5 transition-colors disabled:opacity-50 shrink-0"
          >
            <Search className="w-4 h-4" />
            <span>{buttonLabel}</span>
          </button>
        )}
      </form>

      {open && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-xl bg-white border border-slate-200 shadow-lg py-1 overflow-hidden">
          {suggestions.map((item, idx) => {
            const label = item.tagLine ? `${item.gameName}#${item.tagLine}` : item.gameName
            return (
              <button
                key={item.puuid}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  triggerSearch(label)
                }}
                className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                  idx === activeIdx ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="truncate font-medium">
                  {item.gameName}
                  {item.tagLine && <span className="text-slate-400 font-normal">#{item.tagLine}</span>}
                </span>
                {item.coGames && item.coGames > 0 ? (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 inline-flex items-center gap-1 shrink-0">
                    <Users className="w-2.5 h-2.5" />
                    同队 {item.coGames} 场
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-400 shrink-0">历史查询</span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
