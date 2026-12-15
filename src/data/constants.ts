import type { BookKey, GameLog, MarketDef, Sport, StatKey } from './types';

/**
 * Markets by league. `step` drives the threshold slider / stepper: 5 for yardage-style props
 * (and significant strikes), 0.5 for low-count props.
 */
export const MARKETS: Record<StatKey, MarketDef> = {
  // NFL
  pass_yds: { key: 'pass_yds', sport: 'NFL', label: 'Passing Yards', short: 'Pass Yds', step: 5 },
  pass_tds: { key: 'pass_tds', sport: 'NFL', label: 'Passing TDs', short: 'Pass TDs', step: 0.5 },
  rush_yds: { key: 'rush_yds', sport: 'NFL', label: 'Rushing Yards', short: 'Rush Yds', step: 5 },
  rec_yds: { key: 'rec_yds', sport: 'NFL', label: 'Receiving Yards', short: 'Rec Yds', step: 5 },
  receptions: { key: 'receptions', sport: 'NFL', label: 'Receptions', short: 'Rec', step: 0.5 },
  tds: { key: 'tds', sport: 'NFL', label: 'Anytime TDs', short: 'ATDs', step: 0.5 },
  rush_rec_yds: { key: 'rush_rec_yds', sport: 'NFL', label: 'Rushing + Receiving Yards', short: 'Rush+Rec Yds', step: 5 },
  pass_rush_yds: { key: 'pass_rush_yds', sport: 'NFL', label: 'Passing + Rushing Yards', short: 'Pass+Rush Yds', step: 5 },
  // NBA
  pts: { key: 'pts', sport: 'NBA', label: 'Points', short: 'Pts', step: 0.5 },
  reb: { key: 'reb', sport: 'NBA', label: 'Rebounds', short: 'Reb', step: 0.5 },
  ast: { key: 'ast', sport: 'NBA', label: 'Assists', short: 'Ast', step: 0.5 },
  threes: { key: 'threes', sport: 'NBA', label: '3-Pointers Made', short: '3PM', step: 0.5 },
  pra: { key: 'pra', sport: 'NBA', label: 'Pts + Reb + Ast', short: 'PRA', step: 0.5 },
  pts_reb: { key: 'pts_reb', sport: 'NBA', label: 'Points + Rebounds', short: 'P+R', step: 0.5 },
  pts_ast: { key: 'pts_ast', sport: 'NBA', label: 'Points + Assists', short: 'P+A', step: 0.5 },
  reb_ast: { key: 'reb_ast', sport: 'NBA', label: 'Rebounds + Assists', short: 'R+A', step: 0.5 },
  stl: { key: 'stl', sport: 'NBA', label: 'Steals', short: 'Stl', step: 0.5 },
  blk: { key: 'blk', sport: 'NBA', label: 'Blocks', short: 'Blk', step: 0.5 },
  stocks: { key: 'stocks', sport: 'NBA', label: 'Steals + Blocks', short: 'Stl+Blk', step: 0.5 },
  tov: { key: 'tov', sport: 'NBA', label: 'Turnovers', short: 'TO', step: 0.5 },
  dbl_dbl: { key: 'dbl_dbl', sport: 'NBA', label: 'Double-Double', short: 'Dbl-Dbl', step: 0.5 },
  trp_dbl: { key: 'trp_dbl', sport: 'NBA', label: 'Triple-Double', short: 'Trp-Dbl', step: 0.5 },
  // MLB
  total_bases: { key: 'total_bases', sport: 'MLB', label: 'Total Bases', short: 'TB', step: 0.5 },
  hits: { key: 'hits', sport: 'MLB', label: 'Hits', short: 'Hits', step: 0.5 },
  rbis: { key: 'rbis', sport: 'MLB', label: 'RBIs', short: 'RBI', step: 0.5 },
  strikeouts: { key: 'strikeouts', sport: 'MLB', label: 'Strikeouts', short: 'Ks', step: 0.5 },
  outs: { key: 'outs', sport: 'MLB', label: 'Pitching Outs', short: 'Outs', step: 0.5 },
  hits_allowed: { key: 'hits_allowed', sport: 'MLB', label: 'Hits Allowed', short: 'H Allowed', step: 0.5 },
  // NHL
  sog: { key: 'sog', sport: 'NHL', label: 'Shots on Goal', short: 'SOG', step: 0.5 },
  points: { key: 'points', sport: 'NHL', label: 'Points', short: 'Pts', step: 0.5 },
  nhl_ast: { key: 'nhl_ast', sport: 'NHL', label: 'Assists', short: 'Ast', step: 0.5 },
  // EPL
  sot: { key: 'sot', sport: 'EPL', label: 'Shots on Target', short: 'SOT', step: 0.5 },
  shots: { key: 'shots', sport: 'EPL', label: 'Total Shots', short: 'Shots', step: 0.5 },
  goals: { key: 'goals', sport: 'EPL', label: 'Goals', short: 'Goals', step: 0.5 },
  // UFC
  sig_strikes: { key: 'sig_strikes', sport: 'UFC', label: 'Significant Strikes', short: 'Sig Str', step: 5 },
  takedowns: { key: 'takedowns', sport: 'UFC', label: 'Takedowns', short: 'Takedowns', step: 0.5 },
};

