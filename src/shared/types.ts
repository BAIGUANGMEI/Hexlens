export type QueueFilter = 'all' | 'hex-aram' | 'arena' | 'aram' | 'ranked' | 'other'

export type AugmentRarity = 'silver' | 'gold' | 'prismatic' | 'unknown'

export type UiDensity = 'comfortable' | 'compact'

export interface WindowBounds {
  width: number
  height: number
  x?: number
  y?: number
  isMaximized?: boolean
}

export interface ChampSnipeConfig {
  enabled: boolean
  championIds: number[]
  autoLock: boolean
  benchSnipe: boolean
  disableAfterSuccess: boolean
}

export interface ChampSnipeResultEvent {
  championId: number
  championName: string
  mode: 'pick' | 'lock' | 'bench'
  timestamp: number
}

export interface AppSettings {
  autoAccept: boolean
  autoSwitchChampSelect: boolean
  minimizeToTray: boolean
  globalShortcut: string
  overlayShortcut: string
  autoOverlay: boolean
  density: UiDensity
  windowBounds?: WindowBounds
  champSnipe?: ChampSnipeConfig
}

export interface LcuConnectionState {
  connected: boolean
  port: number | null
  gameflowPhase: string
  error: string | null
  lastCheckedAt: number
}

export interface SummonerProfile {
  puuid: string
  summonerId?: number
  gameName: string
  tagLine: string
  displayName: string
  profileIconId: number
  summonerLevel: number
  rankedSolo?: RankedTierInfo | null
  rankedFlex?: RankedTierInfo | null
}

export interface RankedTierInfo {
  queueType: string
  tier: string
  division: string
  leaguePoints: number
  wins: number
  losses: number
}

export interface ParticipantRecord {
  puuid: string
  summonerId?: number
  gameName: string
  tagLine: string
  teamId: number
  championId: number
  spell1Id: number
  spell2Id: number
  win: boolean
  kills: number
  deaths: number
  assists: number
  champLevel: number
  totalDamageDealtToChampions: number
  totalDamageTaken: number
  totalHeal: number
  goldEarned: number
  cs: number
  items: number[]
  augments: number[]
  placement?: number
  subteamPlacement?: number
  playerSubteamId?: number
  // Enriched performance metrics
  killParticipation?: number
  damageShare?: number
  damageTakenShare?: number
  perfScore?: number
  badge?: 'MVP' | 'SVP' | null
}

export interface MatchSummary {
  gameId: number
  queueId: number
  queueName: string
  queueCategory: Exclude<QueueFilter, 'all'>
  gameMode: string
  gameCreation: number
  gameDuration: number
  focusParticipant: ParticipantRecord
  participants: ParticipantRecord[]
  isDetailLoaded: boolean
  avgMmr?: number
  avgMmrTier?: string
}

export interface PlayerSearchResult {
  summoner: SummonerProfile
  matches: MatchSummary[]
  fromCache: boolean
  hasMore: boolean
  nextOffset: number
  mmr?: PlayerMmrProfile | null
}

export interface MatchPageResult {
  matches: MatchSummary[]
  fromCache: boolean
  hasMore: boolean
  nextOffset: number
}

export interface SyncProgressState {
  active: boolean
  page: number
  maxPages: number
  totalFetched: number
  newSaved: number
}

export interface PremadeTag {
  groupId: number
  label: string
  size: number
}

export interface LivePlayerAnalysis {
  cellId: number
  teamId: number
  puuid: string
  summonerId: number
  gameName: string
  tagLine: string
  profileIconId: number
  assignedPosition: string
  selectedChampionId: number
  championPickIntent: number
  isSelf: boolean
  recentGames: number
  recentWins: number
  winRate: number
  avgKda: number
  avgKills: number
  avgDeaths: number
  avgAssists: number
  recentForm: boolean[]
  recentGameIds: number[]
  premade?: PremadeTag | null
  mmr?: PlayerMmrProfile | null
  topChampions: Array<{
    championId: number
    games: number
    wins: number
    winRate: number
  }>
  tags: Array<{
    label: string
    tone: 'positive' | 'warning' | 'neutral' | 'gold'
  }>
  recentMatches: MatchSummary[]
}

export interface LiveSessionSnapshot {
  mode: 'idle' | 'champ-select' | 'in-progress'
  gameflowPhase: string
  queueId: number
  queueName: string
  allyTeam: LivePlayerAnalysis[]
  enemyTeam: LivePlayerAnalysis[]
  benchChampionIds: number[]
  compAdvice?: TeamCompAdvice | null
  updatedAt: number
}

