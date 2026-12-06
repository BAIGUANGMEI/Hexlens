import React, { useState } from 'react'
import { RefreshCw, FolderOpen, Trash2, Power, Download, ExternalLink } from 'lucide-react'
import type {
  AppSettings,
  LcuConnectionState,
  LocalAnalyticsSnapshot,
  StaticMetadataBundle,
  UpdateState
} from '@shared/types'

interface SettingsPageProps {
  status: LcuConnectionState
  settings: AppSettings
  metadata: StaticMetadataBundle
  analytics: LocalAnalyticsSnapshot | null
  updateState: UpdateState | null
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
  onReconnect: () => void
  onRefreshMetadata: () => Promise<void>
  onCheckUpdate: () => Promise<void>
  onDownloadAndInstall: () => Promise<void>
  onClearDb: () => Promise<void>
}

const ToggleSwitch: React.FC<{ checked: boolean; onChange: (val: boolean) => void }> = ({
  checked,
  onChange
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`w-10 h-5 rounded-full transition-colors relative shrink-0 ${
      checked ? 'bg-blue-600' : 'bg-slate-200'
    }`}
  >
    <span
      className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
        checked ? 'translate-x-5' : 'translate-x-0'
      }`}
    />
  </button>
)

const SHORTCUT_OPTIONS = [
  { value: 'Alt+H', label: 'Alt + H' },
  { value: 'Alt+Q', label: 'Alt + Q' },
  { value: 'CommandOrControl+Shift+H', label: 'Ctrl + Shift + H' },
  { value: '', label: '禁用快捷键' }
]

const OVERLAY_SHORTCUT_OPTIONS = [
  { value: 'Alt+A', label: 'Alt + A' },
  { value: 'Alt+S', label: 'Alt + S' },
  { value: 'F9', label: 'F9' },
  { value: '', label: '禁用快捷键' }
]

export const SettingsPage: React.FC<SettingsPageProps> = ({
  status,
  settings,
  metadata,
  analytics,
  updateState,
  onUpdateSettings,
  onReconnect,
  onRefreshMetadata,
  onCheckUpdate,
  onDownloadAndInstall,
  onClearDb
}) => {
  const [refreshingMeta, setRefreshingMeta] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  const handleMetaRefresh = async (): Promise<void> => {
    setRefreshingMeta(true)
    try {
      await onRefreshMetadata()
    } finally {
      setRefreshingMeta(false)
    }
  }

  const isCheckingUpdate = updateState?.phase === 'checking'
  const isDownloadingUpdate =
    updateState?.phase === 'downloading' || updateState?.phase === 'installing'
  const hasUpdate = updateState?.phase === 'available'

  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-base font-bold text-slate-900">设置</h1>

      {/* Software Update Card */}
      <section className="card-surface rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">软件更新（GitHub Releases）</h2>
              {hasUpdate && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                  可更新至 v{updateState?.latestVersion}
                </span>
              )}
              {updateState?.phase === 'up-to-date' && (
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                  已是最新版本
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              当前版本：v{updateState?.currentVersion ?? '1.0.0'} · 仓库：BAIGUANGMEI/Hexlens
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void window.hexlens.updater.openReleasePage()}
              className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-600 inline-flex items-center gap-1 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              发布页
            </button>

            <button
              type="button"
              disabled={isCheckingUpdate || isDownloadingUpdate}
              onClick={() => void onCheckUpdate()}
              className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isCheckingUpdate ? 'animate-spin text-blue-600' : ''}`} />
              <span>{isCheckingUpdate ? '检查中...' : '检查更新'}</span>
            </button>

            {(hasUpdate || isDownloadingUpdate) && (
              <button
                type="button"
                disabled={isDownloadingUpdate}
                onClick={() => void onDownloadAndInstall()}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {updateState?.phase === 'installing'
                    ? '启动更新中...'
                    : isDownloadingUpdate
                      ? `下载中 ${updateState?.progress ?? 0}%`
                      : '一键更新'}
                </span>
              </button>
            )}
          </div>
        </div>

        {isDownloadingUpdate && updateState && (
          <div className="space-y-1">
            <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-150"
                style={{ width: `${updateState.progress}%` }}
              />
            </div>
          </div>
        )}

        {hasUpdate && updateState?.releaseNotes && (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs text-slate-600 whitespace-pre-wrap max-h-36 overflow-y-auto">
            {updateState.releaseNotes}
          </div>
        )}

        {updateState?.error && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
            {updateState.error}
          </div>
        )}
      </section>

      {/* Automation & Desktop Behavior */}
      <section className="card-surface rounded-2xl divide-y divide-slate-100">
        <div className="p-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900">自动接受对局</div>
            <div className="text-xs text-slate-500 mt-0.5">
              匹配到对局（ReadyCheck）时自动点击接受。
            </div>
          </div>
          <ToggleSwitch
            checked={settings.autoAccept}
            onChange={(val) => void onUpdateSettings({ autoAccept: val })}
          />
        </div>

        <div className="p-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900">进选人 / 对局自动切到助手页</div>
            <div className="text-xs text-slate-500 mt-0.5">
              检测到英雄选择或游戏加载时，自动切换到「选人助手」查看双方战绩。
            </div>
          </div>
          <ToggleSwitch
            checked={settings.autoSwitchChampSelect}
            onChange={(val) => void onUpdateSettings({ autoSwitchChampSelect: val })}
          />
        </div>

        <div className="p-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900">关闭时最小化到系统托盘</div>
            <div className="text-xs text-slate-500 mt-0.5">
              保持后台常驻监听对局并自动入库，点击右下角托盘图标随时呼出。
            </div>
          </div>
          <ToggleSwitch
            checked={settings.minimizeToTray}
            onChange={(val) => void onUpdateSettings({ minimizeToTray: val })}
          />
        </div>

        <div className="p-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900">全局呼出 / 隐藏快捷键</div>
            <div className="text-xs text-slate-500 mt-0.5">
              游戏中随时按快捷键快速切出查看队友或对手战绩。
            </div>
          </div>
          <select
            value={settings.globalShortcut}
            onChange={(e) => void onUpdateSettings({ globalShortcut: e.target.value })}
            className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-blue-500"
          >
            {SHORTCUT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="p-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900">对局中自动贴卡显示海克斯强度</div>
            <div className="text-xs text-slate-500 mt-0.5">
              进入海克斯大乱斗 / 斗魂竞技场后自动在 3 张或 4 张（城邦）海克斯卡片上方显示等级与「推荐」徽章，刷新时自动秒更新。
            </div>
          </div>
          <ToggleSwitch
            checked={settings.autoOverlay}
            onChange={(val) => void onUpdateSettings({ autoOverlay: val })}
          />
        </div>

        <div className="p-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900">强制重扫海克斯快捷键</div>
            <div className="text-xs text-slate-500 mt-0.5">
              按下可立即强制重新识别当前屏幕上的海克斯卡片（鼠标穿透，不挡点击）。
            </div>
          </div>
          <select
            value={settings.overlayShortcut}
            onChange={(e) => void onUpdateSettings({ overlayShortcut: e.target.value })}
            className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-blue-500"
          >
            {OVERLAY_SHORTCUT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="p-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900">界面布局密度</div>
            <div className="text-xs text-slate-500 mt-0.5">
              切换战绩列表的舒适或紧凑间距。
            </div>
          </div>
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => void onUpdateSettings({ density: 'comfortable' })}
              className={`px-3 py-1 rounded-md font-medium transition-colors ${
                settings.density === 'comfortable'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500'
              }`}
            >
              舒适
            </button>
            <button
              type="button"
              onClick={() => void onUpdateSettings({ density: 'compact' })}
              className={`px-3 py-1 rounded-md font-medium transition-colors ${
                settings.density === 'compact'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500'
              }`}
            >
              紧凑
            </button>
          </div>
        </div>
      </section>

      {/* LCU */}
      <section className="card-surface rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">客户端 LCU 连接</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              状态：{status.connected ? `已连接（端口 ${status.port}）` : '未连接'}
            </p>
          </div>
          <button
            type="button"
            onClick={onReconnect}
            className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            重新检测
          </button>
        </div>

        {status.error && (
          <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
            {status.error}
          </div>
        )}
      </section>

      {/* Metadata */}
      <section className="card-surface rounded-2xl p-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">静态中文游戏资源</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            版本 {metadata.version} · {Object.keys(metadata.champions).length} 英雄 /{' '}
            {Object.keys(metadata.items).length} 装备 / {Object.keys(metadata.augments).length} 强化符文
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleMetaRefresh()}
          disabled={refreshingMeta}
          className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 flex items-center gap-1.5 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshingMeta ? 'animate-spin text-blue-600' : ''}`} />
          <span>{refreshingMeta ? '更新中...' : '更新资源'}</span>
        </button>
      </section>

      {/* SQLite & Exit */}
      <section className="card-surface rounded-2xl p-4 flex items-center justify-between flex-wrap gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">本地 SQLite 数据库</h2>
          <p className="text-xs text-slate-400 font-mono truncate mt-0.5">
            {analytics?.dbPath ?? '初始化中...'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void window.hexlens.db.openFolder()}
            className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 flex items-center gap-1.5 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            打开目录
          </button>

          {confirmClear ? (
            <button
              type="button"
              onClick={async () => {
                await onClearDb()
                setConfirmClear(false)
              }}
              className="px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs font-medium text-white transition-colors"
            >
              确认清空
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-xs font-medium text-rose-700 flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清空缓存
            </button>
          )}

          <button
            type="button"
            onClick={() => void window.hexlens.window.quit()}
            className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 flex items-center gap-1.5 transition-colors"
          >
            <Power className="w-3.5 h-3.5" />
            退出程序
          </button>
        </div>
      </section>
    </div>
  )
}
