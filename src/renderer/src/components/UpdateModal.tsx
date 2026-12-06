import React from 'react'
import { Download, ExternalLink, Loader2, Sparkles, X } from 'lucide-react'
import type { UpdateState } from '@shared/types'

interface UpdateModalProps {
  open: boolean
  state: UpdateState
  onClose: () => void
  onDownloadAndInstall: () => void
  onOpenReleasePage: () => void
}

function formatMB(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB'
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  state,
  onClose,
  onDownloadAndInstall,
  onOpenReleasePage
}) => {
  if (!open) return null

  const isBusy = state.phase === 'downloading' || state.phase === 'installing'

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="card-surface w-full max-w-md rounded-2xl p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">发现新版本 v{state.latestVersion}</h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                当前版本 v{state.currentVersion}
                {state.asset?.size ? ` · 大小 ${formatMB(state.asset.size)}` : ''}
              </p>
            </div>
          </div>
          {!isBusy && (
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {state.releaseNotes && (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 max-h-48 overflow-y-auto text-xs leading-relaxed text-slate-600 whitespace-pre-wrap">
            {state.releaseNotes}
          </div>
        )}

        {isBusy && (
          <div className="space-y-1.5 tabular-nums">
            <div className="flex items-center justify-between text-xs">
              <span className="text-blue-700 font-medium flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {state.phase === 'installing' ? '下载完成，正在启动更新...' : '正在下载新版本...'}
              </span>
              <span className="text-slate-600 font-semibold">{state.progress}%</span>
            </div>
            <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-150"
                style={{ width: `${state.progress}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400 text-right">
              {formatMB(state.downloadedBytes)} / {formatMB(state.totalBytes)}
            </div>
          </div>
        )}

        {state.error && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
            {state.error}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={onOpenReleasePage}
            className="px-3 py-2 rounded-lg text-xs text-slate-500 hover:text-slate-800 hover:bg-slate-100 inline-flex items-center gap-1 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            GitHub 发布页
          </button>

          <div className="flex items-center gap-2">
            {!isBusy && (
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 transition-colors"
              >
                稍后再说
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={onDownloadAndInstall}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{isBusy ? '更新中...' : '一键下载并更新'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
