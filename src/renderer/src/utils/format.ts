import { TIER_ZH_MAP } from '@shared/queues'
import type { RankedTierInfo } from '@shared/types'

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function formatRelativeTime(timestamp: number): string {
  const diff = Math.max(0, Date.now() - timestamp)
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  const date = new Date(timestamp)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

export function formatNumber(n: number): string {
  if (n >= 10000) {
    return `${(n / 10000).toFixed(1)}w`
  }
  return n.toLocaleString('zh-CN')
}

export function calcKda(kills: number, deaths: number, assists: number): string {
  if (deaths === 0) return 'Perfect'
  return ((kills + assists) / deaths).toFixed(2)
}

export function formatRanked(info?: RankedTierInfo | null): string {
  if (!info) return '未定级'
  const tierZh = TIER_ZH_MAP[info.tier.toUpperCase()] ?? info.tier
  const apex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(info.tier.toUpperCase())
  return apex
    ? `${tierZh} ${info.leaguePoints} LP`
    : `${tierZh} ${info.division} · ${info.leaguePoints} LP`
}

export function winRateColorClass(winRate: number): string {
  if (winRate >= 60) return 'text-amber-600'
  if (winRate >= 52) return 'text-emerald-600'
  if (winRate >= 46) return 'text-slate-700'
  return 'text-rose-600'
}
