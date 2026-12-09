import fs from 'fs'
import path from 'path'
import initSqlJs, { type Database } from 'sql.js'
import { QUEUE_CATEGORY_LABELS, isCustomOrPracticeMatch } from '@shared/queues'
import { enrichMatchParticipants } from '@shared/scoring'
import type {
  ChampionDrilldown,
  DbAugmentFullStat,
  DbHighlightRecord,
  DbMatchPage,
  DbMatchQueryParams,
  DbOverviewStats,
  DbPlayerPage,
  DbPlayerQueryParams,
  DbPlayerRow,
  LocalAnalyticsSnapshot,
  LocalAugmentStat,
  LocalChampionStat,
  MatchSummary,
  PartnerStat,
  PlayerMmrProfile,
  QueueFilter,
  RecentSearchItem,
  SummonerProfile,
  TimeSlotStat,
  TrendPoint
} from '@shared/types'

const IGNORED_BUILD_ITEMS = new Set([0, 2003, 2031, 2052, 2055, 3340, 3363, 3364, 1036, 1052, 1054, 1055, 1056, 1001])

function resolveWasmPath(): string {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'sql-wasm.wasm'),
    path.join(process.resourcesPath ?? '', 'app.asar.unpacked/node_modules/sql.js/dist/sql-wasm.wasm'),
    path.join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
    path.join(__dirname, '../../node_modules/sql.js/dist/sql-wasm.wasm'),
    path.join(__dirname, '../../../node_modules/sql.js/dist/sql-wasm.wasm')
  ]
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p
  }
  return require.resolve('sql.js/dist/sql-wasm.wasm')
}

function hydrateMatch(parsed: MatchSummary, focusPuuid?: string): MatchSummary {
  if (parsed.participants.length > 0 && parsed.participants[0].killParticipation === undefined) {
    parsed.participants = enrichMatchParticipants(parsed.participants, parsed.queueCategory)
  }
  if (focusPuuid) {
    const found = parsed.participants.find((p) => p.puuid === focusPuuid)
    if (found) parsed.focusParticipant = found
  } else if (parsed.participants.length > 0) {
    const found = parsed.participants.find((p) => p.puuid === parsed.focusParticipant.puuid)
    if (found) parsed.focusParticipant = found
  }
  return parsed
}

export class LocalDatabase {
  private db: Database | null = null
  private dbPath: string
  private persistTimer: NodeJS.Timeout | null = null
  private batchDepth = 0
  private dirtyDuringBatch = false
  private inTransaction = false

  constructor(userDataDir: string) {
    this.dbPath = path.join(userDataDir, 'hexlens.sqlite')
  }

  public getPath(): string {
    return this.dbPath
  }

