import type { QueueFilter } from './types'

export interface QueueClassification {
  name: string
  category: Exclude<QueueFilter, 'all'>
}

const QUEUE_MAP: Record<number, QueueClassification> = {
  420: { name: '单双排位', category: 'ranked' },
  440: { name: '灵活组排', category: 'ranked' },
  450: { name: '极地大乱斗', category: 'aram' },
  1700: { name: '斗魂竞技场', category: 'arena' },
  1710: { name: '斗魂竞技场', category: 'arena' },
  2400: { name: '海克斯大乱斗', category: 'hex-aram' },
  400: { name: '匹配模式', category: 'other' },
  430: { name: '匹配模式', category: 'other' },
  490: { name: '快速匹配', category: 'other' },
  900: { name: '无限乱斗', category: 'other' },
  1900: { name: '无限火力', category: 'other' },
  830: { name: '入门人机', category: 'other' },
  840: { name: '新手人机', category: 'other' },
  850: { name: '一般人机', category: 'other' },
  870: { name: '入门人机', category: 'other' },
  880: { name: '新手人机', category: 'other' },
  890: { name: '一般人机', category: 'other' }
}

export function isCustomOrPracticeMatch(input: {
  queueId?: number
  gameType?: string
  gameMode?: string
  queueName?: string
}): boolean {
  const qid = Number(input.queueId ?? 0)
  const typeUpper = String(input.gameType ?? '').toUpperCase()
  const modeUpper = String(input.gameMode ?? '').toUpperCase()
  if (qid === 0) return true
  if (typeUpper === 'CUSTOM_GAME' || typeUpper === 'TUTORIAL_GAME') return true
  if (
    modeUpper === 'PRACTICETOOL' ||
    modeUpper === 'TUTORIAL' ||
    modeUpper.startsWith('TUTORIAL_')
  ) {
    return true
  }
  if (input.queueName && input.queueName.includes('自定义')) return true
  return false
}

export function classifyQueue(
  queueId: number,
  gameMode = '',
  hasAugments = false
): QueueClassification {
  const modeUpper = gameMode.toUpperCase()

  if (modeUpper === 'KIWI' || modeUpper.includes('MAYHEM') || queueId === 2400) {
    return { name: '海克斯大乱斗', category: 'hex-aram' }
  }

  if (modeUpper === 'CHERRY' || queueId === 1700 || queueId === 1710) {
    return { name: '斗魂竞技场', category: 'arena' }
  }

  if ((queueId === 450 || modeUpper === 'ARAM') && hasAugments) {
    return { name: '海克斯大乱斗', category: 'hex-aram' }
  }

  if (QUEUE_MAP[queueId]) {
    return QUEUE_MAP[queueId]
  }

  if (modeUpper === 'ARAM') {
    return { name: '极地大乱斗', category: 'aram' }
  }

  return {
    name: gameMode ? `${gameMode}` : `自定义/其他 (${queueId})`,
    category: 'other'
  }
}

export const QUEUE_CATEGORY_LABELS: Record<QueueFilter, string> = {
  all: '全部模式',
  'hex-aram': '海克斯大乱斗',
  arena: '斗魂竞技场',
  aram: '极地大乱斗',
  ranked: '排位赛',
  other: '其他模式'
}

export const TIER_ZH_MAP: Record<string, string> = {
  IRON: '黑铁',
  BRONZE: '青铜',
  SILVER: '白银',
  GOLD: '黄金',
  PLATINUM: '铂金',
  EMERALD: '翡翠',
  DIAMOND: '钻石',
  MASTER: '超凡大师',
  GRANDMASTER: '傲世宗师',
  CHALLENGER: '最强王者',
  NONE: '未定级',
  UNRANKED: '未定级'
}

export const GAMEFLOW_ZH_MAP: Record<string, string> = {
  None: '大厅空闲',
  Lobby: '房间组队中',
  Matchmaking: '正在匹配',
  ReadyCheck: '等待接受对局',
  ChampSelect: '英雄选择中',
  InProgress: '对局进行中',
  WaitingForStats: '等待战绩结算',
  PreEndOfGame: '结算加载中',
  EndOfGame: '对局已结束',
  Reconnect: '等待重新连接'
}

export const POSITION_ZH_MAP: Record<string, string> = {
  top: '上单',
  jungle: '打野',
  middle: '中单',
  bottom: '下路',
  utility: '辅助',
  '': '自由位'
}