export interface ChampionMeta {
  id: number
  key: string
  name: string
  title: string
  iconUrl: string
  tags?: string[]
  info?: {
    attack: number
    defense: number
    magic: number
  }
}

export interface CompIssueTag {
  label: string
  tone: 'good' | 'warn' | 'info'
}

export interface ChampionPickRecommendation {
  championId: number
  championName: string
  championIconUrl: string
  source: 'bench' | 'pool'
  tierNum: 1 | 2 | 3 | 4 | 5
  grade: AugmentTierGrade
  score: number
  reasons: string[]
  personalGames?: number
  personalWinRate?: number
}

export interface TeamCompAdvice {
  overallGrade: 'S' | 'A' | 'B' | 'C'
  adCount: number
  apCount: number
  frontlineCount: number
  marksmanCount: number
  supportCount: number
  pickedCount: number
  summary: string
  tags: CompIssueTag[]
  benchRecommendations: ChampionPickRecommendation[]
  poolRecommendations: ChampionPickRecommendation[]
  patch: string
}

export interface ItemMeta {
  id: number
  name: string
  plaintext: string
  description: string
  goldTotal: number
  iconUrl: string
}

export interface SpellMeta {
  id: number
  name: string
  description: string
  iconUrl: string
}

export interface AugmentMeta {
  id: number
  name: string
  description: string
  rarity: AugmentRarity
  iconUrl: string
}

export interface StaticMetadataBundle {
  version: string
  fetchedAt: number
  champions: Record<number, ChampionMeta>
  items: Record<number, ItemMeta>
  spells: Record<number, SpellMeta>
  augments: Record<number, AugmentMeta>
  profileIconBaseUrl: string
}

export interface LocalChampionStat {
  championId: number
  games: number
  wins: number
  losses: number
  winRate: number
  avgKills: number
  avgDeaths: number
  avgAssists: number
  kda: number
  avgDamage: number
  avgGold: number
  avgCs: number
}

export interface LocalAugmentStat {
  augmentId: number
  games: number
  wins: number
  winRate: number
}

export interface PartnerStat {
  puuid: string
  gameName: string
  tagLine: string
  games: number
  wins: number
  losses: number
  winRate: number
  lastPlayedAt: number
}

export interface TrendPoint {
  index: number
  gameId: number
  win: boolean
  rollingWinRate: number
  gameCreation: number
}

export interface TimeSlotStat {
  slotKey: 'morning' | 'afternoon' | 'evening' | 'late-night'
  label: string
  range: string
  games: number
  wins: number
  winRate: number
}

export interface ChampionDrilldown {
  championId: number
  games: number
  wins: number
  winRate: number
  items: Array<{
    itemId: number
    games: number
    wins: number
    winRate: number
  }>
  augments: LocalAugmentStat[]
  recentMatches: MatchSummary[]
}

export interface LocalAnalyticsSnapshot {
  dbPath: string
  totalCachedMatches: number
  totalCachedSummoners: number
  trackedSummoner: SummonerProfile | null
  totalTrackedGames: number
  totalTrackedWins: number
  overallWinRate: number
  modeBreakdown: Array<{
    category: Exclude<QueueFilter, 'all'>
    label: string
    games: number
    wins: number
    winRate: number
  }>
  championStats: LocalChampionStat[]
  augmentStats: LocalAugmentStat[]
  partnerStats: PartnerStat[]
  winRateTrend: TrendPoint[]
  timeSlotStats: TimeSlotStat[]
}