  public async init(): Promise<void> {
    if (this.db) return
    const wasmPath = resolveWasmPath()
    const SQL = await initSqlJs({
      locateFile: () => wasmPath
    })

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true })
    if (fs.existsSync(this.dbPath)) {
      const fileBuffer = fs.readFileSync(this.dbPath)
      this.db = new SQL.Database(fileBuffer)
    } else {
      this.db = new SQL.Database()
    }

    this.createSchema()
    this.runMigrations()
    this.persistNow()
  }

  private ensureDb(): Database {
    if (!this.db) {
      throw new Error('本地数据库尚未初始化')
    }
    return this.db
  }

  private createSchema(): void {
    const db = this.ensureDb()
    db.run(`
      CREATE TABLE IF NOT EXISTS summoners (
        puuid TEXT PRIMARY KEY,
        summoner_id INTEGER,
        game_name TEXT NOT NULL,
        tag_line TEXT NOT NULL DEFAULT '',
        profile_icon_id INTEGER NOT NULL DEFAULT 29,
        summoner_level INTEGER NOT NULL DEFAULT 1,
        ranked_solo_json TEXT,
        ranked_flex_json TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS matches (
        game_id INTEGER PRIMARY KEY,
        queue_id INTEGER NOT NULL,
        queue_name TEXT NOT NULL,
        queue_category TEXT NOT NULL,
        game_mode TEXT NOT NULL,
        game_creation INTEGER NOT NULL,
        game_duration INTEGER NOT NULL,
        is_detail_loaded INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        cached_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS match_participants (
        game_id INTEGER NOT NULL,
        puuid TEXT NOT NULL,
        team_id INTEGER NOT NULL DEFAULT 100,
        game_name TEXT NOT NULL DEFAULT '',
        tag_line TEXT NOT NULL DEFAULT '',
        champion_id INTEGER NOT NULL,
        win INTEGER NOT NULL,
        kills INTEGER NOT NULL,
        deaths INTEGER NOT NULL,
        assists INTEGER NOT NULL,
        total_damage INTEGER NOT NULL,
        gold_earned INTEGER NOT NULL,
        cs INTEGER NOT NULL,
        items_json TEXT NOT NULL,
        augments_json TEXT NOT NULL,
        queue_category TEXT NOT NULL,
        game_creation INTEGER NOT NULL,
        PRIMARY KEY (game_id, puuid)
      );

      CREATE INDEX IF NOT EXISTS idx_mp_puuid_created
        ON match_participants (puuid, game_creation DESC);
      CREATE INDEX IF NOT EXISTS idx_mp_puuid_cat
        ON match_participants (puuid, queue_category);

      CREATE TABLE IF NOT EXISTS player_mmr (
        puuid TEXT NOT NULL,
        queue_category TEXT NOT NULL,
        game_name TEXT NOT NULL DEFAULT '',
        tag_line TEXT NOT NULL DEFAULT '',
        mmr INTEGER NOT NULL,
        uncertainty INTEGER NOT NULL,
        equivalent_tier TEXT NOT NULL,
        tier_color TEXT NOT NULL,
        confidence TEXT NOT NULL,
        games INTEGER NOT NULL,
        wins INTEGER NOT NULL,
        win_rate REAL NOT NULL,
        lobby_avg_mmr INTEGER NOT NULL,
        rank_anchor INTEGER,
        percentile REAL NOT NULL DEFAULT 50,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (puuid, queue_category)
      );

      CREATE TABLE IF NOT EXISTS match_mmr (
        game_id INTEGER PRIMARY KEY,
        avg_mmr INTEGER NOT NULL,
        blue_avg_mmr INTEGER NOT NULL,
        red_avg_mmr INTEGER NOT NULL,
        equivalent_tier TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_player_mmr_cat_score
        ON player_mmr (queue_category, mmr DESC);
    `)
  }

  private runMigrations(): void {
    const db = this.ensureDb()
    const cols = new Set<string>()
    const info = db.prepare('PRAGMA table_info(match_participants)')
    while (info.step()) {
      const row = info.getAsObject()
      cols.add(String(row.name))
    }
    info.free()

    let addedCols = false
    if (!cols.has('team_id')) {
      db.run('ALTER TABLE match_participants ADD COLUMN team_id INTEGER NOT NULL DEFAULT 100')
      addedCols = true
    }
    if (!cols.has('game_name')) {
      db.run("ALTER TABLE match_participants ADD COLUMN game_name TEXT NOT NULL DEFAULT ''")
      addedCols = true
    }
    if (!cols.has('tag_line')) {
      db.run("ALTER TABLE match_participants ADD COLUMN tag_line TEXT NOT NULL DEFAULT ''")
      addedCols = true
    }

    db.run(`
      CREATE INDEX IF NOT EXISTS idx_mp_game_team
        ON match_participants (game_id, team_id);
    `)

    // Purge any previously cached custom / practice tool / tutorial matches
    db.run(`
      DELETE FROM match_participants
      WHERE game_id IN (
        SELECT game_id FROM matches
        WHERE queue_id = 0
           OR upper(game_mode) = 'PRACTICETOOL'
           OR upper(game_mode) LIKE 'TUTORIAL%'
           OR queue_name LIKE '%自定义%'
      );
      DELETE FROM matches
      WHERE queue_id = 0
         OR upper(game_mode) = 'PRACTICETOOL'
         OR upper(game_mode) LIKE 'TUTORIAL%'
         OR queue_name LIKE '%自定义%';
    `)

    if (addedCols) {
      // Backfill team_id, game_name, tag_line from existing matches.payload_json
      const stmt = db.prepare('SELECT game_id, payload_json FROM matches')
      const rows: Array<{ gameId: number; payload: string }> = []
      while (stmt.step()) {
        const r = stmt.getAsObject()
        rows.push({ gameId: Number(r.game_id), payload: String(r.payload_json) })
      }
      stmt.free()

      for (const item of rows) {
        try {
          const match = JSON.parse(item.payload) as MatchSummary
          for (const p of match.participants ?? []) {
            if (!p.puuid) continue
            db.run(
              `UPDATE match_participants
               SET team_id = ?, game_name = ?, tag_line = ?
               WHERE game_id = ? AND puuid = ?`,
              [p.teamId ?? 100, p.gameName ?? '', p.tagLine ?? '', item.gameId, p.puuid]
            )
          }
        } catch {
          // skip corrupt row
        }
      }
    }
  }

  /**
   * Pause intermediate full-file disk exports while performing multi-match syncs
   * or multi-category MMR recalculations, flushing once cleanly when the batch ends.
   */
  public beginBatch(): void {
    this.batchDepth += 1
  }

  public endBatch(flushImmediately = false): void {
    if (this.batchDepth > 0) {
      this.batchDepth -= 1
    }
    if (this.batchDepth === 0 && this.dirtyDuringBatch) {
      this.dirtyDuringBatch = false
      if (flushImmediately) {
        this.persistNow()
      } else {
        this.schedulePersist()
      }
    }
  }

  private runInTransaction(fn: () => void): void {
    const db = this.ensureDb()
    if (this.inTransaction) {
      fn()
      return
    }
    this.inTransaction = true
    db.run('BEGIN TRANSACTION')
    try {
      fn()
      db.run('COMMIT')
    } catch (err) {
      try {
        db.run('ROLLBACK')
      } catch {
        // ignore
      }
      throw err
    } finally {
      this.inTransaction = false
    }
  }

  private schedulePersist(): void {
    if (this.batchDepth > 0) {
      this.dirtyDuringBatch = true
      return
    }
    if (this.persistTimer) clearTimeout(this.persistTimer)
    this.persistTimer = setTimeout(() => {
      this.persistNow()
    }, 2000)
  }

  public persistNow(): void {
    if (!this.db) return
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    try {
      const data = this.db.export()
      const tmpPath = `${this.dbPath}.tmp`
      fs.writeFileSync(tmpPath, Buffer.from(data))
      fs.renameSync(tmpPath, this.dbPath)
    } catch {
      // non-fatal
    }
  }

  public close(): void {
    this.persistNow()
    if (this.db) {
      this.db.close()
      this.db = null
    }
  }

  public upsertSummoner(profile: SummonerProfile): void {
    if (!profile.puuid) return
    const db = this.ensureDb()
    db.run(
      `INSERT INTO summoners (
        puuid, summoner_id, game_name, tag_line, profile_icon_id,
        summoner_level, ranked_solo_json, ranked_flex_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(puuid) DO UPDATE SET
        summoner_id = COALESCE(excluded.summoner_id, summoners.summoner_id),
        game_name = excluded.game_name,
        tag_line = excluded.tag_line,
        profile_icon_id = excluded.profile_icon_id,
        summoner_level = excluded.summoner_level,
        ranked_solo_json = COALESCE(excluded.ranked_solo_json, summoners.ranked_solo_json),
        ranked_flex_json = COALESCE(excluded.ranked_flex_json, summoners.ranked_flex_json),
        updated_at = excluded.updated_at`,
      [
        profile.puuid,
        profile.summonerId ?? null,
        profile.gameName,
        profile.tagLine ?? '',
        profile.profileIconId ?? 29,
        profile.summonerLevel ?? 1,
        profile.rankedSolo ? JSON.stringify(profile.rankedSolo) : null,
        profile.rankedFlex ? JSON.stringify(profile.rankedFlex) : null,
        Date.now()
      ]
    )
    this.schedulePersist()
  }

  public getSummonerByPuuid(puuid: string): SummonerProfile | null {
    const db = this.ensureDb()
    const stmt = db.prepare(
      `SELECT puuid, summoner_id, game_name, tag_line, profile_icon_id, summoner_level,
              ranked_solo_json, ranked_flex_json
       FROM summoners WHERE puuid = ? LIMIT 1`
    )
    stmt.bind([puuid])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const row = stmt.getAsObject()
    stmt.free()
    const gameName = String(row.game_name ?? '')
    const tagLine = String(row.tag_line ?? '')
    return {
      puuid: String(row.puuid),
      summonerId: row.summoner_id ? Number(row.summoner_id) : undefined,
      gameName,
      tagLine,
      displayName: tagLine ? `${gameName}#${tagLine}` : gameName,
      profileIconId: Number(row.profile_icon_id ?? 29),
      summonerLevel: Number(row.summoner_level ?? 1),
      rankedSolo: row.ranked_solo_json ? JSON.parse(String(row.ranked_solo_json)) : null,
      rankedFlex: row.ranked_flex_json ? JSON.parse(String(row.ranked_flex_json)) : null
    }
  }

  public findSummonerOffline(query: string): SummonerProfile | null {
    const db = this.ensureDb()
    const trimmed = query.trim().replace(/＃/g, '#')
    if (!trimmed) return null
    const hashIdx = trimmed.lastIndexOf('#')
    const gameName = hashIdx > 0 ? trimmed.slice(0, hashIdx).trim() : trimmed
    const tagLine = hashIdx > 0 ? trimmed.slice(hashIdx + 1).trim() : ''

    const stmt = tagLine
      ? db.prepare(
          `SELECT puuid FROM summoners
           WHERE lower(game_name) = lower(?) AND lower(tag_line) = lower(?)
           ORDER BY updated_at DESC LIMIT 1`
        )
      : db.prepare(
          `SELECT puuid FROM summoners
           WHERE lower(game_name) LIKE lower(?)
           ORDER BY updated_at DESC LIMIT 1`
        )

    stmt.bind(tagLine ? [gameName, tagLine] : [`%${gameName}%`])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const row = stmt.getAsObject()
    stmt.free()
    return this.getSummonerByPuuid(String(row.puuid))
  }

  public getRecentSearches(limit = 12): RecentSearchItem[] {
    const db = this.ensureDb()
    const stmt = db.prepare(
      `SELECT puuid, game_name, tag_line, profile_icon_id, summoner_level, updated_at
       FROM summoners
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    stmt.bind([limit])
    const items: RecentSearchItem[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      items.push({
        puuid: String(row.puuid),
        gameName: String(row.game_name),
        tagLine: String(row.tag_line ?? ''),
        profileIconId: Number(row.profile_icon_id ?? 29),
        summonerLevel: Number(row.summoner_level ?? 1),
        updatedAt: Number(row.updated_at ?? 0)
      })
    }
    stmt.free()
    return items
  }

  public getSearchSuggestions(
    prefix: string,
    trackedPuuid: string | null,
    limit = 8
  ): RecentSearchItem[] {
    const db = this.ensureDb()
    const cleaned = prefix.trim().replace(/＃/g, '#').toLowerCase()
    const map = new Map<string, RecentSearchItem>()

    const recent = this.getRecentSearches(30)
    for (const item of recent) {
      const full = item.tagLine ? `${item.gameName}#${item.tagLine}` : item.gameName
      if (!cleaned || full.toLowerCase().includes(cleaned)) {
        map.set(item.puuid, item)
      }
    }

    if (trackedPuuid) {
      const stmt = db.prepare(
        `SELECT mp2.puuid, MAX(mp2.game_name) AS game_name, MAX(mp2.tag_line) AS tag_line,
                COUNT(*) AS co_games, MAX(mp2.game_creation) AS last_played
         FROM match_participants mp1
         JOIN match_participants mp2
           ON mp1.game_id = mp2.game_id
          AND mp1.team_id = mp2.team_id
          AND mp2.puuid != mp1.puuid
         WHERE mp1.puuid = ? AND mp2.game_name != ''
         GROUP BY mp2.puuid
         ORDER BY co_games DESC, last_played DESC
         LIMIT 40`
      )
      stmt.bind([trackedPuuid])
      while (stmt.step()) {
        const row = stmt.getAsObject()
        const puuid = String(row.puuid)
        const gameName = String(row.game_name)
        const tagLine = String(row.tag_line ?? '')
        const coGames = Number(row.co_games ?? 0)
        const full = tagLine ? `${gameName}#${tagLine}` : gameName

        if (!cleaned || full.toLowerCase().includes(cleaned)) {
          const existing = map.get(puuid)
          if (existing) {
            existing.coGames = coGames
          } else {
            map.set(puuid, {
              puuid,
              gameName,
              tagLine,
              profileIconId: 29,
              summonerLevel: 1,
              updatedAt: Number(row.last_played ?? 0),
              coGames
            })
          }
        }
      }
      stmt.free()
    }

    return Array.from(map.values())
      .sort((a, b) => (b.coGames ?? 0) - (a.coGames ?? 0) || b.updatedAt - a.updatedAt)
      .slice(0, limit)
  }

  public saveMatch(match: MatchSummary): void {
    if (isCustomOrPracticeMatch(match)) return
    const db = this.ensureDb()
    const now = Date.now()
    const enriched = hydrateMatch({ ...match })

    const participants =
      enriched.participants.length > 0 ? enriched.participants : [enriched.focusParticipant]

    this.runInTransaction(() => {
      db.run(
        `INSERT INTO matches (
          game_id, queue_id, queue_name, queue_category, game_mode,
          game_creation, game_duration, is_detail_loaded, payload_json, cached_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(game_id) DO UPDATE SET
          queue_name = excluded.queue_name,
          queue_category = excluded.queue_category,
          is_detail_loaded = MAX(matches.is_detail_loaded, excluded.is_detail_loaded),
          payload_json = CASE
            WHEN excluded.is_detail_loaded >= matches.is_detail_loaded THEN excluded.payload_json
            ELSE matches.payload_json
          END,
          cached_at = excluded.cached_at`,
        [
          enriched.gameId,
          enriched.queueId,
          enriched.queueName,
          enriched.queueCategory,
          enriched.gameMode,
          enriched.gameCreation,
          enriched.gameDuration,
          enriched.isDetailLoaded ? 1 : 0,
          JSON.stringify(enriched),
          now
        ]
      )

      const partStmt = db.prepare(
        `INSERT INTO match_participants (
          game_id, puuid, team_id, game_name, tag_line, champion_id, win,
          kills, deaths, assists, total_damage, gold_earned, cs,
          items_json, augments_json, queue_category, game_creation
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(game_id, puuid) DO UPDATE SET
          team_id = excluded.team_id,
          game_name = CASE WHEN excluded.game_name != '' THEN excluded.game_name ELSE match_participants.game_name END,
          tag_line = CASE WHEN excluded.tag_line != '' THEN excluded.tag_line ELSE match_participants.tag_line END,
          champion_id = excluded.champion_id,
          win = excluded.win,
          kills = excluded.kills,
          deaths = excluded.deaths,
          assists = excluded.assists,
          total_damage = excluded.total_damage,
          gold_earned = excluded.gold_earned,
          cs = excluded.cs,
          items_json = excluded.items_json,
          augments_json = excluded.augments_json,
          queue_category = excluded.queue_category`
      )
      try {
        for (const p of participants) {
          if (!p.puuid) continue
          partStmt.run([
            enriched.gameId,
            p.puuid,
            p.teamId ?? 100,
            p.gameName ?? '',
            p.tagLine ?? '',
            p.championId,
            p.win ? 1 : 0,
            p.kills,
            p.deaths,
            p.assists,
            p.totalDamageDealtToChampions,
            p.goldEarned,
            p.cs,
            JSON.stringify(p.items),
            JSON.stringify(p.augments),
            enriched.queueCategory,
            enriched.gameCreation
          ])
        }
      } finally {
        partStmt.free()
      }
    })

    this.schedulePersist()
  }

  public hasMatch(gameId: number): boolean {
    const db = this.ensureDb()
    const stmt = db.prepare(`SELECT 1 FROM matches WHERE game_id = ? LIMIT 1`)
    stmt.bind([gameId])
    const exists = stmt.step()
    stmt.free()
    return exists
  }

  public getMatchById(gameId: number, focusPuuid?: string): MatchSummary | null {
    const db = this.ensureDb()
    const stmt = db.prepare(`SELECT payload_json FROM matches WHERE game_id = ? LIMIT 1`)
    stmt.bind([gameId])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const row = stmt.getAsObject()
    stmt.free()
    const parsed = JSON.parse(String(row.payload_json)) as MatchSummary
    return hydrateMatch(parsed, focusPuuid)
  }

  public getCachedMatchesForPuuid(
    puuid: string,
    limit = 20,
    queueFilter: QueueFilter = 'all',
    offset = 0
  ): MatchSummary[] {
    const db = this.ensureDb()
    const sql =
      queueFilter === 'all'
        ? `SELECT m.payload_json
           FROM match_participants mp
           JOIN matches m ON m.game_id = mp.game_id
           WHERE mp.puuid = ?
           ORDER BY mp.game_creation DESC
           LIMIT ? OFFSET ?`
        : `SELECT m.payload_json
           FROM match_participants mp
           JOIN matches m ON m.game_id = mp.game_id
           WHERE mp.puuid = ? AND mp.queue_category = ?
           ORDER BY mp.game_creation DESC
           LIMIT ? OFFSET ?`

    const stmt = db.prepare(sql)
    stmt.bind(
      queueFilter === 'all' ? [puuid, limit, offset] : [puuid, queueFilter, limit, offset]
    )
    const results: MatchSummary[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const parsed = JSON.parse(String(row.payload_json)) as MatchSummary
      results.push(hydrateMatch(parsed, puuid))
    }
    stmt.free()
    return results
  }

  public getChampionDrilldown(
    puuid: string | null,
    championId: number,
    queueFilter: QueueFilter = 'all'
  ): ChampionDrilldown {
    const db = this.ensureDb()
    const whereParts: string[] = ['mp.champion_id = ?']
    const bindParams: Array<string | number> = [championId]
    if (puuid) {
      whereParts.push('mp.puuid = ?')
      bindParams.push(puuid)
    }
    if (queueFilter !== 'all') {
      whereParts.push('mp.queue_category = ?')
      bindParams.push(queueFilter)
    }

    const sql = `SELECT mp.game_id, mp.puuid, mp.win, mp.items_json, mp.augments_json, m.payload_json
                 FROM match_participants mp
                 JOIN matches m ON m.game_id = mp.game_id
                 WHERE ${whereParts.join(' AND ')}
                 ORDER BY mp.game_creation DESC`

    const stmt = db.prepare(sql)
    stmt.bind(bindParams)

    let games = 0
    let wins = 0
    const itemMap = new Map<number, { games: number; wins: number }>()
    const augMap = new Map<number, { games: number; wins: number }>()
    const recentMatches: MatchSummary[] = []
    const seenRecentGameIds = new Set<number>()

    while (stmt.step()) {
      const row = stmt.getAsObject()
      const win = Number(row.win ?? 0) === 1
      const gameId = Number(row.game_id)
      const rowPuuid = String(row.puuid ?? '')
      games += 1
      if (win) wins += 1

      if (recentMatches.length < 10 && !seenRecentGameIds.has(gameId)) {
        seenRecentGameIds.add(gameId)
        try {
          const parsed = JSON.parse(String(row.payload_json)) as MatchSummary
          recentMatches.push(hydrateMatch(parsed, puuid ?? rowPuuid))
        } catch {
          // ignore
        }
      }

      try {
        const items = JSON.parse(String(row.items_json ?? '[]')) as number[]
        const uniqueItems = new Set(items.filter((id) => !IGNORED_BUILD_ITEMS.has(id)))
        for (const id of uniqueItems) {
          const prev = itemMap.get(id) ?? { games: 0, wins: 0 }
          prev.games += 1
          if (win) prev.wins += 1
          itemMap.set(id, prev)
        }
      } catch {
        // ignore
      }

      try {
        const augs = JSON.parse(String(row.augments_json ?? '[]')) as number[]
        for (const augId of augs) {
          if (!augId) continue
          const prev = augMap.get(augId) ?? { games: 0, wins: 0 }
          prev.games += 1
          if (win) prev.wins += 1
          augMap.set(augId, prev)
        }
      } catch {
        // ignore
      }
    }
    stmt.free()

    return {
      championId,
      games,
      wins,
      winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0,
      items: Array.from(itemMap.entries())
        .map(([itemId, s]) => ({
          itemId,
          games: s.games,
          wins: s.wins,
          winRate: s.games > 0 ? Number(((s.wins / s.games) * 100).toFixed(1)) : 0
        }))
        .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
        .slice(0, 10),
      augments: Array.from(augMap.entries())
        .map(([augmentId, s]) => ({
          augmentId,
          games: s.games,
          wins: s.wins,
          winRate: s.games > 0 ? Number(((s.wins / s.games) * 100).toFixed(1)) : 0
        }))
        .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
        .slice(0, 12),
      recentMatches
    }
  }

  public getLocalAnalytics(
    trackedPuuid: string | null,
    queueFilter: QueueFilter = 'all'
  ): LocalAnalyticsSnapshot {
    const db = this.ensureDb()

    const totalCachedMatches = this.scalarCount('SELECT COUNT(*) AS c FROM matches')
    const totalCachedSummoners = this.scalarCount('SELECT COUNT(*) AS c FROM summoners')

    let targetPuuid = trackedPuuid
    if (!targetPuuid) {
      const fallbackStmt = db.prepare(
        `SELECT puuid FROM summoners ORDER BY updated_at DESC LIMIT 1`
      )
      if (fallbackStmt.step()) {
        targetPuuid = String(fallbackStmt.getAsObject().puuid)
      }
      fallbackStmt.free()
    }

    const trackedSummoner = targetPuuid ? this.getSummonerByPuuid(targetPuuid) : null

    if (!targetPuuid) {
      return {
        dbPath: this.dbPath,
        totalCachedMatches,
        totalCachedSummoners,
        trackedSummoner: null,
        totalTrackedGames: 0,
        totalTrackedWins: 0,
        overallWinRate: 0,
        modeBreakdown: [],
        championStats: [],
        augmentStats: [],
        partnerStats: [],
        winRateTrend: [],
        timeSlotStats: []
      }
    }

    // 1. Mode breakdown
    const modeStmt = db.prepare(
      `SELECT queue_category, COUNT(*) AS games, SUM(win) AS wins
       FROM match_participants
       WHERE puuid = ?
       GROUP BY queue_category
       ORDER BY games DESC`
    )
    modeStmt.bind([targetPuuid])
    const modeBreakdown: LocalAnalyticsSnapshot['modeBreakdown'] = []
    while (modeStmt.step()) {
      const row = modeStmt.getAsObject()
      const category = String(row.queue_category) as Exclude<QueueFilter, 'all'>
      const games = Number(row.games ?? 0)
      const wins = Number(row.wins ?? 0)
      modeBreakdown.push({
        category,
        label: QUEUE_CATEGORY_LABELS[category] ?? category,
        games,
        wins,
        winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0
      })
    }
    modeStmt.free()

    // 2. Champion stats
    const champSql =
      queueFilter === 'all'
        ? `SELECT champion_id, COUNT(*) AS games, SUM(win) AS wins,
                  AVG(kills) AS avg_kills, AVG(deaths) AS avg_deaths, AVG(assists) AS avg_assists,
                  SUM(kills) AS sum_kills, SUM(deaths) AS sum_deaths, SUM(assists) AS sum_assists,
                  AVG(total_damage) AS avg_damage, AVG(gold_earned) AS avg_gold, AVG(cs) AS avg_cs
           FROM match_participants
           WHERE puuid = ?
           GROUP BY champion_id
           ORDER BY games DESC, wins DESC`
        : `SELECT champion_id, COUNT(*) AS games, SUM(win) AS wins,
                  AVG(kills) AS avg_kills, AVG(deaths) AS avg_deaths, AVG(assists) AS avg_assists,
                  SUM(kills) AS sum_kills, SUM(deaths) AS sum_deaths, SUM(assists) AS sum_assists,
                  AVG(total_damage) AS avg_damage, AVG(gold_earned) AS avg_gold, AVG(cs) AS avg_cs
           FROM match_participants
           WHERE puuid = ? AND queue_category = ?
           GROUP BY champion_id
           ORDER BY games DESC, wins DESC`

    const champStmt = db.prepare(champSql)
    champStmt.bind(queueFilter === 'all' ? [targetPuuid] : [targetPuuid, queueFilter])

    const championStats: LocalChampionStat[] = []
    let totalTrackedGames = 0
    let totalTrackedWins = 0

    while (champStmt.step()) {
      const row = champStmt.getAsObject()
      const games = Number(row.games ?? 0)
      const wins = Number(row.wins ?? 0)
      const sumKills = Number(row.sum_kills ?? 0)
      const sumDeaths = Number(row.sum_deaths ?? 0)
      const sumAssists = Number(row.sum_assists ?? 0)

      totalTrackedGames += games
      totalTrackedWins += wins

      championStats.push({
        championId: Number(row.champion_id),
        games,
        wins,
        losses: games - wins,
        winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0,
        avgKills: Number(Number(row.avg_kills ?? 0).toFixed(1)),
        avgDeaths: Number(Number(row.avg_deaths ?? 0).toFixed(1)),
        avgAssists: Number(Number(row.avg_assists ?? 0).toFixed(1)),
        kda: Number(((sumKills + sumAssists) / Math.max(1, sumDeaths)).toFixed(2)),
        avgDamage: Math.round(Number(row.avg_damage ?? 0)),
        avgGold: Math.round(Number(row.avg_gold ?? 0)),
        avgCs: Math.round(Number(row.avg_cs ?? 0))
      })
    }
    champStmt.free()

    // 3. Augment stats
    const augSql =
      queueFilter === 'all'
        ? `SELECT augments_json, win FROM match_participants WHERE puuid = ?`
        : `SELECT augments_json, win FROM match_participants WHERE puuid = ? AND queue_category = ?`
    const augStmt = db.prepare(augSql)
    augStmt.bind(queueFilter === 'all' ? [targetPuuid] : [targetPuuid, queueFilter])

    const augCounter = new Map<number, { games: number; wins: number }>()
    while (augStmt.step()) {
      const row = augStmt.getAsObject()
      const win = Number(row.win ?? 0) === 1
      try {
        const list = JSON.parse(String(row.augments_json ?? '[]')) as number[]
        for (const augId of list) {
          if (!augId) continue
          const prev = augCounter.get(augId) ?? { games: 0, wins: 0 }
          prev.games += 1
          if (win) prev.wins += 1
          augCounter.set(augId, prev)
        }
      } catch {
        // ignore
      }
    }
    augStmt.free()

    const augmentStats: LocalAugmentStat[] = Array.from(augCounter.entries())
      .map(([augmentId, stat]) => ({
        augmentId,
        games: stat.games,
        wins: stat.wins,
        winRate: stat.games > 0 ? Number(((stat.wins / stat.games) * 100).toFixed(1)) : 0
      }))
      .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
      .slice(0, 24)

    // 4. Partner winrate leaderboard (teammates who played >= 2 games together)
    const partnerSql =
      queueFilter === 'all'
        ? `SELECT mp2.puuid, MAX(mp2.game_name) AS game_name, MAX(mp2.tag_line) AS tag_line,
                  COUNT(*) AS games, SUM(mp1.win) AS wins, MAX(mp1.game_creation) AS last_played
           FROM match_participants mp1
           JOIN match_participants mp2
             ON mp1.game_id = mp2.game_id
            AND mp1.team_id = mp2.team_id
            AND mp2.puuid != mp1.puuid
           WHERE mp1.puuid = ? AND mp2.game_name != ''
           GROUP BY mp2.puuid
           HAVING COUNT(*) >= 2
           ORDER BY games DESC, wins DESC
           LIMIT 15`
        : `SELECT mp2.puuid, MAX(mp2.game_name) AS game_name, MAX(mp2.tag_line) AS tag_line,
                  COUNT(*) AS games, SUM(mp1.win) AS wins, MAX(mp1.game_creation) AS last_played
           FROM match_participants mp1
           JOIN match_participants mp2
             ON mp1.game_id = mp2.game_id
            AND mp1.team_id = mp2.team_id
            AND mp2.puuid != mp1.puuid
           WHERE mp1.puuid = ? AND mp1.queue_category = ? AND mp2.game_name != ''
           GROUP BY mp2.puuid
           HAVING COUNT(*) >= 2
           ORDER BY games DESC, wins DESC
           LIMIT 15`

    const partnerStmt = db.prepare(partnerSql)
    partnerStmt.bind(queueFilter === 'all' ? [targetPuuid] : [targetPuuid, queueFilter])
    const partnerStats: PartnerStat[] = []
    while (partnerStmt.step()) {
      const row = partnerStmt.getAsObject()
      const games = Number(row.games ?? 0)
      const wins = Number(row.wins ?? 0)
      partnerStats.push({
        puuid: String(row.puuid),
        gameName: String(row.game_name),
        tagLine: String(row.tag_line ?? ''),
        games,
        wins,
        losses: games - wins,
        winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0,
        lastPlayedAt: Number(row.last_played ?? 0)
      })
    }
    partnerStmt.free()

    // 5. Recent 30-game trend + time-of-day stats
    const historySql =
      queueFilter === 'all'
        ? `SELECT game_id, win, game_creation
           FROM match_participants
           WHERE puuid = ?
           ORDER BY game_creation DESC
           LIMIT 200`
        : `SELECT game_id, win, game_creation
           FROM match_participants
           WHERE puuid = ? AND queue_category = ?
           ORDER BY game_creation DESC
           LIMIT 200`

    const histStmt = db.prepare(historySql)
    histStmt.bind(queueFilter === 'all' ? [targetPuuid] : [targetPuuid, queueFilter])
    const recentRows: Array<{ gameId: number; win: boolean; gameCreation: number }> = []
    while (histStmt.step()) {
      const row = histStmt.getAsObject()
      recentRows.push({
        gameId: Number(row.game_id),
        win: Number(row.win ?? 0) === 1,
        gameCreation: Number(row.game_creation ?? 0)
      })
    }
    histStmt.free()

    const chrono30 = recentRows.slice(0, 30).reverse()
    const winRateTrend: TrendPoint[] = chrono30.map((item, idx) => {
      const windowStart = Math.max(0, idx - 4)
      const slice = chrono30.slice(windowStart, idx + 1)
      const w = slice.filter((x) => x.win).length
      return {
        index: idx + 1,
        gameId: item.gameId,
        win: item.win,
        rollingWinRate: Math.round((w / slice.length) * 100),
        gameCreation: item.gameCreation
      }
    })

    const slotBuckets: Record<
      TimeSlotStat['slotKey'],
      { label: string; range: string; games: number; wins: number }
    > = {
      morning: { label: '上午', range: '06:00 - 12:00', games: 0, wins: 0 },
      afternoon: { label: '下午', range: '12:00 - 18:00', games: 0, wins: 0 },
      evening: { label: '晚间', range: '18:00 - 24:00', games: 0, wins: 0 },
      'late-night': { label: '凌晨', range: '00:00 - 06:00', games: 0, wins: 0 }
    }

    for (const r of recentRows) {
      if (!r.gameCreation) continue
      const hour = new Date(r.gameCreation).getHours()
      const key: TimeSlotStat['slotKey'] =
        hour >= 6 && hour < 12
          ? 'morning'
          : hour >= 12 && hour < 18
            ? 'afternoon'
            : hour >= 18
              ? 'evening'
              : 'late-night'
      slotBuckets[key].games += 1
      if (r.win) slotBuckets[key].wins += 1
    }

    const timeSlotStats: TimeSlotStat[] = (
      ['morning', 'afternoon', 'evening', 'late-night'] as const
    ).map((slotKey) => {
      const b = slotBuckets[slotKey]
      return {
        slotKey,
        label: b.label,
        range: b.range,
        games: b.games,
        wins: b.wins,
        winRate: b.games > 0 ? Number(((b.wins / b.games) * 100).toFixed(1)) : 0
      }
    })

    return {
      dbPath: this.dbPath,
      totalCachedMatches,
      totalCachedSummoners,
      trackedSummoner,
      totalTrackedGames,
      totalTrackedWins,
      overallWinRate:
        totalTrackedGames > 0
          ? Number(((totalTrackedWins / totalTrackedGames) * 100).toFixed(1))
          : 0,
      modeBreakdown,
      championStats,
      augmentStats,
      partnerStats,
      winRateTrend,
      timeSlotStats
    }
  }

  public clearAll(): void {
    const db = this.ensureDb()
    db.run(
      'DELETE FROM match_participants; DELETE FROM matches; DELETE FROM summoners; DELETE FROM player_mmr; DELETE FROM match_mmr;'
    )
    this.persistNow()
  }

  public getAllMatchesForMmr(queueFilter: QueueFilter = 'all'): Array<{
    gameId: number
    queueCategory: string
    gameCreation: number
    participants: Array<{
      puuid: string
      teamId: number
      gameName: string
      tagLine: string
      win: boolean
      kills: number
      deaths: number
      assists: number
      totalDamage: number
      placement?: number
      perfScore?: number
    }>
  }> {
    const db = this.ensureDb()
    const sql =
      queueFilter === 'all'
        ? `SELECT game_id, queue_category, game_creation, payload_json
           FROM matches
           ORDER BY game_creation ASC`
        : `SELECT game_id, queue_category, game_creation, payload_json
           FROM matches
           WHERE queue_category = ?
           ORDER BY game_creation ASC`

    const stmt = db.prepare(sql)
    if (queueFilter !== 'all') stmt.bind([queueFilter])

    const rows: Array<{
      gameId: number
      queueCategory: string
      gameCreation: number
      participants: Array<{
        puuid: string
        teamId: number
        gameName: string
        tagLine: string
        win: boolean
        kills: number
        deaths: number
        assists: number
        totalDamage: number
        placement?: number
        perfScore?: number
      }>
    }> = []

    while (stmt.step()) {
      const r = stmt.getAsObject()
      try {
        const parsed = hydrateMatch(JSON.parse(String(r.payload_json)) as MatchSummary)
        const parts = (parsed.participants ?? [])
          .filter((p) => Boolean(p.puuid))
          .map((p) => ({
            puuid: p.puuid,
            teamId: p.teamId ?? 100,
            gameName: p.gameName ?? '',
            tagLine: p.tagLine ?? '',
            win: Boolean(p.win),
            kills: p.kills ?? 0,
            deaths: p.deaths ?? 0,
            assists: p.assists ?? 0,
            totalDamage: p.totalDamageDealtToChampions ?? 0,
            placement: p.placement,
            perfScore: p.perfScore
          }))
        if (parts.length >= 2) {
          rows.push({
            gameId: Number(r.game_id),
            queueCategory: String(r.queue_category),
            gameCreation: Number(r.game_creation),
            participants: parts
          })
        }
      } catch {
        // ignore corrupt row
      }
    }
    stmt.free()
    return rows
  }

  public getAllSummonerRankAnchors(): Map<
    string,
    {
      gameName: string
      tagLine: string
      rankedSolo: SummonerProfile['rankedSolo']
      rankedFlex: SummonerProfile['rankedFlex']
    }
  > {
    const db = this.ensureDb()
    const map = new Map<
      string,
      {
        gameName: string
        tagLine: string
        rankedSolo: SummonerProfile['rankedSolo']
        rankedFlex: SummonerProfile['rankedFlex']
      }
    >()
    const stmt = db.prepare(
      `SELECT puuid, game_name, tag_line, ranked_solo_json, ranked_flex_json FROM summoners`
    )
    while (stmt.step()) {
      const r = stmt.getAsObject()
      map.set(String(r.puuid), {
        gameName: String(r.game_name ?? ''),
        tagLine: String(r.tag_line ?? ''),
        rankedSolo: r.ranked_solo_json ? JSON.parse(String(r.ranked_solo_json)) : null,
        rankedFlex: r.ranked_flex_json ? JSON.parse(String(r.ranked_flex_json)) : null
      })
    }
    stmt.free()
    return map
  }

  public saveMmrSnapshot(
    queueCategory: QueueFilter,
    profiles: PlayerMmrProfile[],
    matchMmrs: Array<{
      gameId: number
      avgMmr: number
      blueAvgMmr: number
      redAvgMmr: number
      equivalentTier: string
    }>
  ): void {
    const db = this.ensureDb()
    const now = Date.now()

    this.runInTransaction(() => {
      db.run('DELETE FROM player_mmr WHERE queue_category = ?', [queueCategory])

      const playerStmt = db.prepare(
        `INSERT INTO player_mmr (
          puuid, queue_category, game_name, tag_line, mmr, uncertainty,
          equivalent_tier, tier_color, confidence, games, wins, win_rate,
          lobby_avg_mmr, rank_anchor, percentile, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      try {
        for (const p of profiles) {
          playerStmt.run([
            p.puuid,
            queueCategory,
            p.gameName,
            p.tagLine,
            p.mmr,
            p.uncertainty,
            p.equivalentTier,
            p.tierColor,
            p.confidence,
            p.games,
            p.wins,
            p.winRate,
            p.lobbyAvgMmr,
            p.rankAnchor,
            p.percentile,
            now
          ])
        }
      } finally {
        playerStmt.free()
      }

      if (queueCategory === 'all' && matchMmrs.length > 0) {
        const matchStmt = db.prepare(
          `INSERT INTO match_mmr (game_id, avg_mmr, blue_avg_mmr, red_avg_mmr, equivalent_tier, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(game_id) DO UPDATE SET
             avg_mmr = excluded.avg_mmr,
             blue_avg_mmr = excluded.blue_avg_mmr,
             red_avg_mmr = excluded.red_avg_mmr,
             equivalent_tier = excluded.equivalent_tier,
             updated_at = excluded.updated_at`
        )
        try {
          for (const m of matchMmrs) {
            matchStmt.run([
              m.gameId,
              m.avgMmr,
              m.blueAvgMmr,
              m.redAvgMmr,
              m.equivalentTier,
              now
            ])
          }
        } finally {
          matchStmt.free()
        }
      }
    })

    this.schedulePersist()
  }

  public hasMmrSnapshot(queueCategory: QueueFilter = 'all'): boolean {
    const db = this.ensureDb()
    const stmt = db.prepare('SELECT 1 FROM player_mmr WHERE queue_category = ? LIMIT 1')
    stmt.bind([queueCategory])
    const exists = stmt.step()
    stmt.free()
    return exists
  }

  public getMatchCount(queueCategory: QueueFilter = 'all'): number {
    if (queueCategory === 'all') {
      return this.scalarCount('SELECT COUNT(*) AS c FROM matches')
    }
    const db = this.ensureDb()
    const stmt = db.prepare('SELECT COUNT(*) AS c FROM matches WHERE queue_category = ?')
    stmt.bind([queueCategory])
    let c = 0
    if (stmt.step()) c = Number(stmt.getAsObject().c ?? 0)
    stmt.free()
    return c
  }

  public getMmrAggregateStats(queueCategory: QueueFilter = 'all'): {
    totalPlayers: number
    anchoredPlayers: number
    totalMatchesUsed: number
    distribution: Array<{ tierLabel: string; minMmr: number; count: number }>
  } {
    const db = this.ensureDb()
    const stmt = db.prepare(
      `SELECT
         COUNT(*) AS total_players,
         SUM(CASE WHEN rank_anchor IS NOT NULL THEN 1 ELSE 0 END) AS anchored_players,
         SUM(CASE WHEN mmr <= 1174 THEN 1 ELSE 0 END) AS b0,
         SUM(CASE WHEN mmr BETWEEN 1175 AND 1374 THEN 1 ELSE 0 END) AS b1,
         SUM(CASE WHEN mmr BETWEEN 1375 AND 1574 THEN 1 ELSE 0 END) AS b2,
         SUM(CASE WHEN mmr BETWEEN 1575 AND 1774 THEN 1 ELSE 0 END) AS b3,
         SUM(CASE WHEN mmr BETWEEN 1775 AND 1974 THEN 1 ELSE 0 END) AS b4,
         SUM(CASE WHEN mmr BETWEEN 1975 AND 2224 THEN 1 ELSE 0 END) AS b5,
         SUM(CASE WHEN mmr >= 2225 THEN 1 ELSE 0 END) AS b6
       FROM player_mmr
       WHERE queue_category = ?`
    )
    stmt.bind([queueCategory])
    let row: Record<string, unknown> = {}
    if (stmt.step()) {
      row = stmt.getAsObject()
    }
    stmt.free()

    return {
      totalPlayers: Number(row.total_players ?? 0),
      anchoredPlayers: Number(row.anchored_players ?? 0),
      totalMatchesUsed: this.getMatchCount(queueCategory),
      distribution: [
        { tierLabel: '黑铁/青铜', minMmr: 0, count: Number(row.b0 ?? 0) },
        { tierLabel: '白银', minMmr: 1175, count: Number(row.b1 ?? 0) },
        { tierLabel: '黄金', minMmr: 1375, count: Number(row.b2 ?? 0) },
        { tierLabel: '铂金', minMmr: 1575, count: Number(row.b3 ?? 0) },
        { tierLabel: '翡翠', minMmr: 1775, count: Number(row.b4 ?? 0) },
        { tierLabel: '钻石', minMmr: 1975, count: Number(row.b5 ?? 0) },
        { tierLabel: '大师+', minMmr: 2225, count: Number(row.b6 ?? 0) }
      ]
    }
  }

  public getPlayerMmr(
    puuid: string,
    queueCategory: QueueFilter = 'all'
  ): PlayerMmrProfile | null {
    const db = this.ensureDb()
    const stmt = db.prepare(
      `SELECT * FROM player_mmr WHERE puuid = ? AND queue_category = ? LIMIT 1`
    )
    stmt.bind([puuid, queueCategory])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const r = stmt.getAsObject()
    stmt.free()
    return {
      puuid: String(r.puuid),
      gameName: String(r.game_name ?? ''),
      tagLine: String(r.tag_line ?? ''),
      queueCategory: String(r.queue_category) as QueueFilter,
      mmr: Number(r.mmr ?? 1450),
      uncertainty: Number(r.uncertainty ?? 180),
      equivalentTier: String(r.equivalent_tier ?? '黄金 III'),
      tierColor: String(r.tier_color ?? '#D97706'),
      confidence: String(r.confidence ?? 'low') as PlayerMmrProfile['confidence'],
      games: Number(r.games ?? 0),
      wins: Number(r.wins ?? 0),
      winRate: Number(r.win_rate ?? 0),
      lobbyAvgMmr: Number(r.lobby_avg_mmr ?? 1450),
      rankAnchor: r.rank_anchor !== null && r.rank_anchor !== undefined ? Number(r.rank_anchor) : null,
      percentile: Number(r.percentile ?? 50),
      updatedAt: Number(r.updated_at ?? 0)
    }
  }

  public getMatchMmrMap(gameIds: number[]): Map<number, { avgMmr: number; equivalentTier: string }> {
    const result = new Map<number, { avgMmr: number; equivalentTier: string }>()
    if (gameIds.length === 0) return result
    const db = this.ensureDb()
    const placeholders = gameIds.map(() => '?').join(',')
    const stmt = db.prepare(
      `SELECT game_id, avg_mmr, equivalent_tier FROM match_mmr WHERE game_id IN (${placeholders})`
    )
    stmt.bind(gameIds)
    while (stmt.step()) {
      const r = stmt.getAsObject()
      result.set(Number(r.game_id), {
        avgMmr: Number(r.avg_mmr),
        equivalentTier: String(r.equivalent_tier)
      })
    }
    stmt.free()
    return result
  }

  public getMmrLeaderboard(
    queueCategory: QueueFilter = 'all',
    search = '',
    minGames = 1,
    limit = 150
  ): PlayerMmrProfile[] {
    const db = this.ensureDb()
    const cleaned = search.trim().toLowerCase()
    const sql = cleaned
      ? `SELECT * FROM player_mmr
         WHERE queue_category = ? AND games >= ?
           AND (lower(game_name) LIKE ? OR lower(game_name || '#' || tag_line) LIKE ?)
         ORDER BY mmr DESC, games DESC
         LIMIT ?`
      : `SELECT * FROM player_mmr
         WHERE queue_category = ? AND games >= ?
         ORDER BY mmr DESC, games DESC
         LIMIT ?`

    const stmt = db.prepare(sql)
    stmt.bind(
      cleaned
        ? [queueCategory, minGames, `%${cleaned}%`, `%${cleaned}%`, limit]
        : [queueCategory, minGames, limit]
    )

    const items: PlayerMmrProfile[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      items.push({
        puuid: String(r.puuid),
        gameName: String(r.game_name ?? ''),
        tagLine: String(r.tag_line ?? ''),
        queueCategory: String(r.queue_category) as QueueFilter,
        mmr: Number(r.mmr ?? 1450),
        uncertainty: Number(r.uncertainty ?? 180),
        equivalentTier: String(r.equivalent_tier ?? '黄金 III'),
        tierColor: String(r.tier_color ?? '#D97706'),
        confidence: String(r.confidence ?? 'low') as PlayerMmrProfile['confidence'],
        games: Number(r.games ?? 0),
        wins: Number(r.wins ?? 0),
        winRate: Number(r.win_rate ?? 0),
        lobbyAvgMmr: Number(r.lobby_avg_mmr ?? 1450),
        rankAnchor: r.rank_anchor !== null && r.rank_anchor !== undefined ? Number(r.rank_anchor) : null,
        percentile: Number(r.percentile ?? 50),
        updatedAt: Number(r.updated_at ?? 0)
      })
    }
    stmt.free()
    return items
  }

  private resolveTargetPuuid(trackedPuuid: string | null): string | null {
    if (trackedPuuid) return trackedPuuid
    const db = this.ensureDb()
    const stmt = db.prepare(`SELECT puuid FROM summoners ORDER BY updated_at DESC LIMIT 1`)
    let res: string | null = null
    if (stmt.step()) {
      res = String(stmt.getAsObject().puuid ?? '') || null
    }
    stmt.free()
    return res
  }

  public getDbOverview(
    trackedPuuid: string | null,
    queueFilter: QueueFilter = 'all',
    scope: 'self' | 'all' = 'all'
  ): DbOverviewStats {
    const db = this.ensureDb()
    const targetPuuid = this.resolveTargetPuuid(trackedPuuid)
    let dbSizeBytes = 0
    try {
      if (fs.existsSync(this.dbPath)) {
        dbSizeBytes = fs.statSync(this.dbPath).size
      }
    } catch {
      // ignore
    }

    const totalMatches = this.scalarCount('SELECT COUNT(*) AS c FROM matches')
    const totalParticipantRows = this.scalarCount('SELECT COUNT(*) AS c FROM match_participants')
    const totalUniquePlayers = this.scalarCount(
      "SELECT COUNT(DISTINCT puuid) AS c FROM match_participants WHERE puuid != ''"
    )
    const totalAnchoredPlayers = this.scalarCount(
      'SELECT COUNT(*) AS c FROM summoners WHERE ranked_solo_json IS NOT NULL OR ranked_flex_json IS NOT NULL'
    )
    const uniqueChampions = this.scalarCount(
      'SELECT COUNT(DISTINCT champion_id) AS c FROM match_participants WHERE champion_id > 0'
    )

    // Date range
    let earliestMatchAt: number | null = null
    let latestMatchAt: number | null = null
    const rangeStmt = db.prepare(
      'SELECT MIN(game_creation) AS min_ts, MAX(game_creation) AS max_ts FROM matches'
    )
    if (rangeStmt.step()) {
      const r = rangeStmt.getAsObject()
      if (r.min_ts) earliestMatchAt = Number(r.min_ts)
      if (r.max_ts) latestMatchAt = Number(r.max_ts)
    }
    rangeStmt.free()

    // Augment coverage across entire DB
    const augSet = new Set<number>()
    let totalAugmentPicks = 0
    const augCountStmt = db.prepare(
      "SELECT augments_json FROM match_participants WHERE augments_json != '[]'"
    )
    while (augCountStmt.step()) {
      const r = augCountStmt.getAsObject()
      try {
        const arr = JSON.parse(String(r.augments_json ?? '[]')) as number[]
        for (const id of arr) {
          if (id > 0) {
            augSet.add(id)
            totalAugmentPicks += 1
          }
        }
      } catch {
        // ignore
      }
    }
    augCountStmt.free()

    // Mode breakdown across entire DB (or self)
    const modeBreakdown: DbOverviewStats['modeBreakdown'] = []
    if (scope === 'self' && targetPuuid) {
      const mStmt = db.prepare(
        `SELECT mp.queue_category, COUNT(*) AS games, SUM(mp.win) AS wins, AVG(m.game_duration) AS avg_dur
         FROM match_participants mp
         JOIN matches m ON m.game_id = mp.game_id
         WHERE mp.puuid = ?
         GROUP BY mp.queue_category
         ORDER BY games DESC`
      )
      mStmt.bind([targetPuuid])
      while (mStmt.step()) {
        const r = mStmt.getAsObject()
        const cat = String(r.queue_category) as Exclude<QueueFilter, 'all'>
        const games = Number(r.games ?? 0)
        const wins = Number(r.wins ?? 0)
        modeBreakdown.push({
          category: cat,
          label: QUEUE_CATEGORY_LABELS[cat] ?? cat,
          games,
          wins,
          winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0,
          avgDuration: Math.round(Number(r.avg_dur ?? 0))
        })
      }
      mStmt.free()
    } else {
      const mStmt = db.prepare(
        `SELECT queue_category, COUNT(*) AS games, AVG(game_duration) AS avg_dur
         FROM matches
         GROUP BY queue_category
         ORDER BY games DESC`
      )
      while (mStmt.step()) {
        const r = mStmt.getAsObject()
        const cat = String(r.queue_category) as Exclude<QueueFilter, 'all'>
        const games = Number(r.games ?? 0)
        modeBreakdown.push({
          category: cat,
          label: QUEUE_CATEGORY_LABELS[cat] ?? cat,
          games,
          wins: 0,
          winRate: 0,
          avgDuration: Math.round(Number(r.avg_dur ?? 0))
        })
      }
      mStmt.free()
    }

    // Highlights (filtered by scope + queueFilter)
    const mpWhere: string[] = []
    const mpBind: Array<string | number> = []
    if (scope === 'self' && targetPuuid) {
      mpWhere.push('puuid = ?')
      mpBind.push(targetPuuid)
    }
    if (queueFilter !== 'all') {
      mpWhere.push('queue_category = ?')
      mpBind.push(queueFilter)
    }
    const mpClause = mpWhere.length > 0 ? `WHERE ${mpWhere.join(' AND ')}` : ''

    const queryHighlight = (col: 'total_damage' | 'kills'): DbHighlightRecord | null => {
      const s = db.prepare(
        `SELECT ${col} AS val, game_id, game_name, tag_line, champion_id, game_creation
         FROM match_participants
         ${mpClause}
         ORDER BY ${col} DESC
         LIMIT 1`
      )
      if (mpBind.length > 0) s.bind(mpBind)
      let rec: DbHighlightRecord | null = null
      if (s.step()) {
        const r = s.getAsObject()
        const gn = String(r.game_name ?? '')
        const tl = String(r.tag_line ?? '')
        rec = {
          value: Number(r.val ?? 0),
          gameId: Number(r.game_id ?? 0),
          playerName: tl ? `${gn}#${tl}` : gn || '未知玩家',
          championId: Number(r.champion_id ?? 0),
          gameCreation: Number(r.game_creation ?? 0)
        }
      }
      s.free()
      return rec
    }

    const maxDamage = queryHighlight('total_damage')
    const maxKills = queryHighlight('kills')

    const mWhere = queueFilter !== 'all' ? 'WHERE m.queue_category = ?' : ''
    const mBind = queueFilter !== 'all' ? [queueFilter] : []

    let longestMatch: DbOverviewStats['highlights']['longestMatch'] = null
    const longStmt = db.prepare(
      `SELECT m.game_id, m.game_duration, m.queue_name, m.game_creation
       FROM matches m
       ${mWhere}
       ORDER BY m.game_duration DESC
       LIMIT 1`
    )
    if (mBind.length > 0) longStmt.bind(mBind)
    if (longStmt.step()) {
      const r = longStmt.getAsObject()
      longestMatch = {
        duration: Number(r.game_duration ?? 0),
        gameId: Number(r.game_id ?? 0),
        queueName: String(r.queue_name ?? ''),
        gameCreation: Number(r.game_creation ?? 0)
      }
    }
    longStmt.free()

    let highestMmrMatch: DbOverviewStats['highlights']['highestMmrMatch'] = null
    const mmrStmt = db.prepare(
      `SELECT mm.game_id, mm.avg_mmr, mm.equivalent_tier, m.queue_name, m.game_creation
       FROM match_mmr mm
       JOIN matches m ON m.game_id = mm.game_id
       ${mWhere}
       ORDER BY mm.avg_mmr DESC
       LIMIT 1`
    )
    if (mBind.length > 0) mmrStmt.bind(mBind)
    if (mmrStmt.step()) {
      const r = mmrStmt.getAsObject()
      highestMmrMatch = {
        avgMmr: Number(r.avg_mmr ?? 0),
        tier: String(r.equivalent_tier ?? ''),
        gameId: Number(r.game_id ?? 0),
        queueName: String(r.queue_name ?? ''),
        gameCreation: Number(r.game_creation ?? 0)
      }
    }
    mmrStmt.free()

    // Max win streak for tracked player
    let maxWinStreak = 0
    if (targetPuuid) {
      const streakSql =
        queueFilter === 'all'
          ? `SELECT win FROM match_participants WHERE puuid = ? ORDER BY game_creation ASC`
          : `SELECT win FROM match_participants WHERE puuid = ? AND queue_category = ? ORDER BY game_creation ASC`
      const sStmt = db.prepare(streakSql)
      sStmt.bind(queueFilter === 'all' ? [targetPuuid] : [targetPuuid, queueFilter])
      let cur = 0
      while (sStmt.step()) {
        if (Number(sStmt.getAsObject().win ?? 0) === 1) {
          cur += 1
          if (cur > maxWinStreak) maxWinStreak = cur
        } else {
          cur = 0
        }
      }
      sStmt.free()
    }

    // All Partners (same team >= 2) & Rivals (opposite team >= 2) for tracked player
    const queryRelation = (sameTeam: boolean): PartnerStat[] => {
      if (!targetPuuid) return []
      const teamCond = sameTeam ? 'mp1.team_id = mp2.team_id' : 'mp1.team_id != mp2.team_id'
      const catCond = queueFilter === 'all' ? '' : 'AND mp1.queue_category = ?'
      const stmt = db.prepare(
        `SELECT mp2.puuid, MAX(mp2.game_name) AS game_name, MAX(mp2.tag_line) AS tag_line,
                COUNT(*) AS games, SUM(mp1.win) AS wins, MAX(mp1.game_creation) AS last_played
         FROM match_participants mp1
         JOIN match_participants mp2
           ON mp1.game_id = mp2.game_id
          AND ${teamCond}
          AND mp2.puuid != mp1.puuid
         WHERE mp1.puuid = ? ${catCond} AND mp2.game_name != ''
         GROUP BY mp2.puuid
         HAVING COUNT(*) >= 2
         ORDER BY games DESC, wins DESC
         LIMIT 60`
      )
      stmt.bind(queueFilter === 'all' ? [targetPuuid] : [targetPuuid, queueFilter])
      const list: PartnerStat[] = []
      while (stmt.step()) {
        const r = stmt.getAsObject()
        const games = Number(r.games ?? 0)
        const wins = Number(r.wins ?? 0)
        list.push({
          puuid: String(r.puuid),
          gameName: String(r.game_name),
          tagLine: String(r.tag_line ?? ''),
          games,
          wins,
          losses: games - wins,
          winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0,
          lastPlayedAt: Number(r.last_played ?? 0)
        })
      }
      stmt.free()
      return list
    }

    return {
      dbPath: this.dbPath,
      dbSizeBytes,
      totalMatches,
      totalParticipantRows,
      totalUniquePlayers,
      totalAnchoredPlayers,
      uniqueChampions,
      uniqueAugments: augSet.size,
      totalAugmentPicks,
      earliestMatchAt,
      latestMatchAt,
      modeBreakdown,
      highlights: {
        maxDamage,
        maxKills,
        longestMatch,
        highestMmrMatch,
        maxWinStreak
      },
      partners: queryRelation(true),
      rivals: queryRelation(false)
    }
  }

  public queryMatches(
    params: DbMatchQueryParams,
    trackedPuuid: string | null,
    matchingChampionIds: number[] = []
  ): DbMatchPage {
    const db = this.ensureDb()
    const targetPuuid = this.resolveTargetPuuid(trackedPuuid)
    const pageSize = Math.max(5, Math.min(50, params.pageSize || 20))
    const page = Math.max(1, params.page || 1)
    const offset = (page - 1) * pageSize
    const search = (params.search ?? '').trim().toLowerCase()

    const where: string[] = []
    const bind: Array<string | number> = []

    if (params.queueFilter && params.queueFilter !== 'all') {
      where.push('m.queue_category = ?')
      bind.push(params.queueFilter)
    }

    if (params.onlySelf && targetPuuid) {
      where.push(
        'EXISTS (SELECT 1 FROM match_participants mp_s WHERE mp_s.game_id = m.game_id AND mp_s.puuid = ?)'
      )
      bind.push(targetPuuid)
    }

    if ((params.resultFilter === 'win' || params.resultFilter === 'loss') && targetPuuid) {
      where.push(
        'EXISTS (SELECT 1 FROM match_participants mp_w WHERE mp_w.game_id = m.game_id AND mp_w.puuid = ? AND mp_w.win = ?)'
      )
      bind.push(targetPuuid, params.resultFilter === 'win' ? 1 : 0)
    }

    if (search) {
      const subConds: string[] = [
        'CAST(m.game_id AS TEXT) LIKE ?',
        'lower(m.queue_name) LIKE ?',
        `EXISTS (
           SELECT 1 FROM match_participants mp_q
           WHERE mp_q.game_id = m.game_id
             AND (lower(mp_q.game_name) LIKE ? OR lower(mp_q.game_name || '#' || mp_q.tag_line) LIKE ?)
         )`
      ]
      const like = `%${search}%`
      bind.push(like, like, like, like)

      if (matchingChampionIds.length > 0) {
        const ph = matchingChampionIds.map(() => '?').join(',')
        subConds.push(
          `EXISTS (
             SELECT 1 FROM match_participants mp_c
             WHERE mp_c.game_id = m.game_id AND mp_c.champion_id IN (${ph})
           )`
        )
        bind.push(...matchingChampionIds)
      }
      where.push(`(${subConds.join(' OR ')})`)
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''

    const countStmt = db.prepare(`SELECT COUNT(*) AS c FROM matches m ${whereSql}`)
    if (bind.length > 0) countStmt.bind(bind)
    let total = 0
    if (countStmt.step()) {
      total = Number(countStmt.getAsObject().c ?? 0)
    }
    countStmt.free()

    const orderBy =
      params.sortBy === 'oldest'
        ? 'm.game_creation ASC'
        : params.sortBy === 'duration'
          ? 'm.game_duration DESC, m.game_creation DESC'
          : params.sortBy === 'mmr'
            ? 'COALESCE(mm.avg_mmr, 0) DESC, m.game_creation DESC'
            : 'm.game_creation DESC'

    const stmt = db.prepare(
      `SELECT m.game_id, m.payload_json, mm.avg_mmr, mm.equivalent_tier
       FROM matches m
       LEFT JOIN match_mmr mm ON mm.game_id = m.game_id
       ${whereSql}
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`
    )
    stmt.bind([...bind, pageSize, offset])

    const items: MatchSummary[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      try {
        const parsed = hydrateMatch(
          JSON.parse(String(r.payload_json)) as MatchSummary,
          targetPuuid ?? undefined
        )
        if (r.avg_mmr !== null && r.avg_mmr !== undefined) {
          parsed.avgMmr = Number(r.avg_mmr)
          parsed.avgMmrTier = String(r.equivalent_tier ?? '')
        }
        items.push(parsed)
      } catch {
        // skip corrupt row
      }
    }
    stmt.free()

    return { items, total, page, pageSize }
  }

  public queryPlayers(
    params: DbPlayerQueryParams,
    trackedPuuid: string | null
  ): DbPlayerPage {
    const db = this.ensureDb()
    const targetPuuid = this.resolveTargetPuuid(trackedPuuid)
    const pageSize = Math.max(10, Math.min(100, params.pageSize || 30))
    const page = Math.max(1, params.page || 1)
    const minGames = Math.max(1, params.minGames || 1)
    const search = (params.search ?? '').trim().toLowerCase()
    const queueFilter = params.queueFilter ?? 'all'

    // Aggregate per-player stats directly from match_participants
    const catSql = queueFilter === 'all' ? '' : 'AND mp.queue_category = ?'
    const stmt = db.prepare(
      `SELECT mp.puuid,
              MAX(mp.game_name) AS game_name,
              MAX(mp.tag_line) AS tag_line,
              COUNT(*) AS games,
              SUM(mp.win) AS wins,
              SUM(mp.kills) AS sum_kills,
              SUM(mp.deaths) AS sum_deaths,
              SUM(mp.assists) AS sum_assists,
              AVG(mp.kills) AS avg_kills,
              AVG(mp.deaths) AS avg_deaths,
              AVG(mp.assists) AS avg_assists,
              AVG(mp.total_damage) AS avg_damage,
              MAX(mp.game_creation) AS last_played,
              s.profile_icon_id,
              s.ranked_solo_json,
              pm.mmr,
              pm.equivalent_tier,
              pm.tier_color
       FROM match_participants mp
       LEFT JOIN summoners s ON s.puuid = mp.puuid
       LEFT JOIN player_mmr pm ON pm.puuid = mp.puuid AND pm.queue_category = ?
       WHERE mp.puuid != '' ${catSql}
       GROUP BY mp.puuid
       HAVING COUNT(*) >= ?`
    )
    stmt.bind(
      queueFilter === 'all' ? [queueFilter, minGames] : [queueFilter, queueFilter, minGames]
    )

    // Precompute ally/enemy co-occurrence with tracked player in one fast query
    const relMap = new Map<
      string,
      { allyGames: number; allyWins: number; enemyGames: number; enemyWins: number }
    >()
    if (targetPuuid) {
      const relSql =
        queueFilter === 'all'
          ? `SELECT mp2.puuid,
                    SUM(CASE WHEN mp1.team_id = mp2.team_id THEN 1 ELSE 0 END) AS ally_g,
                    SUM(CASE WHEN mp1.team_id = mp2.team_id AND mp1.win = 1 THEN 1 ELSE 0 END) AS ally_w,
                    SUM(CASE WHEN mp1.team_id != mp2.team_id THEN 1 ELSE 0 END) AS enemy_g,
                    SUM(CASE WHEN mp1.team_id != mp2.team_id AND mp1.win = 1 THEN 1 ELSE 0 END) AS enemy_w
             FROM match_participants mp1
             JOIN match_participants mp2
               ON mp1.game_id = mp2.game_id AND mp2.puuid != mp1.puuid
             WHERE mp1.puuid = ?
             GROUP BY mp2.puuid`
          : `SELECT mp2.puuid,
                    SUM(CASE WHEN mp1.team_id = mp2.team_id THEN 1 ELSE 0 END) AS ally_g,
                    SUM(CASE WHEN mp1.team_id = mp2.team_id AND mp1.win = 1 THEN 1 ELSE 0 END) AS ally_w,
                    SUM(CASE WHEN mp1.team_id != mp2.team_id THEN 1 ELSE 0 END) AS enemy_g,
                    SUM(CASE WHEN mp1.team_id != mp2.team_id AND mp1.win = 1 THEN 1 ELSE 0 END) AS enemy_w
             FROM match_participants mp1
             JOIN match_participants mp2
               ON mp1.game_id = mp2.game_id AND mp2.puuid != mp1.puuid
             WHERE mp1.puuid = ? AND mp1.queue_category = ?
             GROUP BY mp2.puuid`
      const rStmt = db.prepare(relSql)
      rStmt.bind(queueFilter === 'all' ? [targetPuuid] : [targetPuuid, queueFilter])
      while (rStmt.step()) {
        const r = rStmt.getAsObject()
        relMap.set(String(r.puuid), {
          allyGames: Number(r.ally_g ?? 0),
          allyWins: Number(r.ally_w ?? 0),
          enemyGames: Number(r.enemy_g ?? 0),
          enemyWins: Number(r.enemy_w ?? 0)
        })
      }
      rStmt.free()
    }

    const rows: DbPlayerRow[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      const puuid = String(r.puuid)
      const gameName = String(r.game_name ?? '')
      const tagLine = String(r.tag_line ?? '')
      const full = tagLine ? `${gameName}#${tagLine}` : gameName

      if (search && !full.toLowerCase().includes(search)) continue

      const rel = relMap.get(puuid) ?? {
        allyGames: 0,
        allyWins: 0,
        enemyGames: 0,
        enemyWins: 0
      }

      if (params.relation === 'ally' && rel.allyGames === 0) continue
      if (params.relation === 'enemy' && rel.enemyGames === 0) continue

      const games = Number(r.games ?? 0)
      const wins = Number(r.wins ?? 0)
      const sumKills = Number(r.sum_kills ?? 0)
      const sumDeaths = Number(r.sum_deaths ?? 0)
      const sumAssists = Number(r.sum_assists ?? 0)

      let rankedSoloText: string | null = null
      if (r.ranked_solo_json) {
        try {
          const rs = JSON.parse(String(r.ranked_solo_json)) as {
            tier?: string
            division?: string
            leaguePoints?: number
          }
          if (rs.tier && rs.tier !== 'NONE' && rs.tier !== 'UNRANKED') {
            rankedSoloText = `${rs.tier}${rs.division ? ` ${rs.division}` : ''}`
          }
        } catch {
          // ignore
        }
      }

      rows.push({
        puuid,
        gameName: gameName || puuid.slice(0, 8),
        tagLine,
        profileIconId: Number(r.profile_icon_id ?? 29),
        rankedSoloText,
        mmr: r.mmr !== null && r.mmr !== undefined ? Number(r.mmr) : null,
        mmrTier: r.equivalent_tier ? String(r.equivalent_tier) : null,
        mmrColor: r.tier_color ? String(r.tier_color) : null,
        games,
        wins,
        winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0,
        kda: Number(((sumKills + sumAssists) / Math.max(1, sumDeaths)).toFixed(2)),
        avgKills: Number(Number(r.avg_kills ?? 0).toFixed(1)),
        avgDeaths: Number(Number(r.avg_deaths ?? 0).toFixed(1)),
        avgAssists: Number(Number(r.avg_assists ?? 0).toFixed(1)),
        avgDamage: Math.round(Number(r.avg_damage ?? 0)),
        topChampions: [],
        allyGames: rel.allyGames,
        allyWins: rel.allyWins,
        enemyGames: rel.enemyGames,
        enemyWins: rel.enemyWins,
        lastPlayedAt: Number(r.last_played ?? 0)
      })
    }
    stmt.free()

    const sortBy = params.sortBy ?? 'games'
    const dir = params.sortDesc === false ? 1 : -1
    rows.sort((a, b) => {
      let diff = 0
      if (sortBy === 'games') diff = a.games - b.games
      else if (sortBy === 'winRate') diff = a.winRate - b.winRate
      else if (sortBy === 'mmr') diff = (a.mmr ?? 0) - (b.mmr ?? 0)
      else if (sortBy === 'kda') diff = a.kda - b.kda
      else if (sortBy === 'avgDamage') diff = a.avgDamage - b.avgDamage
      else if (sortBy === 'lastPlayed') diff = a.lastPlayedAt - b.lastPlayedAt
      if (diff !== 0) return diff * dir
      return b.games - a.games
    })

    const total = rows.length
    const start = (page - 1) * pageSize
    const pageItems = rows.slice(start, start + pageSize)

    // Hydrate top 3 champions only for visible page rows (fast!)
    if (pageItems.length > 0) {
      const puuids = pageItems.map((p) => p.puuid)
      const ph = puuids.map(() => '?').join(',')
      const cSql =
        queueFilter === 'all'
          ? `SELECT puuid, champion_id, COUNT(*) AS cnt
             FROM match_participants
             WHERE puuid IN (${ph}) AND champion_id > 0
             GROUP BY puuid, champion_id
             ORDER BY puuid, cnt DESC`
          : `SELECT puuid, champion_id, COUNT(*) AS cnt
             FROM match_participants
             WHERE puuid IN (${ph}) AND queue_category = ? AND champion_id > 0
             GROUP BY puuid, champion_id
             ORDER BY puuid, cnt DESC`
      const cStmt = db.prepare(cSql)
      cStmt.bind(queueFilter === 'all' ? puuids : [...puuids, queueFilter])
      const champMap = new Map<string, number[]>()
      while (cStmt.step()) {
        const r = cStmt.getAsObject()
        const id = String(r.puuid)
        const arr = champMap.get(id) ?? []
        if (arr.length < 3) {
          arr.push(Number(r.champion_id))
          champMap.set(id, arr)
        }
      }
      cStmt.free()
      for (const item of pageItems) {
        item.topChampions = champMap.get(item.puuid) ?? []
      }
    }

    return { items: pageItems, total, page, pageSize }
  }

  public getChampionStatsByScope(
    scope: 'self' | 'all',
    trackedPuuid: string | null,
    queueFilter: QueueFilter = 'all'
  ): LocalChampionStat[] {
    const db = this.ensureDb()
    const targetPuuid = scope === 'self' ? this.resolveTargetPuuid(trackedPuuid) : null
    if (scope === 'self' && !targetPuuid) return []

    const where: string[] = ['champion_id > 0']
    const bind: Array<string | number> = []
    if (targetPuuid) {
      where.push('puuid = ?')
      bind.push(targetPuuid)
    }
    if (queueFilter !== 'all') {
      where.push('queue_category = ?')
      bind.push(queueFilter)
    }

    const stmt = db.prepare(
      `SELECT champion_id, COUNT(*) AS games, SUM(win) AS wins,
              AVG(kills) AS avg_kills, AVG(deaths) AS avg_deaths, AVG(assists) AS avg_assists,
              SUM(kills) AS sum_kills, SUM(deaths) AS sum_deaths, SUM(assists) AS sum_assists,
              AVG(total_damage) AS avg_damage, AVG(gold_earned) AS avg_gold, AVG(cs) AS avg_cs
       FROM match_participants
       WHERE ${where.join(' AND ')}
       GROUP BY champion_id
       ORDER BY games DESC, wins DESC`
    )
    if (bind.length > 0) stmt.bind(bind)

    const results: LocalChampionStat[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const games = Number(row.games ?? 0)
      const wins = Number(row.wins ?? 0)
      const sumKills = Number(row.sum_kills ?? 0)
      const sumDeaths = Number(row.sum_deaths ?? 0)
      const sumAssists = Number(row.sum_assists ?? 0)

      results.push({
        championId: Number(row.champion_id),
        games,
        wins,
        losses: games - wins,
        winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0,
        avgKills: Number(Number(row.avg_kills ?? 0).toFixed(1)),
        avgDeaths: Number(Number(row.avg_deaths ?? 0).toFixed(1)),
        avgAssists: Number(Number(row.avg_assists ?? 0).toFixed(1)),
        kda: Number(((sumKills + sumAssists) / Math.max(1, sumDeaths)).toFixed(2)),
        avgDamage: Math.round(Number(row.avg_damage ?? 0)),
        avgGold: Math.round(Number(row.avg_gold ?? 0)),
        avgCs: Math.round(Number(row.avg_cs ?? 0))
      })
    }
    stmt.free()
    return results
  }

  public getFullAugmentStats(
    scope: 'self' | 'all',
    trackedPuuid: string | null,
    queueFilter: QueueFilter = 'all'
  ): DbAugmentFullStat[] {
    const db = this.ensureDb()
    const targetPuuid = scope === 'self' ? this.resolveTargetPuuid(trackedPuuid) : null
    if (scope === 'self' && !targetPuuid) return []

    const where: string[] = ["augments_json != '[]'"]
    const bind: Array<string | number> = []
    if (targetPuuid) {
      where.push('puuid = ?')
      bind.push(targetPuuid)
    }
    if (queueFilter !== 'all') {
      where.push('queue_category = ?')
      bind.push(queueFilter)
    }

    const stmt = db.prepare(
      `SELECT augments_json, win, total_damage, champion_id
       FROM match_participants
       WHERE ${where.join(' AND ')}`
    )
    if (bind.length > 0) stmt.bind(bind)

    const map = new Map<
      number,
      { games: number; wins: number; totalDamage: number; champCounts: Map<number, number> }
    >()

    while (stmt.step()) {
      const r = stmt.getAsObject()
      const win = Number(r.win ?? 0) === 1
      const dmg = Number(r.total_damage ?? 0)
      const champId = Number(r.champion_id ?? 0)
      try {
        const list = JSON.parse(String(r.augments_json ?? '[]')) as number[]
        for (const augId of list) {
          if (!augId) continue
          let entry = map.get(augId)
          if (!entry) {
            entry = { games: 0, wins: 0, totalDamage: 0, champCounts: new Map() }
            map.set(augId, entry)
          }
          entry.games += 1
          if (win) entry.wins += 1
          entry.totalDamage += dmg
          if (champId > 0) {
            entry.champCounts.set(champId, (entry.champCounts.get(champId) ?? 0) + 1)
          }
        }
      } catch {
        // ignore
      }
    }
    stmt.free()

    return Array.from(map.entries())
      .map(([augmentId, s]) => ({
        augmentId,
        games: s.games,
        wins: s.wins,
        winRate: s.games > 0 ? Number(((s.wins / s.games) * 100).toFixed(1)) : 0,
        avgDamage: s.games > 0 ? Math.round(s.totalDamage / s.games) : 0,
        topChampions: Array.from(s.champCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([cid]) => cid)
      }))
      .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
  }

  private scalarCount(sql: string): number {
    const db = this.ensureDb()
    const stmt = db.prepare(sql)
    let value = 0
    if (stmt.step()) {
      value = Number(stmt.getAsObject().c ?? 0)
    }
    stmt.free()
    return value
  }
}