export const LEAGUES: { key: Sport; label: string; emoji: string; color: string; full: string }[] = [
  { key: 'NFL', label: 'NFL', emoji: '🏈', color: '#9DB8FF', full: 'Football' },
  { key: 'NBA', label: 'NBA', emoji: '🏀', color: '#F6A564', full: 'Basketball' },
  { key: 'MLB', label: 'MLB', emoji: '⚾', color: '#7DD3FC', full: 'Baseball' },
  { key: 'NHL', label: 'NHL', emoji: '🏒', color: '#C4B5FD', full: 'Hockey' },
  { key: 'EPL', label: 'EPL', emoji: '⚽', color: '#86EFAC', full: 'Soccer' },
  { key: 'UFC', label: 'UFC', emoji: '🥊', color: '#FDA4AF', full: 'MMA' },
];
export const LEAGUE_META = Object.fromEntries(LEAGUES.map((l) => [l.key, l])) as Record<Sport, (typeof LEAGUES)[number]>;

export const SPORT_STATS: Record<Sport, StatKey[]> = {
  NFL: ['pass_yds', 'pass_tds', 'rush_yds', 'rec_yds', 'receptions', 'tds', 'rush_rec_yds', 'pass_rush_yds'],
  NBA: ['pts', 'reb', 'ast', 'threes', 'pra', 'pts_reb', 'pts_ast', 'reb_ast', 'stl', 'blk', 'stocks', 'tov', 'dbl_dbl', 'trp_dbl'],
  MLB: ['total_bases', 'hits', 'rbis', 'strikeouts', 'outs', 'hits_allowed'],
  NHL: ['sog', 'points', 'nhl_ast'],
  EPL: ['sot', 'shots', 'goals'],
  UFC: ['sig_strikes', 'takedowns'],
};

/** Positions used for defense-vs-position matchup ranks. */
export const SPORT_POSITIONS: Record<Sport, string[]> = {
  NFL: ['QB', 'RB', 'WR', 'TE'],
  NBA: ['PG', 'SG', 'SF', 'PF', 'C'],
  MLB: ['SP', 'OF', 'DH'],
  NHL: ['C', 'W', 'D'],
  EPL: ['FWD', 'MID', 'DEF'],
  UFC: ['LW', 'WW', 'LHW'],
};

/** Label of the always-present "key opponent absence" split per league. */
export const KEY_SPLIT_LABEL: Record<Sport, string> = {
  NFL: 'W/O Key Defender',
  NBA: 'W/O Key Defender',
  MLB: 'vs Bullpen Game',
  NHL: 'vs Backup Goalie',
  EPL: 'W/O Key Defender',
  UFC: '5-Round Fights',
};

export const BOOKS: Record<BookKey, { name: string; abbr: string; sharp?: boolean }> = {
  fanduel: { name: 'FanDuel', abbr: 'FD' },
  draftkings: { name: 'DraftKings', abbr: 'DK' },
  betmgm: { name: 'BetMGM', abbr: 'MGM' },
  fanatics: { name: 'Fanatics', abbr: 'FAN' },
  caesars: { name: 'Caesars', abbr: 'CZR' },
  bet365: { name: 'bet365', abbr: '365' },
  pinnacle: { name: 'Pinnacle', abbr: 'PIN', sharp: true },
};

export const BOOK_ORDER: BookKey[] = ['fanduel', 'draftkings', 'betmgm', 'fanatics', 'caesars', 'bet365', 'pinnacle'];

