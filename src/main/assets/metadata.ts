import fs from 'fs'
import path from 'path'
import type {
  AugmentMeta,
  AugmentRarity,
  ChampionMeta,
  ItemMeta,
  SpellMeta,
  StaticMetadataBundle
} from '@shared/types'

const DDRAGON_BASE = 'https://ddragon.leagueoflegends.com'
const CDRAGON_BASE = 'https://raw.communitydragon.org/latest'

function stripHtml(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+\n/g, '\n')
    .trim()
}

function parseRarity(raw: unknown): AugmentRarity {
  if (typeof raw === 'number') {
    if (raw === 0) return 'silver'
    if (raw === 1) return 'gold'
    if (raw === 2) return 'prismatic'
  }
  const s = String(raw ?? '').toLowerCase()
  if (s.includes('silver')) return 'silver'
  if (s.includes('gold')) return 'gold'
  if (s.includes('prismatic')) return 'prismatic'
  return 'unknown'
}

function resolveCDragonIcon(rawPath?: string): string {
  if (!rawPath) return ''
  if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) return rawPath
  const cleaned = rawPath.replace(/^\/lol-game-data\/assets\//i, '').toLowerCase()
  if (cleaned.startsWith('assets/')) {
    return `${CDRAGON_BASE}/game/${cleaned}`
  }
  return `${CDRAGON_BASE}/plugins/rcp-be-lol-game-data/global/default/${cleaned}`
}