export interface RecentSearchItem {
  puuid: string
  gameName: string
  tagLine: string
  profileIconId: number
  summonerLevel: number
  updatedAt: number
  coGames?: number
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'downloading'
  | 'installing'
  | 'error'

export interface UpdateAssetInfo {
  name: string
  downloadUrl: string
  size: number
  kind: 'setup' | 'portable'
}

export interface UpdateState {
  phase: UpdatePhase
  currentVersion: string
  latestVersion: string | null
  releaseName: string | null
  releaseNotes: string | null
  releaseUrl: string | null
  publishedAt: string | null
  asset: UpdateAssetInfo | null
  progress: number
  downloadedBytes: number
  totalBytes: number
  downloadedFilePath: string | null
  error: string | null
  checkedAt: number | null
}

export type AugmentAdvisorMode = 'hex-aram' | 'arena'

export type AugmentTierGrade = 'S' | 'A' | 'B' | 'C' | 'D'

export interface ChampionAugmentRating {
  augmentId: number
  name: string
  description: string
  rarity: AugmentRarity
  iconUrl: string
  tierNum: 1 | 2 | 3 | 4 | 5
  grade: AugmentTierGrade
  gradeLabel: string
  avgPlacement?: number
  top4Rate?: number
  top1Rate?: number
  pickRate?: number
  sampleGames?: number
  personalGames?: number
  personalWinRate?: number
}

export interface ChampionAugmentGuide {
  championId: number
  championName: string
  championIconUrl: string
  mode: AugmentAdvisorMode
  patch: string
  updatedDate: string
  championTier: number | null
  augments: ChampionAugmentRating[]
  source: 'remote' | 'fallback'
}

export interface CardBadgeItem {
  augmentId: number
  name: string
  grade: AugmentTierGrade
  gradeLabel: string
  tierNum: 1 | 2 | 3 | 4 | 5
  rarity: AugmentRarity
  isBest: boolean
  xCenterRatio: number
  yRatio: number
  wRatio: number
  hRatio: number
  avgPlacement?: number
  personalGames?: number
  personalWinRate?: number
}

export interface OverlayHudPayload {
  visible: boolean
  championId: number | null
  championName: string
  mode: AugmentAdvisorMode
  badges: CardBadgeItem[]
  updatedAt: number
}

export interface OverlayWatcherStatus {
  running: boolean
  championId: number | null
  championName: string
  mode: AugmentAdvisorMode
  detectedCount: number
  lastScanMs: number
}

export type MmrConfidence = 'high' | 'medium' | 'low'

export interface PlayerMmrProfile {
  puuid: string
  gameName: string
  tagLine: string
  queueCategory: QueueFilter
  mmr: number
  uncertainty: number
  equivalentTier: string
  tierColor: string
  confidence: MmrConfidence
  games: number
  wins: number
  winRate: number
  lobbyAvgMmr: number
  rankAnchor: number | null
  percentile: number
  updatedAt: number
}

export interface MmrSystemSummary {
  queueCategory: QueueFilter
  totalPlayers: number
  totalMatchesUsed: number
  anchoredPlayers: number
  computeMs: number
  selfProfile: PlayerMmrProfile | null
  leaderboard: PlayerMmrProfile[]
  distribution: Array<{
    tierLabel: string
    minMmr: number
    count: number
  }>
}

export interface DbHighlightRecord {
  value: number
  gameId: number
  playerName: string
  championId: number
  gameCreation: number
}

export interface DbOverviewStats {
  dbPath: string
  dbSizeBytes: number
  totalMatches: number
  totalParticipantRows: number
  totalUniquePlayers: number
  totalAnchoredPlayers: number
  uniqueChampions: number
  uniqueAugments: number
  totalAugmentPicks: number
  earliestMatchAt: number | null
  latestMatchAt: number | null
  modeBreakdown: Array<{
    category: Exclude<QueueFilter, 'all'>
    label: string
    games: number
    wins: number
    winRate: number
    avgDuration: number
  }>
  highlights: {
    maxDamage: DbHighlightRecord | null
    maxKills: DbHighlightRecord | null
    longestMatch: {
      duration: number
      gameId: number
      queueName: string
      gameCreation: number
    } | null
    highestMmrMatch: {
      avgMmr: number
      tier: string
      gameId: number
      queueName: string
      gameCreation: number
    } | null
    maxWinStreak: number
  }
  partners: PartnerStat[]
  rivals: PartnerStat[]
}

export interface DbMatchQueryParams {
  queueFilter: QueueFilter
  search?: string
  resultFilter?: 'all' | 'win' | 'loss'
  onlySelf?: boolean
  sortBy?: 'newest' | 'oldest' | 'mmr' | 'duration'
  page: number
  pageSize: number
}

export interface DbMatchPage {
  items: MatchSummary[]
  total: number
  page: number
  pageSize: number
}

export interface DbPlayerRow {
  puuid: string
  gameName: string
  tagLine: string
  profileIconId: number
  rankedSoloText: string | null
  mmr: number | null
  mmrTier: string | null
  mmrColor: string | null
  games: number
  wins: number
  winRate: number
  kda: number
  avgKills: number
  avgDeaths: number
  avgAssists: number
  avgDamage: number
  topChampions: number[]
  allyGames: number
  allyWins: number
  enemyGames: number
  enemyWins: number
  lastPlayedAt: number
}

export interface DbPlayerQueryParams {
  queueFilter: QueueFilter
  search?: string
  minGames?: number
  relation?: 'all' | 'ally' | 'enemy'
  sortBy?: 'games' | 'winRate' | 'mmr' | 'kda' | 'avgDamage' | 'lastPlayed'
  sortDesc?: boolean
  page: number
  pageSize: number
}

export interface DbPlayerPage {
  items: DbPlayerRow[]
  total: number
  page: number
  pageSize: number
}

export interface DbAugmentFullStat extends LocalAugmentStat {
  avgDamage: number
  topChampions: number[]
}
