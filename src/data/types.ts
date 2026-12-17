// Shared domain model for PropPulse. The PHP API (/api/*.php) returns exactly these shapes,
// whether it is serving mock data (USE_MOCK_DATA = true) or rows from MySQL.

export type Sport = 'NFL' | 'NBA' | 'MLB' | 'NHL' | 'EPL' | 'UFC';

export type NflStat = 'pass_yds' | 'pass_tds' | 'rush_yds' | 'rec_yds' | 'receptions' | 'tds' | 'rush_rec_yds' | 'pass_rush_yds';
export type NbaStat =
  | 'pts' | 'reb' | 'ast' | 'threes' | 'pra' | 'pts_reb' | 'pts_ast' | 'reb_ast'
  | 'stl' | 'blk' | 'stocks' | 'tov' | 'dbl_dbl' | 'trp_dbl';
export type MlbStat = 'total_bases' | 'hits' | 'rbis' | 'strikeouts' | 'outs' | 'hits_allowed';
export type NhlStat = 'sog' | 'points' | 'nhl_ast';
export type EplStat = 'sot' | 'shots' | 'goals';
export type UfcStat = 'sig_strikes' | 'takedowns';
export type StatKey = NflStat | NbaStat | MlbStat | NhlStat | EplStat | UfcStat;

export type Side = 'over' | 'under';

export type BookKey = 'fanduel' | 'draftkings' | 'betmgm' | 'fanatics' | 'caesars' | 'bet365' | 'pinnacle';

export interface MarketDef {
  key: StatKey;
  sport: Sport;
  label: string; // "Receiving Yards"
  short: string; // "Rec Yds"
  step: number; // slider / stepper increment
}

export interface SplitDef {
  id: string; // "wo-chase", "wo-keydef"
  label: string; // "W/O Ja'Marr Chase"
  kind: 'teammate' | 'defender';
  /** Player id of the absent teammate when that teammate is tracked in the dataset. */
  teammateId?: string | null;
}

export interface NextGame {
  opponent: string; // team abbreviation
  home: boolean;
  startsAt: string; // ISO-8601 with offset
  label: string; // "THU 7:00 PM"
  /** Full opponent name when the abbreviation isn't a team (UFC fighters). */
  opponentName?: string;
  /** Event name, e.g. "UFC 324" or "Opening Day". */
  event?: string;
  /** Provider (PropLine) event id of this game, when known — used for live leg tracking. */
  eventId?: string;
}

export interface Player {
  id: string;
  sport: Sport;
  name: string;
  firstName: string;
  lastName: string;
  team: string;
  teamName: string;
  position: string;
  jersey: number;
  height: string; // 6'4"
  weight: number; // lbs
  status: 'Active' | 'Questionable' | 'Doubtful' | 'Out';
  /** The injury report entry behind `status` (live data; null / absent when he is not on it). */
  injury?: PlayerInjury | null;
  teamColor: string;
  teamColorAlt: string;
  markets: StatKey[];
  splits: SplitDef[];
  nextGame: NextGame;
}

/** One injury report line (PropLine /injuries: ESPN, the NBA's official report, or FPL for the EPL). */
export interface PlayerInjury {
  /** The report's own wording: "Questionable", "15-Day-IL", "Doubtful (25%)", "Probable"… */
  label: string;
  /** Injury and body part, e.g. "Ankle · left". */
  note: string | null;
  /** Expected return date (YYYY-MM-DD) when the report gives one. */
  returns: string | null;
  /** Since when the current status holds (ISO). */
  since: string | null;
  source: string | null;
}

export interface GameLog {
  id: string;
  playerId: string;
  date: string; // YYYY-MM-DD
  season: number;
  /** The player's team in that game (live data; demo logs fall back to his current team). */
  team?: string;
  opponent: string;
  home: boolean;
  result: string; // "W 27-20"
  minutes: number | null; // NBA / NHL (TOI) / EPL / UFC (fight time)
  snaps: number | null; // NFL snaps · MLB plate appearances (hitters) or pitches (pitchers)
  snapPct: number | null; // NFL
  stats: Partial<Record<StatKey, number>>;
  /** Split ids active in this game, e.g. ["wo-chase", "wo-keydef"]. */
  absences: string[];
}

export interface BookOdds {
  book: BookKey;
  line: number;
  over: number; // American odds
  under: number;
}

export interface LinePoint {
  t: string; // ISO timestamp
  line: number;
  over: number;
  under: number;
}

