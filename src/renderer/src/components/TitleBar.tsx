import React, { useState } from 'react'
import { Minus, Square, X, Hexagon, Zap, ArrowUpCircle } from 'lucide-react'
import { GAMEFLOW_ZH_MAP } from '@shared/queues'
import type { AppSettings, LcuConnectionState, UpdateState } from '@shared/types'
import { SearchAutocomplete } from './SearchAutocomplete'

interface TitleBarProps {
  status: LcuConnectionState
  settings: AppSettings
  updateState: UpdateState | null
  onQuickSearch: (query: string) => void
  onToggleAutoAccept: (enabled: boolean) => void
  onOpenUpdateModal: () => void
  onOpenSettings: () => void
}

export const TitleBar: React.FC<TitleBarProps> = ({
  status,
  settings,
  updateState,
  onQuickSearch,
  onToggleAutoAccept,
  onOpenUpdateModal,
  onOpenSettings
}) => {
  const [query, setQuery] = useState('')
  const phaseLabel = GAMEFLOW_ZH_MAP[status.gameflowPhase] ?? status.gameflowPhase
  const showUpdatePill =
    updateState &&
    (updateState.phase === 'available' ||
      updateState.phase === 'downloading' ||
      updateState.phase === 'installing')

  return (
    <header className="titlebar-drag h-12 shrink-0 border-b border-slate-200 bg-white px-4 flex items-center justify-between gap-4 select-none">
      {/* Brand */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-sm">
          <Hexagon className="w-4 h-4" strokeWidth={2.3} />
        </div>
        <span className="font-bold tracking-tight text-sm text-slate-900">HexLens</span>
      </div>

      {/* Quick Search with SQLite Autocomplete */}
      <div className="titlebar-no-drag flex-1 max-w-md">
        <SearchAutocomplete
          value={query}
          onChange={setQuery}
          onSubmit={onQuickSearch}
          placeholder="搜索召唤师（游戏名#标签）"
          size="sm"
        />
      </div>

      {/* Right controls */}
      <div className="titlebar-no-drag flex items-center gap-2 shrink-0">
        {showUpdatePill && (
          <button
            type="button"
            onClick={onOpenUpdateModal}
            className="h-7 px-2.5 rounded-full text-xs font-medium flex items-center gap-1 bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-colors"
          >
            <ArrowUpCircle className="w-3.5 h-3.5" />
            <span>
              {updateState.phase === 'downloading'
                ? `更新 ${updateState.progress}%`
                : updateState.phase === 'installing'
                  ? '安装更新中'
                  : `新版本 v${updateState.latestVersion}`}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onToggleAutoAccept(!settings.autoAccept)}
          title="匹配成功时自动点击接受对局"
          className={`h-7 px-2.5 rounded-full text-xs font-medium flex items-center gap-1 border transition-colors ${
            settings.autoAccept
              ? 'bg-blue-50 border-blue-200 text-blue-700'
              : 'bg-slate-50 border-slate-200 text-slate-500 hover:text-slate-700'
          }`}
        >
          <Zap className={`w-3 h-3 ${settings.autoAccept ? 'text-blue-600' : 'text-slate-400'}`} />
          <span>自动接受</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className={`h-7 px-2.5 rounded-full text-xs font-medium flex items-center gap-1.5 border transition-colors ${
            status.connected
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : 'bg-slate-50 border-slate-200 text-slate-500 hover:text-slate-700'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              status.connected ? 'bg-emerald-500' : 'bg-slate-400'
            }`}
          />
          <span>{status.connected ? `已连接 · ${phaseLabel}` : '等待客户端'}</span>
        </button>

        <div className="w-px h-4 bg-slate-200 mx-0.5" />

        <div className="flex items-center">
          <button
            type="button"
            onClick={() => void window.hexlens.window.minimize()}
            className="w-8 h-7 rounded-md hover:bg-slate-100 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors"
            aria-label="最小化"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void window.hexlens.window.maximize()}
            className="w-8 h-7 rounded-md hover:bg-slate-100 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors"
            aria-label="最大化"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => void window.hexlens.window.close()}
            title={settings.minimizeToTray ? '最小化到系统托盘' : '关闭窗口'}
            className="w-8 h-7 rounded-md hover:bg-rose-500 text-slate-500 hover:text-white flex items-center justify-center transition-colors"
            aria-label="关闭"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  )
}