async function fetchJson<T>(url: string, timeoutMs = 12000): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`)
    }
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

export function createFallbackMetadata(): StaticMetadataBundle {
  const version = '15.6.1'
  const baseChamp = `${DDRAGON_BASE}/cdn/${version}/img/champion`
  const baseItem = `${DDRAGON_BASE}/cdn/${version}/img/item`
  const baseSpell = `${DDRAGON_BASE}/cdn/${version}/img/spell`

  const seedChamps: Array<[number, string, string, string]> = [
    [157, 'Yasuo', '疾风剑豪', '亚索'],
    [222, 'Jinx', '暴走萝莉', '金克丝'],
    [103, 'Ahri', '九尾妖狐', '阿狸'],
    [81, 'Ezreal', '探险家', '伊泽瑞尔'],
    [238, 'Zed', '影流之主', '劫'],
    [64, 'LeeSin', '盲僧', '李青'],
    [99, 'Lux', '光辉女郎', '拉克丝'],
    [51, 'Caitlyn', '皮城女警', '凯特琳'],
    [412, 'Thresh', '魂锁典狱长', '锤石'],
    [145, 'Kaisa', '虚空之女', '卡莎'],
    [517, 'Sylas', '解脱者', '塞拉斯'],
    [777, 'Yone', '封魔剑魂', '永恩'],
    [39, 'Irelia', '刀锋舞者', '艾瑞莉娅'],
    [86, 'Garen', '德玛西亚之力', '盖伦'],
    [54, 'Malphite', '熔岩巨兽', '墨菲特'],
    [236, 'Lucian', '圣枪游侠', '卢锡安'],
    [134, 'Syndra', '暗黑元首', '辛德拉'],
    [18, 'Tristana', '麦林炮手', '崔丝塔娜'],
    [245, 'Ekko', '时间刺客', '艾克'],
    [887, 'Gwen', '灵罗娃娃', '格温']
  ]

  const champions: Record<number, ChampionMeta> = {}
  for (const [id, key, title, name] of seedChamps) {
    champions[id] = {
      id,
      key,
      name,
      title,
      iconUrl: `${baseChamp}/${key}.png`
    }
  }

  const seedItems: Array<[number, string, number]> = [
    [3031, '无尽之刃', 3400],
    [3089, '灭世者的死亡之帽', 3600],
    [3157, '中娅沙漏', 3250],
    [3078, '三相之力', 3333],
    [3153, '破败王者之刃', 3200],
    [3006, '狂战士胫甲', 1100],
    [3020, '法师之靴', 1100],
    [3047, '铁板靴', 1200],
    [3111, '水银之靴', 1300],
    [3036, '多米尼克领主的致意', 3000],
    [3046, '幻影之舞', 2650],
    [6672, '海妖杀手', 3100],
    [6655, '卢登的配枪', 2850],
    [3115, '纳什之牙', 2900],
    [3074, '贪欲九头蛇', 3300],
    [3142, '幽梦之灵', 2800],
    [3161, '朔极之矛', 3100],
    [3075, '荆棘之甲', 2450],
    [3065, '振奋盔甲', 2700],
    [3340, '监视图腾', 0],
    [2052, '魄罗佳肴', 0]
  ]

  const items: Record<number, ItemMeta> = {}
  for (const [id, name, goldTotal] of seedItems) {
    items[id] = {
      id,
      name,
      plaintext: '',
      description: name,
      goldTotal,
      iconUrl: `${baseItem}/${id}.png`
    }
  }

  const seedSpells: Array<[number, string, string]> = [
    [4, 'SummonerFlash', '闪现'],
    [14, 'SummonerDot', '引燃'],
    [32, 'SummonerSnowball', '标记（雪球）'],
    [7, 'SummonerHeal', '治疗术'],
    [21, 'SummonerBarrier', '屏障'],
    [6, 'SummonerHaste', '幽灵疾步'],
    [3, 'SummonerExhaust', '虚弱'],
    [12, 'SummonerTeleport', '传送'],
    [11, 'SummonerSmite', '惩戒'],
    [1, 'SummonerBoost', '净化'],
    [13, 'SummonerMana', '清晰术']
  ]

  const spells: Record<number, SpellMeta> = {}
  for (const [id, key, name] of seedSpells) {
    spells[id] = {
      id,
      name,
      description: name,
      iconUrl: `${baseSpell}/${key}.png`
    }
  }

  const seedAugments: Array<[number, string, AugmentRarity, string]> = [
    [101, '珠光护手', 'prismatic', '你的技能可以暴击，获得额外暴击几率与暴击伤害加成。'],
    [102, '秘术冲拳', 'prismatic', '普攻命中时会大幅缩减所有基础技能的剩余冷却时间。'],
    [103, '双刀流', 'prismatic', '攻击速度大幅提升，并且每次普攻会额外触发一次低伤害命中特效。'],
    [104, '歌利亚巨人', 'prismatic', '体型显著变大，获得巨额百分比生命值与自适应之力加成。'],
    [105, '利维坦之力', 'gold', '提升生命值上限与护盾/治疗效能，持续作战能力增强。'],
    [106, '魔法飞弹', 'gold', '技能命中敌方英雄时额外发射追踪飞弹，造成基于距离的真实伤害。'],
    [107, '科学狂人', 'gold', '随机获得攻击速度、移速与技能急速的爆发增幅。'],
    [108, '全能吸血', 'gold', '获得全能吸血属性，对英雄造成伤害时回复生命值。'],
    [109, '迅捷步伐', 'silver', '移动速度提升，施放技能后短时间内获得额外移速爆发。'],
    [110, '巫术思考', 'silver', '获得高额法术强度加成，强化前期消耗与清线能力。'],
    [111, '锋刃打磨', 'silver', '获得穿甲与固定攻击力，提升物理爆发。'],
    [112, '稳固防线', 'silver', '获得双抗与韧性加成，降低受到的控制时间。']
  ]

  const augments: Record<number, AugmentMeta> = {}
  for (const [id, name, rarity, description] of seedAugments) {
    augments[id] = {
      id,
      name,
      rarity,
      description,
      iconUrl: ''
    }
  }

  return {
    version,
    fetchedAt: 0,
    champions,
    items,
    spells,
    augments,
    profileIconBaseUrl: `${DDRAGON_BASE}/cdn/${version}/img/profileicon`
  }
}

export class MetadataManager {
  private cacheFile: string
  private bundle: StaticMetadataBundle

  constructor(userDataDir: string) {
    this.cacheFile = path.join(userDataDir, 'metadata-cache.json')
    this.bundle = this.loadFromDisk() ?? createFallbackMetadata()
  }

  public getBundle(): StaticMetadataBundle {
    return this.bundle
  }

  private loadFromDisk(): StaticMetadataBundle | null {
    try {
      if (!fs.existsSync(this.cacheFile)) return null
      const raw = fs.readFileSync(this.cacheFile, 'utf-8')
      const parsed = JSON.parse(raw) as StaticMetadataBundle
      if (parsed && parsed.version && parsed.champions && parsed.items) {
        return parsed
      }
      return null
    } catch {
      return null
    }
  }

  private saveToDisk(bundle: StaticMetadataBundle): void {
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true })
      fs.writeFileSync(this.cacheFile, JSON.stringify(bundle), 'utf-8')
    } catch {
      // non-fatal
    }
  }

  public async refresh(force = false): Promise<StaticMetadataBundle> {
    const twelveHours = 12 * 60 * 60 * 1000
    const sampleChamp = Object.values(this.bundle.champions)[0]
    const missingTags = !sampleChamp?.tags || !sampleChamp?.info
    if (
      !force &&
      !missingTags &&
      this.bundle.fetchedAt > 0 &&
      Date.now() - this.bundle.fetchedAt < twelveHours
    ) {
      return this.bundle
    }

    const fallback = createFallbackMetadata()

    try {
      const versions = await fetchJson<string[]>(`${DDRAGON_BASE}/api/versions.json`)
      const latestVersion = versions[0] || fallback.version

      const [champJson, itemJson, spellJson] = await Promise.all([
        fetchJson<{
          data: Record<
            string,
            {
              key: string
              id: string
              name: string
              title: string
              tags?: string[]
              info?: { attack?: number; defense?: number; magic?: number }
              image?: { full?: string }
            }
          >
        }>(`${DDRAGON_BASE}/cdn/${latestVersion}/data/zh_CN/champion.json`),
        fetchJson<{
          data: Record<
            string,
            {
              name: string
              plaintext?: string
              description?: string
              gold?: { total?: number }
            }
          >
        }>(`${DDRAGON_BASE}/cdn/${latestVersion}/data/zh_CN/item.json`),
        fetchJson<{
          data: Record<
            string,
            { key: string; id: string; name: string; description?: string; image?: { full?: string } }
          >
        }>(`${DDRAGON_BASE}/cdn/${latestVersion}/data/zh_CN/summoner.json`)
      ])

      const champions: Record<number, ChampionMeta> = { ...fallback.champions }
      for (const champ of Object.values(champJson.data ?? {})) {
        const id = Number(champ.key)
        if (!Number.isFinite(id)) continue
        champions[id] = {
          id,
          key: champ.id,
          name: champ.title || champ.name,
          title: champ.name,
          iconUrl: `${DDRAGON_BASE}/cdn/${latestVersion}/img/champion/${champ.image?.full ?? `${champ.id}.png`}`,
          tags: champ.tags ?? [],
          info: {
            attack: Number(champ.info?.attack ?? 5),
            defense: Number(champ.info?.defense ?? 5),
            magic: Number(champ.info?.magic ?? 5)
          }
        }
      }

      const items: Record<number, ItemMeta> = { ...fallback.items }
      for (const [idStr, item] of Object.entries(itemJson.data ?? {})) {
        const id = Number(idStr)
        if (!Number.isFinite(id)) continue
        items[id] = {
          id,
          name: item.name,
          plaintext: item.plaintext ?? '',
          description: stripHtml(item.description ?? item.name),
          goldTotal: item.gold?.total ?? 0,
          iconUrl: `${DDRAGON_BASE}/cdn/${latestVersion}/img/item/${id}.png`
        }
      }

      const spells: Record<number, SpellMeta> = { ...fallback.spells }
      for (const spell of Object.values(spellJson.data ?? {})) {
        const id = Number(spell.key)
        if (!Number.isFinite(id)) continue
        spells[id] = {
          id,
          name: spell.name,
          description: stripHtml(spell.description ?? spell.name),
          iconUrl: `${DDRAGON_BASE}/cdn/${latestVersion}/img/spell/${spell.image?.full ?? `${spell.id}.png`}`
        }
      }

      const augments: Record<number, AugmentMeta> = {
        ...fallback.augments,
        ...(await this.fetchCommunityDragonAugments())
      }

      const nextBundle: StaticMetadataBundle = {
        version: latestVersion,
        fetchedAt: Date.now(),
        champions,
        items,
        spells,
        augments,
        profileIconBaseUrl: `${DDRAGON_BASE}/cdn/${latestVersion}/img/profileicon`
      }

      this.bundle = nextBundle
      this.saveToDisk(nextBundle)
      return nextBundle
    } catch {
      return this.bundle
    }
  }

  private async fetchCommunityDragonAugments(): Promise<Record<number, AugmentMeta>> {
    const result: Record<number, AugmentMeta> = {}
    const descByName = new Map<string, string>()

    // 1. Fetch Arena bundle first to harvest rich Chinese descriptions by name & id
    try {
      const arenaRaw = await fetchJson<{ augments?: Array<Record<string, unknown>> }>(
        `${CDRAGON_BASE}/cdragon/arena/zh_cn.json`,
        12000
      )
      for (const entry of arenaRaw.augments ?? []) {
        const id = Number(entry.id)
        const name = String(entry.name || entry.nameTRA || '').trim()
        const desc = stripHtml(String(entry.desc || entry.description || entry.tooltip || ''))
        if (name && desc) {
          descByName.set(name, desc)
        }
        if (Number.isFinite(id) && id > 0) {
          const iconRaw = String(entry.iconSmall || entry.iconLarge || '')
          result[id] = {
            id,
            name: name || `海克斯符文 #${id}`,
            description: desc || name || `海克斯符文 #${id}`,
            rarity: parseRarity(entry.rarity),
            iconUrl: resolveCDragonIcon(iconRaw)
          }
        }
      }
    } catch {
      // non-fatal
    }

    // 2. Fetch cherry-augments.json (contains all 600 ARAM Mayhem + Arena augments)
    try {
      const cherryRaw = await fetchJson<Array<Record<string, unknown>>>(
        `${CDRAGON_BASE}/plugins/rcp-be-lol-game-data/global/zh_cn/v1/cherry-augments.json`,
        12000
      )
      for (const entry of cherryRaw ?? []) {
        const id = Number(entry.id)
        if (!Number.isFinite(id) || id <= 0) continue
        const name = String(entry.nameTRA || entry.simpleNameTRA || entry.name || `海克斯符文 #${id}`).trim()
        const rawDesc = stripHtml(
          String(entry.summaryDescription || entry.desc || entry.description || '')
        )
        const existing = result[id]
        const desc = rawDesc || existing?.description || descByName.get(name) || name
        const iconRaw = String(
          entry.augmentSmallIconPath || entry.augmentLargeIconPath || entry.iconSmall || ''
        )
        result[id] = {
          id,
          name,
          description: desc,
          rarity: parseRarity(entry.rarity),
          iconUrl: resolveCDragonIcon(iconRaw) || existing?.iconUrl || ''
        }
      }
    } catch {
      // non-fatal
    }

    return result
  }
}