export interface PropLine {
  id: string;
  /** Provider event id (live data only). */
  eventId?: string;
  playerId: string;
  market: StatKey;
  line: number; // current consensus line
  openLine: number;
  books: BookOdds[];
  movement: LinePoint[];
  /** When the newest price in `books` was captured (ISO-8601). */
  updatedAt: string;
  /**
   * Live data only: books whose quote was dropped (it stopped refreshing — the book pulled the
   * prop — or had an impossible price). They are not in `books` and never feed any number.
   */
  pulledBooks?: BookKey[];
  /** Live data only: the game's start (server schedule, ISO-8601). */
  startsAt?: string;
  /**
   * Live data only. team-mismatch: the player's team is not in the game this prop is priced for.
   * started: the game is on, lines are closed (no new picks). history-incomplete: the player's
   * recent games are missing from the box scores, so hit rates / Edge are not reliable.
   */
  warnings?: PropWarning[];
}

export type PropWarning = 'team-mismatch' | 'started' | 'history-incomplete';

export interface DefenseRanking {
  sport: Sport;
  team: string;
  position: string;
  /** 1 = stingiest defense vs. this position/stat, N (32 NFL / 30 NBA) = softest. */
  ranks: Partial<Record<StatKey, number>>;
}

export interface CorrelationLeg {
  playerId: string;
  market: StatKey;
  side: Side;
}

export interface CorrelationPair {
  id: string;
  label: string; // "QB Passing Yds + WR1 Receiving Yds"
  note: string;
  legs: [CorrelationLeg, CorrelationLeg];
}

export interface Dataset {
  /** Newest odds snapshot in the dataset (ISO-8601), or null when nothing has been synced yet. */
  generatedAt: string | null;
  source: 'mock' | 'mysql';
  players: Player[];
  logs: GameLog[];
  props: PropLine[];
  defense: DefenseRanking[];
  correlations: CorrelationPair[];
}

export interface SlipLeg {
  id: string; // `${playerId}:${market}:${side}`
  playerId: string;
  market: StatKey;
  side: Side;
  /**
   * A sportsbook line: over wins above it, under below it, and an exact landing on a whole-number
   * line pushes. A custom leg (`custom`) is "≥ / <": over wins at or above it and nothing pushes.
   */
  line: number;
  /** American odds. Null on a custom leg until you type the price your book shows. */
  odds: number | null;
  /** Null on a custom leg: it is your own threshold, not a posted sportsbook price. */
  book: BookKey | null;
  /** Added from a Player Lab research threshold rather than a sportsbook price. */
  custom?: boolean;
  /** The game this leg is for (provider event id + start), filled in when the leg is added. */
  eventId?: string;
  startsAt?: string;
}

// ------------------------------------------------------------------------------- data status
/** One upstream data provider as reported by /api/status.php (never includes credentials). */
export interface ProviderStatus {
  key: string; // "oddsapi" | "sportsdataio" | "propline" | "demo"
  label: string;
  role: string; // "Odds & line movement", "Box scores", …
  /** integrated: code + credentials present · not-configured: code present, no credentials · awaiting-docs: no verified integration yet */
  state: 'integrated' | 'not-configured' | 'awaiting-docs' | 'demo';
  lastSuccessAt: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  note?: string;
}

export interface DataQualityIssue {
  code: string;
  severity: 'error' | 'warn' | 'info';
  sport: Sport | null;
  count: number;
  title: string;
}

export interface ApiStatus {
  ok: boolean;
  mode: 'mock' | 'mysql';
  latestSnapshotAt: string | null;
  oddsStaleMinutes: number;
  providers: ProviderStatus[];
  /** Live mode: the server's data-reliability audit (api/lib/data-quality.php). Null in demo mode. */
  dataQuality?: { checkedAt: string; level: 'ok' | 'warn' | 'error' | 'unknown'; issues: DataQualityIssue[] } | null;
}

export interface PickRecord {
  id: string;
  createdAt: string;
  playerId: string;
  playerName: string;
  sport: Sport;
  team: string;
  opponent: string;
  market: StatKey;
  side: Side;
  line: number;
  odds: number | null;
  book: BookKey | null;
  /** Game start, when known. */
  gameAt: string | null;
  stake: number | null; // units
  status: 'saved' | 'pending' | 'won' | 'lost' | 'push' | 'void';
  settledAt: string | null;
  note: string;
  /** Whether the price was captured from demo (simulated) data. */
  demo: boolean;
  /** The game's provider event id, when known — lets the app settle the pick from the box score. */
  eventId?: string | null;
  /** True when the status was set from the final box score (the user can still change it). */
  autoSettled?: boolean;
  /** A Player Lab "≥ / <" threshold rather than a sportsbook line: decided at it, never a push. */
  custom?: boolean;
  /** Saved after the game started (historical log): kept, but never counted in the record. */
  late?: boolean;
}