export const NFL_TEAMS = [
  'ARI', 'ATL', 'BAL', 'BUF', 'CAR', 'CHI', 'CIN', 'CLE', 'DAL', 'DEN', 'DET', 'GB', 'HOU', 'IND', 'JAX', 'KC',
  'LAC', 'LAR', 'LV', 'MIA', 'MIN', 'NE', 'NO', 'NYG', 'NYJ', 'PHI', 'PIT', 'SEA', 'SF', 'TB', 'TEN', 'WAS',
];

export const NBA_TEAMS = [
  'ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE', 'DAL', 'DEN', 'DET', 'GSW', 'HOU', 'IND', 'LAC', 'LAL', 'MEM', 'MIA',
  'MIL', 'MIN', 'NOP', 'NYK', 'OKC', 'ORL', 'PHI', 'PHX', 'POR', 'SAC', 'SAS', 'TOR', 'UTA', 'WAS',
];

export const MLB_TEAMS = [
  'ARI', 'ATH', 'ATL', 'BAL', 'BOS', 'CHC', 'CWS', 'CIN', 'CLE', 'COL', 'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA',
  'MIL', 'MIN', 'NYM', 'NYY', 'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH',
];

export const NHL_TEAMS = [
  'ANA', 'BOS', 'BUF', 'CAR', 'CBJ', 'CGY', 'CHI', 'COL', 'DAL', 'DET', 'EDM', 'FLA', 'LAK', 'MIN', 'MTL', 'NJD',
  'NSH', 'NYI', 'NYR', 'OTT', 'PHI', 'PIT', 'SEA', 'SJS', 'STL', 'TBL', 'TOR', 'UTA', 'VAN', 'VGK', 'WPG', 'WSH',
];

export const EPL_TEAMS = [
  'ARS', 'AVL', 'BOU', 'BRE', 'BHA', 'BUR', 'CHE', 'CRY', 'EVE', 'FUL', 'LEE', 'LIV', 'MCI', 'MUN', 'NEW', 'NFO',
  'SUN', 'TOT', 'WHU', 'WOL',
];

/** UFC "teams" are opponents: a pool of fighters keyed by 3-letter code. */
export const UFC_FIGHTERS: Record<string, string> = {
  OLI: 'Charles Oliveira', VOL: 'Alexander Volkanovski', HOL: 'Max Holloway', POI: 'Dustin Poirier',
  GAE: 'Justin Gaethje', TSA: 'Arman Tsarukyan', EDW: 'Leon Edwards', USM: 'Kamaru Usman',
  MUH: 'Belal Muhammad', DDM: 'Jack Della Maddalena', ANK: 'Magomed Ankalaev', PRO: 'Jiri Prochazka',
  HIL: 'Jamahal Hill', ADE: 'Israel Adesanya', STR: 'Sean Strickland', BLA: 'Jan Blachowicz',
  RAK: 'Volkan Oezdemir', DUP: 'Dricus du Plessis',
};
export const UFC_TEAMS = Object.keys(UFC_FIGHTERS);

export const SPORT_TEAMS: Record<Sport, string[]> = {
  NFL: NFL_TEAMS,
  NBA: NBA_TEAMS,
  MLB: MLB_TEAMS,
  NHL: NHL_TEAMS,
  EPL: EPL_TEAMS,
  UFC: UFC_TEAMS,
};

export const TEAM_COUNT: Record<Sport, number> = {
  NFL: NFL_TEAMS.length,
  NBA: NBA_TEAMS.length,
  MLB: MLB_TEAMS.length,
  NHL: NHL_TEAMS.length,
  EPL: EPL_TEAMS.length,
  UFC: UFC_TEAMS.length,
};

/** Workload label for a game log (tooltip): snaps, minutes, TOI, PA / pitches, fight time. */
export const usageLabel = (sport: Sport, position: string, log: Pick<GameLog, 'minutes' | 'snaps' | 'snapPct'>): string => {
  const min = (log.minutes ?? 0).toFixed(1).replace(/\.0$/, '');
  switch (sport) {
    case 'NFL':
      return `${log.snaps ?? 0} snaps · ${log.snapPct ?? 0}%`;
    case 'MLB':
      return position === 'SP' ? `${log.snaps ?? 0} pitches` : `${log.snaps ?? 0} PA`;
    case 'NHL':
      return `${min} TOI`;
    case 'UFC':
      return `${min} min fight`;
    default:
      return `${min} min`;
  }
};

export const ordinal = (n: number): string => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
