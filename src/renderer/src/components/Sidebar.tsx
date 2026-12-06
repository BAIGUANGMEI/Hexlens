import React from 'react'
import { LayoutDashboard, Search, Swords, Sparkles, Gauge, BarChart3, Settings } from 'lucide-react'

export type NavTab =
  | 'overview'
  | 'search'
  | 'champ-select'
  | 'augments'
  | 'mmr'
  | 'analytics'
  | 'settings'

interface SidebarProps {
  activeTab: NavTab
  onSelect: (tab: NavTab) => void
  inChampSelect: boolean
}

const NAV_ITEMS: Array<{
  id: NavTab
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: 'overview', label: '我的总览', icon: LayoutDashboard },
  { id: 'search', label: '战绩搜索', icon: Search },
  { id: 'champ-select', label: '选人助手', icon: Swords },
  { id: 'augments', label: '海克斯强度', icon: Sparkles },
  { id: 'mmr', label: '隐分系统', icon: Gauge },
  { id: 'analytics', label: '本地统计', icon: BarChart3 },
  { id: 'settings', label: '设置', icon: Settings }
]

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, onSelect, inChampSelect }) => {
  return (
    <aside className="w-40 shrink-0 border-r border-slate-200 bg-white p-2.5 flex flex-col justify-between select-none">
      <nav className="space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const active = activeTab === item.id
          const highlightLive = item.id === 'champ-select' && inChampSelect

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={`w-full text-left px-3 py-2 rounded-lg flex items-center gap-2.5 text-xs font-medium transition-colors ${
                active
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
              <span className="truncate flex-1">{item.label}</span>
              {highlightLive && (
                <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              )}
            </button>
          )
        })}
      </nav>
    </aside>
  )
}