// ------------------------------------------------------------------------------- games tab
/** One book's quote for one side of a game line (api/get-games.php). */
export interface GameLineQuote {
  book: BookKey;
  market: 'h2h' | 'spreads' | 'totals';
  side: 'home' | 'away' | 'draw' | 'over' | 'under';
  /** Spread / total; null for the moneyline. */
  point: number | null;
  price: number;
  openPoint: number | null;
  openPrice: number;
}

export interface Game {
  sport: Sport;
  eventId: string;
  home: string;
  away: string;
  homeAbbr: string;
  awayAbbr: string;
  startsAt: string;
  /** upcoming | in_progress | final | postponed | cancelled | … */
  status: string;
  homeScore: number | null;
  awayScore: number | null;
  /** While live: PropLine's period ("Q3", "P2", "OT") and time left in it ("6:02"); null otherwise. */
  period?: string | null;
  clock?: string | null;
  /** Last score update. */
  scoresAt?: string | null;
  /** Last time the odds feed listed the game (its lines are as of then). */
  linesAt: string | null;
  lines: GameLineQuote[];
  /** Each team's last 10 finals, newest first. */
  form?: { home: TeamResult[]; away: TeamResult[] };
  /** The two teams' last meetings, newest first. */
  h2h?: { date: string; home: string; away: string; homeScore: number; awayScore: number }[];
}

/** One past final from a team's side. */
export interface TeamResult {
  date: string;
  /** Opponent code (or name when we have no code). */
  opp: string;
  home: boolean;
  /** Points / goals / runs for and against. */
  pf: number;
  pa: number;
  /** The team's own closing spread and the closing total, when we stored that game's lines. */
  spread: number | null;
  total: number | null;
}

// ------------------------------------------------------------------------------- named parlays
/** A leg's result. A parlay's status adds open (no game started) and pending (in play). */
export type LegResult = 'pending' | 'won' | 'lost' | 'push' | 'void';
export type ParlayStatus = 'open' | LegResult;

/** One leg of a saved parlay (api/parlays.php): a player's prop in one game. */
/** A stored pre-game prediction, for the leg's own side. */
export interface LegPrediction {
  modelVersion: string;
  capturedAt: string;
  probability: number | null;
  /** Market anchor used: pinnacle (no-vig) or best_price. */
  anchor: string | null;
  edgeScore: number | null;
  edgeLabel: string | null;
}

export interface ParlayLeg {
  id: number;
  playerId: string;
  playerName: string;
  sport: Sport;
  team: string;
  opponent: string;
  market: StatKey;
  side: Side;
  line: number;
  odds: number | null;
  book: BookKey | null;
  /** Your own Player Lab threshold (≥ / <): no push. */
  custom: boolean;
  eventId: string | null;
  startsAt: string | null;
  demo: boolean;
  result: LegResult;
  /** auto = settled from the final box score; manual = set by you (never overwritten). */
  resultSource: 'auto' | 'manual' | null;
  /** Auto results: box_score (PropLine's final) or game_log (a verified game log, when the box score never came). */
  settleBasis?: 'box_score' | 'game_log' | null;
  /** Why a started leg is still pending: awaiting_box_score (no final box score 24 h after the start). */
  settleNote?: 'awaiting_box_score' | null;
  /** Logged after the game started (historical): kept, but never counted in the record. */
  late?: boolean;
  /** The pre-game prediction frozen for this leg (server predictions table), if any. */
  predictionId?: number | null;
  /** That prediction exactly as captured: never recalculated with a later model. */
  prediction?: LegPrediction | null;
  /** The player's stat: live while the game is on, final once settled. */
  value: number | null;
  settledAt: string | null;
  game: { status: string; homeTeam: string; awayTeam: string; homeScore: number | null; awayScore: number | null } | null;
}

export interface Parlay {
  id: number;
  name: string;
  status: ParlayStatus;
  legsTotal: number;
  legsResolved: number;
  /** Has a leg captured from demo data: never counted in the record. */
  demo: boolean;
  createdAt: string;
  settledAt: string | null;
  legs: ParlayLeg[];
}

/** The parlay record: every parlay counts once, however many legs it has. */
export interface ParlayStats {
  total: number;
  open: number;
  pending: number;
  won: number;
  lost: number;
  push: number;
  void: number;
  winRate: number | null;
  legs: { total: number; won: number; lost: number; push: number; void: number; pending: number; hitRate: number | null };
  demoExcluded: number;
}

/** A leg as sent to api/parlay-save.php. */
export interface NewParlayLeg {
  playerId: string;
  playerName: string;
  sport: Sport;
  team: string;
  opponent: string;
  market: StatKey;
  side: Side;
  line: number;
  odds: number | null;
  book: BookKey | null;
  custom: boolean;
  eventId: string | null;
  startsAt: string | null;
  demo: boolean;
}
