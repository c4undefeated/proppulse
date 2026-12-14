/**
 * Deterministic multi-sport mock dataset.
 *
 * Everything is generated from a fixed seed so the frontend (dev + static build) and the PHP
 * mock mode (dist/api/data/mock-data.json, emitted at build time from this same module) serve
 * identical numbers. Stats are simulated with a shared team-game "script" factor so same-game
 * correlations (QB yards ↔ WR yards) are real properties of the logs rather than hard-coded.
 */
import { BOOK_ORDER, MARKETS, NBA_TEAMS, NFL_TEAMS, SPORT_POSITIONS, SPORT_STATS } from './constants';
import type {
  BookOdds,
  CorrelationPair,
  Dataset,
  DefenseRanking,
  GameLog,
  LinePoint,
  NextGame,
  Player,
  PropLine,
  SplitDef,
  Sport,
  StatKey,
} from './types';

// ---------------------------------------------------------------------------------------------
// RNG helpers
// ---------------------------------------------------------------------------------------------
const hashString = (s: string): number => {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return (h >>> 0) || 1;
};

const mulberry32 = (seed: number) => () => {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const rngFor = (key: string) => mulberry32(hashString(`proppulse-2026:${key}`));

const gaussian = (rand: () => number): number => {
  let u = 0;
  let v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

const shuffle = <T,>(arr: T[], rand: () => number): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

// Standard normal CDF (Abramowitz–Stegun 7.1.26)
const normCdf = (x: number): number => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
};

const probToAmerican = (p: number): number => {
  const q = clamp(p, 0.05, 0.95);
  const raw = q >= 0.5 ? (-100 * q) / (1 - q) : (100 * (1 - q)) / q;
  // Books quote in 5-cent increments
  return Math.round(raw / 5) * 5 || (q >= 0.5 ? -100 : 100);
};

// ---------------------------------------------------------------------------------------------
// Static configuration
// ---------------------------------------------------------------------------------------------
const GENERATED_AT = '2026-12-14T08:00:00-05:00';
const SCHEDULE_LENGTH = 26; // team games simulated; each player keeps their latest 20 appearances
const LOGS_PER_PLAYER = 20;

interface TeamCfg {
  sport: Sport;
  team: string;
  teamName: string;
  color: string;
  alt: string;
  nextGame: NextGame;
  /** Schedule indices (0 = most recent) where the team faced its next opponent (H2H sample). */
  h2hIdx: number[];
  /** Teammates not modelled as full players whose absence still forms a split. */
  outside: { id: string; name: string; absentIdx: number[] }[];
}

interface MarketCfg {
  key: StatKey;
  mean: number;
  sd: number;
  line: number;
  open: number;
}

interface PlayerCfg {
  id: string;
  sport: Sport;
  team: string;
  first: string;
  last: string;
  position: string;
  jersey: number;
  height: string;
  weight: number;
  status: Player['status'];
  absentIdx: number[];
  markets: MarketCfg[];
  /** split teammate id (player id or outside id) -> additive effect on per-market means */
  splits: { teammate: string; effects: Partial<Record<StatKey, number>> }[];
  keyDefBoost: number; // fractional boost when the opponent's key defender is out
  usage: number; // minutes (NBA) or snap % (NFL) baseline
}

const TEAMS: TeamCfg[] = [
  {
    sport: 'NFL', team: 'CIN', teamName: 'Cincinnati Bengals', color: '#FB4F14', alt: '#000000',
    nextGame: { opponent: 'DET', home: true, startsAt: '2026-12-17T19:00:00-05:00', label: 'THU 7:00 PM' },
    h2hIdx: [6, 18], outside: [],
  },
  {
    sport: 'NFL', team: 'MIN', teamName: 'Minnesota Vikings', color: '#4F2683', alt: '#FFC62F',
    nextGame: { opponent: 'GB', home: true, startsAt: '2026-12-20T13:00:00-05:00', label: 'SUN 1:00 PM' },
    h2hIdx: [3, 12, 16],
    outside: [{ id: 'addison', name: 'Jordan Addison', absentIdx: [1, 6, 12, 17] }],
  },
  {
    sport: 'NFL', team: 'SF', teamName: 'San Francisco 49ers', color: '#AA0000', alt: '#B3995D',
    nextGame: { opponent: 'SEA', home: false, startsAt: '2026-12-20T16:25:00-05:00', label: 'SUN 4:25 PM' },
    h2hIdx: [5, 14, 19],
    outside: [
      { id: 'twilliams', name: 'Trent Williams', absentIdx: [3, 8, 13, 17] },
      { id: 'kittle', name: 'George Kittle', absentIdx: [5, 10, 18] },
    ],
  },
  {
    sport: 'NFL', team: 'DET', teamName: 'Detroit Lions', color: '#0076B6', alt: '#B0B7BC',
    nextGame: { opponent: 'CIN', home: false, startsAt: '2026-12-17T19:00:00-05:00', label: 'THU 7:00 PM' },
    h2hIdx: [6, 18],
    outside: [{ id: 'laporta', name: 'Sam LaPorta', absentIdx: [0, 6, 9, 15, 20] }],
  },
  {
    sport: 'NFL', team: 'BUF', teamName: 'Buffalo Bills', color: '#00338D', alt: '#C60C30',
    nextGame: { opponent: 'NE', home: true, startsAt: '2026-12-20T13:00:00-05:00', label: 'SUN 1:00 PM' },
    h2hIdx: [2, 9, 20],
    outside: [{ id: 'kincaid', name: 'Dalton Kincaid', absentIdx: [2, 3, 11, 14, 18] }],
  },
  {
    sport: 'NBA', team: 'DEN', teamName: 'Denver Nuggets', color: '#0E2240', alt: '#FEC524',
    nextGame: { opponent: 'HOU', home: true, startsAt: '2026-12-15T21:00:00-05:00', label: 'TUE 9:00 PM' },
    h2hIdx: [4, 17], outside: [],
  },
  {
    sport: 'NBA', team: 'OKC', teamName: 'Oklahoma City Thunder', color: '#007AC1', alt: '#EF3B24',
    nextGame: { opponent: 'SAS', home: false, startsAt: '2026-12-16T20:30:00-05:00', label: 'WED 8:30 PM' },
    h2hIdx: [7, 19],
    outside: [{ id: 'jwilliams', name: 'Jalen Williams', absentIdx: [0, 1, 9, 10, 14] }],
  },
  {
    sport: 'NBA', team: 'LAL', teamName: 'Los Angeles Lakers', color: '#552583', alt: '#FDB927',
    nextGame: { opponent: 'PHX', home: true, startsAt: '2026-12-15T22:00:00-05:00', label: 'TUE 10:00 PM' },
    h2hIdx: [3, 15], outside: [],
  },
  {
    sport: 'NBA', team: 'MIN', teamName: 'Minnesota Timberwolves', color: '#0C2340', alt: '#78BE20',
    nextGame: { opponent: 'DAL', home: false, startsAt: '2026-12-16T20:30:00-05:00', label: 'WED 8:30 PM' },
    h2hIdx: [6, 16],
    outside: [{ id: 'randle', name: 'Julius Randle', absentIdx: [4, 5, 11, 20] }],
  },
];

const m = (key: StatKey, mean: number, sd: number, line: number, open: number): MarketCfg => ({ key, mean, sd, line, open });

const PLAYERS: PlayerCfg[] = [
  // ----------------------------------------------------------------------------- NFL
  {
    id: 'burrow', sport: 'NFL', team: 'CIN', first: 'Joe', last: 'Burrow', position: 'QB', jersey: 9,
    height: `6'4"`, weight: 221, status: 'Active', absentIdx: [], usage: 99, keyDefBoost: 0.08,
    markets: [m('pass_yds', 268, 60, 262.5, 255.5), m('pass_tds', 2.0, 1.0, 1.5, 1.5), m('rush_yds', 10, 9, 8.5, 9.5)],
    splits: [
      { teammate: 'chase', effects: { pass_yds: -42, pass_tds: -0.55 } },
      { teammate: 'higgins', effects: { pass_yds: -14, pass_tds: -0.2 } },
    ],
  },
  {
    id: 'chase', sport: 'NFL', team: 'CIN', first: "Ja'Marr", last: 'Chase', position: 'WR', jersey: 1,
    height: `6'0"`, weight: 201, status: 'Active', absentIdx: [4, 9, 14, 19], usage: 91, keyDefBoost: 0.12,
    markets: [m('rec_yds', 94, 36, 86.5, 82.5), m('receptions', 7.2, 2.4, 6.5, 6.5), m('tds', 0.75, 0.75, 0.5, 0.5)],
    splits: [{ teammate: 'higgins', effects: { rec_yds: 15, receptions: 1.3, tds: 0.15 } }],
  },
  {
    id: 'higgins', sport: 'NFL', team: 'CIN', first: 'Tee', last: 'Higgins', position: 'WR', jersey: 5,
    height: `6'4"`, weight: 219, status: 'Active', absentIdx: [2, 7, 16], usage: 87, keyDefBoost: 0.1,
    markets: [m('rec_yds', 60, 26, 58.5, 52.5), m('receptions', 4.8, 1.8, 4.5, 4.5), m('tds', 0.5, 0.7, 0.5, 0.5)],
    splits: [{ teammate: 'chase', effects: { rec_yds: 30, receptions: 2.3, tds: 0.3 } }],
  },
  {
    id: 'jefferson', sport: 'NFL', team: 'MIN', first: 'Justin', last: 'Jefferson', position: 'WR', jersey: 18,
    height: `6'1"`, weight: 195, status: 'Active', absentIdx: [22], usage: 93, keyDefBoost: 0.12,
    markets: [m('rec_yds', 88, 34, 81.5, 84.5), m('receptions', 6.6, 2.2, 6.5, 6.5), m('tds', 0.55, 0.7, 0.5, 0.5)],
    splits: [{ teammate: 'addison', effects: { rec_yds: 13, receptions: 1.1 } }],
  },
  {
    id: 'mccaffrey', sport: 'NFL', team: 'SF', first: 'Christian', last: 'McCaffrey', position: 'RB', jersey: 23,
    height: `5'11"`, weight: 210, status: 'Active', absentIdx: [21, 24], usage: 84, keyDefBoost: 0.07,
    markets: [
      m('rush_yds', 82, 30, 74.5, 71.5), m('receptions', 4.5, 1.8, 4.5, 4.5),
      m('rec_yds', 38, 18, 33.5, 35.5), m('tds', 0.95, 0.8, 0.5, 0.5),
    ],
    splits: [
      { teammate: 'twilliams', effects: { rush_yds: -16, tds: -0.2 } },
      { teammate: 'kittle', effects: { receptions: 1.1, rec_yds: 10 } },
    ],
  },
  {
    id: 'stbrown', sport: 'NFL', team: 'DET', first: 'Amon-Ra', last: 'St. Brown', position: 'WR', jersey: 14,
    height: `6'0"`, weight: 202, status: 'Active', absentIdx: [], usage: 92, keyDefBoost: 0.1,
    markets: [m('rec_yds', 84, 30, 79.5, 76.5), m('receptions', 7.4, 2.1, 7.5, 6.5), m('tds', 0.7, 0.7, 0.5, 0.5)],
    splits: [{ teammate: 'laporta', effects: { rec_yds: 12, receptions: 1.4 } }],
  },
  {
    id: 'allen', sport: 'NFL', team: 'BUF', first: 'Josh', last: 'Allen', position: 'QB', jersey: 17,
    height: `6'5"`, weight: 237, status: 'Active', absentIdx: [], usage: 99, keyDefBoost: 0.07,
    markets: [
      m('pass_yds', 248, 55, 241.5, 236.5), m('pass_tds', 1.9, 1.0, 1.5, 1.5),
      m('rush_yds', 38, 18, 34.5, 31.5), m('tds', 0.6, 0.7, 0.5, 0.5),
    ],
    splits: [{ teammate: 'kincaid', effects: { pass_yds: -13, rush_yds: 6 } }],
  },
  // ----------------------------------------------------------------------------- NBA
  {
    id: 'jokic', sport: 'NBA', team: 'DEN', first: 'Nikola', last: 'Jokić', position: 'C', jersey: 15,
    height: `6'11"`, weight: 284, status: 'Active', absentIdx: [5, 15, 20], usage: 36, keyDefBoost: 0.06,
    markets: [
      m('pts', 29, 6.5, 28.5, 27.5), m('reb', 12.6, 3.4, 12.5, 12.5), m('ast', 10.2, 3, 9.5, 10.5),
      m('threes', 1.6, 1.2, 1.5, 1.5), m('pra', 0, 0, 51.5, 50.5),
    ],
    splits: [{ teammate: 'murray', effects: { pts: 3.5, ast: 0.8 } }],
  },
  {
    id: 'murray', sport: 'NBA', team: 'DEN', first: 'Jamal', last: 'Murray', position: 'PG', jersey: 27,
    height: `6'4"`, weight: 215, status: 'Active', absentIdx: [3, 8, 12, 17, 22], usage: 34, keyDefBoost: 0.07,
    markets: [
      m('pts', 22, 6, 21.5, 20.5), m('reb', 4.2, 1.8, 4.5, 4.5), m('ast', 6.2, 2.3, 6.5, 5.5),
      m('threes', 2.7, 1.5, 2.5, 2.5), m('pra', 0, 0, 32.5, 31.5),
    ],
    splits: [{ teammate: 'jokic', effects: { pts: 5, ast: 1.6, reb: 1 } }],
  },
  {
    id: 'sga', sport: 'NBA', team: 'OKC', first: 'Shai', last: 'Gilgeous-Alexander', position: 'PG', jersey: 2,
    height: `6'6"`, weight: 195, status: 'Active', absentIdx: [], usage: 34, keyDefBoost: 0.06,
    markets: [
      m('pts', 31.5, 6, 31.5, 30.5), m('reb', 5.2, 1.9, 5.5, 5.5), m('ast', 6.3, 2.1, 6.5, 6.5),
      m('threes', 2.0, 1.3, 1.5, 1.5), m('pra', 0, 0, 43.5, 42.5),
    ],
    splits: [{ teammate: 'jwilliams', effects: { pts: 3.2, ast: 0.8 } }],
  },
  {
    id: 'luka', sport: 'NBA', team: 'LAL', first: 'Luka', last: 'Dončić', position: 'PG', jersey: 77,
    height: `6'6"`, weight: 230, status: 'Active', absentIdx: [10, 16, 21], usage: 37, keyDefBoost: 0.06,
    markets: [
      m('pts', 32, 7, 32.5, 31.5), m('reb', 8.6, 2.7, 8.5, 8.5), m('ast', 8.4, 2.7, 8.5, 7.5),
      m('threes', 3.6, 1.7, 3.5, 3.5), m('pra', 0, 0, 49.5, 48.5),
    ],
    splits: [{ teammate: 'lebron', effects: { pts: 3.5, ast: 1 } }],
  },
  {
    id: 'lebron', sport: 'NBA', team: 'LAL', first: 'LeBron', last: 'James', position: 'SF', jersey: 23,
    height: `6'9"`, weight: 250, status: 'Questionable', absentIdx: [1, 2, 7, 13, 19, 23], usage: 34, keyDefBoost: 0.06,
    markets: [
      m('pts', 24, 5.5, 23.5, 24.5), m('reb', 7.4, 2.4, 7.5, 7.5), m('ast', 8.1, 2.5, 7.5, 7.5),
      m('threes', 1.9, 1.2, 1.5, 1.5), m('pra', 0, 0, 39.5, 40.5),
    ],
    splits: [{ teammate: 'luka', effects: { pts: 4, ast: 2 } }],
  },
  {
    id: 'edwards', sport: 'NBA', team: 'MIN', first: 'Anthony', last: 'Edwards', position: 'SG', jersey: 5,
    height: `6'4"`, weight: 225, status: 'Active', absentIdx: [], usage: 36, keyDefBoost: 0.07,
    markets: [
      m('pts', 27.5, 6.5, 27.5, 26.5), m('reb', 5.6, 2, 5.5, 5.5), m('ast', 4.4, 1.8, 4.5, 4.5),
      m('threes', 3.8, 1.7, 3.5, 3.5), m('pra', 0, 0, 37.5, 36.5),
    ],
    splits: [{ teammate: 'randle', effects: { pts: 2.5, ast: 0.6 } }],
  },
];

const CORRELATIONS: CorrelationPair[] = [
  {
    id: 'c-burrow-chase', label: 'QB Passing Yds + WR1 Receiving Yds',
    note: 'Burrow ↔ Chase: alpha WR volume drives the passing ceiling.',
    legs: [{ playerId: 'burrow', market: 'pass_yds', side: 'over' }, { playerId: 'chase', market: 'rec_yds', side: 'over' }],
  },
  {
    id: 'c-burrow-higgins', label: 'QB Passing Yds + WR2 Receiving Yds',
    note: 'Shootout script lifts both CIN receivers.',
    legs: [{ playerId: 'burrow', market: 'pass_yds', side: 'over' }, { playerId: 'higgins', market: 'rec_yds', side: 'over' }],
  },
  {
    id: 'c-burrow-chase-td', label: 'QB Passing TDs + WR1 Anytime TD',
    note: 'Red-zone target share concentrates on Chase.',
    legs: [{ playerId: 'burrow', market: 'pass_tds', side: 'over' }, { playerId: 'chase', market: 'tds', side: 'over' }],
  },
  {
    id: 'c-chase-rec', label: 'WR1 Receptions + Receiving Yds',
    note: 'Same-player volume stack.',
    legs: [{ playerId: 'chase', market: 'receptions', side: 'over' }, { playerId: 'chase', market: 'rec_yds', side: 'over' }],
  },
  {
    id: 'c-higgins-rec', label: 'WR2 Receptions + Receiving Yds',
    note: 'Higgins volume stack — spikes when Chase sits.',
    legs: [{ playerId: 'higgins', market: 'receptions', side: 'over' }, { playerId: 'higgins', market: 'rec_yds', side: 'over' }],
  },
  {
    id: 'c-jefferson-rec', label: 'WR1 Receiving Yds + Receptions',
    note: 'Target hog profile — catches convert to yards.',
    legs: [{ playerId: 'jefferson', market: 'rec_yds', side: 'over' }, { playerId: 'jefferson', market: 'receptions', side: 'over' }],
  },
  {
    id: 'c-jefferson-td', label: 'WR1 Receiving Yds + Anytime TD',
    note: 'Big-play upside pairs yardage with scores.',
    legs: [{ playerId: 'jefferson', market: 'rec_yds', side: 'over' }, { playerId: 'jefferson', market: 'tds', side: 'over' }],
  },
  {
    id: 'c-cmc-rush-td', label: 'RB Rushing Yds + Anytime TD',
    note: 'Positive game script = carries + goal-line work.',
    legs: [{ playerId: 'mccaffrey', market: 'rush_yds', side: 'over' }, { playerId: 'mccaffrey', market: 'tds', side: 'over' }],
  },
  {
    id: 'c-cmc-rec', label: 'RB Receptions + Receiving Yds',
    note: 'Check-down volume stack.',
    legs: [{ playerId: 'mccaffrey', market: 'receptions', side: 'over' }, { playerId: 'mccaffrey', market: 'rec_yds', side: 'over' }],
  },
  {
    id: 'c-arsb-rec', label: 'WR1 Receiving Yds + Receptions',
    note: 'Slot volume — floor and ceiling move together.',
    legs: [{ playerId: 'stbrown', market: 'rec_yds', side: 'over' }, { playerId: 'stbrown', market: 'receptions', side: 'over' }],
  },
  {
    id: 'c-arsb-td', label: 'WR1 Receptions + Anytime TD',
    note: 'Red-zone slot looks.',
    legs: [{ playerId: 'stbrown', market: 'receptions', side: 'over' }, { playerId: 'stbrown', market: 'tds', side: 'over' }],
  },
  {
    id: 'c-allen-pass', label: 'QB Passing Yds + Passing TDs',
    note: 'Air-yards volume converts to scores.',
    legs: [{ playerId: 'allen', market: 'pass_yds', side: 'over' }, { playerId: 'allen', market: 'pass_tds', side: 'over' }],
  },
  {
    id: 'c-allen-rush', label: 'QB Rushing Yds + Anytime TD',
    note: 'Designed runs near the goal line.',
    legs: [{ playerId: 'allen', market: 'rush_yds', side: 'over' }, { playerId: 'allen', market: 'tds', side: 'over' }],
  },
  {
    id: 'c-jokic-murray', label: 'C Assists + PG Points',
    note: 'Two-man game: Jokić dimes → Murray buckets.',
    legs: [{ playerId: 'jokic', market: 'ast', side: 'over' }, { playerId: 'murray', market: 'pts', side: 'over' }],
  },
  {
    id: 'c-jokic-reb-pra', label: 'C Rebounds + Assists',
    note: 'Pace-up games inflate the triple-double line.',
    legs: [{ playerId: 'jokic', market: 'reb', side: 'over' }, { playerId: 'jokic', market: 'ast', side: 'over' }],
  },
  {
    id: 'c-murray-pts-3', label: 'PG Points + 3PM',
    note: 'Pull-up volume drives both.',
    legs: [{ playerId: 'murray', market: 'pts', side: 'over' }, { playerId: 'murray', market: 'threes', side: 'over' }],
  },
  {
    id: 'c-sga-pts-ast', label: 'PG Points + Assists',
    note: 'Usage spike when J-Dub sits.',
    legs: [{ playerId: 'sga', market: 'pts', side: 'over' }, { playerId: 'sga', market: 'ast', side: 'over' }],
  },
  {
    id: 'c-sga-pts-3', label: 'PG Points + 3PM',
    note: 'Hot-shooting nights clear both.',
    legs: [{ playerId: 'sga', market: 'pts', side: 'over' }, { playerId: 'sga', market: 'threes', side: 'over' }],
  },
  {
    id: 'c-luka-lebron', label: 'PG Assists + SF Points',
    note: 'Luka creation feeds LeBron finishing.',
    legs: [{ playerId: 'luka', market: 'ast', side: 'over' }, { playerId: 'lebron', market: 'pts', side: 'over' }],
  },
  {
    id: 'c-luka-pts-3', label: 'PG Points + 3PM',
    note: 'Step-back volume.',
    legs: [{ playerId: 'luka', market: 'pts', side: 'over' }, { playerId: 'luka', market: 'threes', side: 'over' }],
  },
  {
    id: 'c-lebron-pts-reb', label: 'SF Points + Rebounds',
    note: 'Heavy-minute nights lift every counting stat.',
    legs: [{ playerId: 'lebron', market: 'pts', side: 'over' }, { playerId: 'lebron', market: 'reb', side: 'over' }],
  },
  {
    id: 'c-ant-pts-3', label: 'SG Points + 3PM',
    note: 'Ant scoring nights are three-point nights.',
    legs: [{ playerId: 'edwards', market: 'pts', side: 'over' }, { playerId: 'edwards', market: 'threes', side: 'over' }],
  },
  {
    id: 'c-ant-pts-ast', label: 'SG Points + Assists',
    note: 'Ball-dominant when Randle sits.',
    legs: [{ playerId: 'edwards', market: 'pts', side: 'over' }, { playerId: 'edwards', market: 'ast', side: 'over' }],
  },
];

// ---------------------------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------------------------
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** NFL: weekly Sundays walking back from 2026-12-13, skipping the Feb–Aug offseason. */
const nflDates = (): string[] => {
  const out: string[] = [];
  const d = new Date(Date.UTC(2026, 11, 13));
  while (out.length < SCHEDULE_LENGTH) {
    const month = d.getUTCMonth();
    const offseason =
      (month >= 1 && month <= 7) || (month === 0 && d.getUTCDate() > 10) || (month === 8 && d.getUTCDate() < 10);
    if (!offseason) out.push(iso(d));
    d.setUTCDate(d.getUTCDate() - 7);
  }
  return out;
};

/** NBA: games every 1–3 days walking back from 2026-12-13. */
const nbaDates = (team: string): string[] => {
  const rand = rngFor(`nba-dates:${team}`);
  const out: string[] = [];
  const d = new Date(Date.UTC(2026, 11, 13 - Math.floor(rand() * 2)));
  while (out.length < SCHEDULE_LENGTH) {
    out.push(iso(d));
    const r = rand();
    d.setUTCDate(d.getUTCDate() - (r < 0.2 ? 1 : r < 0.85 ? 2 : 3));
  }
  return out;
};

interface TeamGame {
  idx: number;
  date: string;
  season: number;
  opponent: string;
  home: boolean;
  teamScore: number;
  oppScore: number;
  script: number; // shared latent game-script factor (N(0,1))
  keyDefOut: boolean;
  plays: number; // NFL offensive plays
}

const buildSchedule = (t: TeamCfg): TeamGame[] => {
  const rand = rngFor(`schedule:${t.sport}:${t.team}`);
  const pool = (t.sport === 'NFL' ? NFL_TEAMS : NBA_TEAMS).filter((x) => x !== t.team && x !== t.nextGame.opponent);
  const dates = t.sport === 'NFL' ? nflDates() : nbaDates(t.team);
  return dates.map((date, idx) => {
    const script = gaussian(rand);
    const opponent = t.h2hIdx.includes(idx) ? t.nextGame.opponent : pool[Math.floor(rand() * pool.length)];
    const [y, mo] = date.split('-').map(Number);
    const season = t.sport === 'NFL' ? (mo <= 2 ? y - 1 : y) : mo >= 9 ? y + 1 : y; // NBA labels season by end year
    let teamScore: number;
    let oppScore: number;
    if (t.sport === 'NFL') {
      teamScore = Math.max(3, Math.round(24 + script * 7 + gaussian(rand) * 4));
      oppScore = Math.max(0, Math.round(21 + gaussian(rand) * 8 + script * 2));
    } else {
      teamScore = Math.round(116 + script * 8 + gaussian(rand) * 5);
      oppScore = Math.round(112 + gaussian(rand) * 9 + script * 3);
    }
    if (teamScore === oppScore) teamScore += t.sport === 'NFL' ? 3 : 2;
    return {
      idx,
      date,
      season,
      opponent,
      home: rand() < 0.5,
      teamScore,
      oppScore,
      script,
      keyDefOut: rand() < 0.24,
      plays: Math.round(63 + script * 4 + gaussian(rand) * 3),
    };
  });
};

// ---------------------------------------------------------------------------------------------
// Defense rankings (rank 1 = toughest, N = softest) with a few fixed, narrative overrides
// ---------------------------------------------------------------------------------------------
const DEFENSE_OVERRIDES: { sport: Sport; team: string; position: string; stat: StatKey; rank: number }[] = [
  { sport: 'NFL', team: 'DET', position: 'WR', stat: 'rec_yds', rank: 24 },
  { sport: 'NFL', team: 'DET', position: 'WR', stat: 'rush_yds', rank: 31 },
  { sport: 'NFL', team: 'DET', position: 'WR', stat: 'tds', rank: 30 },
  { sport: 'NFL', team: 'DET', position: 'QB', stat: 'pass_yds', rank: 26 },
  { sport: 'NFL', team: 'CIN', position: 'WR', stat: 'rec_yds', rank: 29 },
  { sport: 'NFL', team: 'SEA', position: 'RB', stat: 'rush_yds', rank: 8 },
  { sport: 'NBA', team: 'HOU', position: 'C', stat: 'reb', rank: 3 },
  { sport: 'NBA', team: 'SAS', position: 'PG', stat: 'pts', rank: 27 },
  { sport: 'NBA', team: 'PHX', position: 'PG', stat: 'ast', rank: 28 },
];

const buildDefense = (): DefenseRanking[] => {
  const out: DefenseRanking[] = [];
  (['NFL', 'NBA'] as Sport[]).forEach((sport) => {
    const teams = sport === 'NFL' ? NFL_TEAMS : NBA_TEAMS;
    const table = new Map<string, DefenseRanking>();
    teams.forEach((team) =>
      SPORT_POSITIONS[sport].forEach((position) => {
        const r: DefenseRanking = { sport, team, position, ranks: {} };
        table.set(`${team}:${position}`, r);
        out.push(r);
      }),
    );
    SPORT_POSITIONS[sport].forEach((position) => {
      SPORT_STATS[sport].forEach((stat) => {
        const rand = rngFor(`def:${sport}:${position}:${stat}`);
        const perm = shuffle(
          teams.map((_, i) => i + 1),
          rand,
        );
        const byTeam = new Map(teams.map((t, i) => [t, perm[i]]));
        DEFENSE_OVERRIDES.filter((o) => o.sport === sport && o.position === position && o.stat === stat).forEach((o) => {
          const holder = [...byTeam.entries()].find(([, v]) => v === o.rank)?.[0];
          const current = byTeam.get(o.team)!;
          if (holder) byTeam.set(holder, current);
          byTeam.set(o.team, o.rank);
        });
        teams.forEach((t) => {
          table.get(`${t}:${position}`)!.ranks[stat] = byTeam.get(t)!;
        });
      });
    });
  });
  return out;
};

// ---------------------------------------------------------------------------------------------
// Players + logs
// ---------------------------------------------------------------------------------------------
const nameOf = (id: string): string => {
  const p = PLAYERS.find((x) => x.id === id);
  if (p) return `${p.first} ${p.last}`;
  for (const t of TEAMS) {
    const o = t.outside.find((x) => x.id === id);
    if (o) return o.name;
  }
  return id;
};

const absentIdxOf = (teamCfg: TeamCfg, id: string): number[] =>
  PLAYERS.find((p) => p.id === id)?.absentIdx ?? teamCfg.outside.find((o) => o.id === id)?.absentIdx ?? [];

const isCount = (k: StatKey) => ['pass_tds', 'receptions', 'tds', 'reb', 'ast', 'threes'].includes(k);

export function buildMockDataset(): Dataset {
  const defense = buildDefense();
  const rankLookup = new Map(defense.map((d) => [`${d.sport}:${d.team}:${d.position}`, d.ranks]));

  const players: Player[] = [];
  const logs: GameLog[] = [];
  const props: PropLine[] = [];

  TEAMS.forEach((teamCfg) => {
    const schedule = buildSchedule(teamCfg);
    const teamPlayers = PLAYERS.filter((p) => p.sport === teamCfg.sport && p.team === teamCfg.team);
    const nTeams = teamCfg.sport === 'NFL' ? 32 : 30;

    teamPlayers.forEach((pc) => {
      const splits: SplitDef[] = [
        ...pc.splits.map((s) => ({
          id: `wo-${s.teammate}`,
          label: `W/O ${nameOf(s.teammate)}`,
          kind: 'teammate' as const,
          teammateId: PLAYERS.some((p) => p.id === s.teammate) ? s.teammate : null,
        })),
        { id: 'wo-keydef', label: 'W/O Key Defender', kind: 'defender', teammateId: null },
      ];

      players.push({
        id: pc.id,
        sport: pc.sport,
        name: `${pc.first} ${pc.last}`,
        firstName: pc.first,
        lastName: pc.last,
        team: pc.team,
        teamName: teamCfg.teamName,
        position: pc.position,
        jersey: pc.jersey,
        height: pc.height,
        weight: pc.weight,
        status: pc.status,
        teamColor: teamCfg.color,
        teamColorAlt: teamCfg.alt,
        markets: pc.markets.map((x) => x.key),
        splits,
        nextGame: teamCfg.nextGame,
      });

      const played = schedule.filter((g) => !pc.absentIdx.includes(g.idx)).slice(0, LOGS_PER_PLAYER);
      const rand = rngFor(`logs:${pc.id}`);

      played.forEach((g) => {
        const absences = pc.splits
          .filter((s) => absentIdxOf(teamCfg, s.teammate).includes(g.idx))
          .map((s) => `wo-${s.teammate}`);
        if (g.keyDefOut) absences.push('wo-keydef');

        const personal = gaussian(rand); // player-game factor shared across this player's markets
        const ranks = rankLookup.get(`${pc.sport}:${g.opponent}:${pc.position}`) ?? {};
        const stats: Partial<Record<StatKey, number>> = {};

        pc.markets
          .filter((mk) => mk.key !== 'pra')
          .forEach((mk) => {
            const rank = ranks[mk.key] ?? (nTeams + 1) / 2;
            const matchupMult = 1 + 0.1 * ((rank - (nTeams + 1) / 2) / ((nTeams - 1) / 2));
            let mean = mk.mean;
            pc.splits.forEach((s) => {
              if (absences.includes(`wo-${s.teammate}`)) mean += s.effects[mk.key] ?? 0;
            });
            mean *= matchupMult * (g.keyDefOut ? 1 + pc.keyDefBoost : 1);
            const noise = 0.45 * g.script + 0.55 * personal + 0.7 * gaussian(rand);
            let v = mean + mk.sd * noise;
            if (isCount(mk.key)) v = Math.max(0, Math.round(v));
            else v = Math.max(mk.key === 'rush_yds' ? -4 : 0, Math.round(v));
            stats[mk.key] = v;
          });
        if (pc.markets.some((mk) => mk.key === 'pra')) {
          stats.pra = (stats.pts ?? 0) + (stats.reb ?? 0) + (stats.ast ?? 0);
        }

        const won = g.teamScore > g.oppScore;
        const nfl = pc.sport === 'NFL';
        const snapPct = nfl ? clamp(Math.round(pc.usage - 4 + gaussian(rand) * 4), 55, 100) : null;
        logs.push({
          id: `${pc.id}-${g.date}`,
          playerId: pc.id,
          date: g.date,
          season: g.season,
          opponent: g.opponent,
          home: g.home,
          result: `${won ? 'W' : 'L'} ${g.teamScore}-${g.oppScore}`,
          minutes: nfl ? null : round1(clamp(pc.usage + personal * 2.2 + gaussian(rand) * 1.8 - (Math.abs(g.teamScore - g.oppScore) > 20 ? 6 : 0), 22, 44)),
          snaps: nfl ? Math.round(((snapPct ?? 0) / 100) * g.plays) : null,
          snapPct,
          stats,
          absences,
        });
      });

      // ---------------------------------------------------------------- props / odds / movement
      const nextRanks = rankLookup.get(`${pc.sport}:${teamCfg.nextGame.opponent}:${pc.position}`) ?? {};
      pc.markets.forEach((mk) => {
        const prand = rngFor(`odds:${pc.id}:${mk.key}`);
        const def = MARKETS[mk.key];
        let mean = mk.mean;
        let sd = mk.sd;
        if (mk.key === 'pra') {
          const pick = (k: StatKey) => pc.markets.find((x) => x.key === k)!;
          mean = pick('pts').mean + pick('reb').mean + pick('ast').mean;
          sd = Math.sqrt(pick('pts').sd ** 2 + pick('reb').sd ** 2 + pick('ast').sd ** 2) * 1.15;
        }
        const rank = nextRanks[mk.key] ?? (nTeams + 1) / 2;
        mean *= 1 + 0.1 * ((rank - (nTeams + 1) / 2) / ((nTeams - 1) / 2));
        const trueOver = clamp(0.5 + (0.5 - normCdf((mk.line - mean) / sd)) * 0.45, 0.39, 0.61);
        const sharpOver = clamp(trueOver + gaussian(prand) * 0.015, 0.37, 0.63);
        const fixedLine = ['pass_tds', 'tds', 'threes'].includes(mk.key);
        const lineStep = def.step >= 1 ? 1 : 0.5;

        const books: BookOdds[] = BOOK_ORDER.map((book) => {
          if (book === 'pinnacle') {
            return { book, line: mk.line, over: probToAmerican(sharpOver + 0.011), under: probToAmerican(1 - sharpOver + 0.011) };
          }
          let line = mk.line;
          const r = prand();
          if (!fixedLine && r < 0.22) line = mk.line + (prand() < 0.5 ? -lineStep : lineStep);
          const slope = lineStep / sd / 2.5; // probability shift per line step
          const lineAdj = ((mk.line - line) / lineStep) * slope;
          const softOver = clamp(sharpOver + lineAdj + gaussian(prand) * 0.03, 0.33, 0.67);
          const vig = 0.022 + prand() * 0.012;
          return { book, line, over: probToAmerican(softOver + vig), under: probToAmerican(1 - softOver + vig) };
        });

        const start = Date.parse('2026-12-09T10:00:00-05:00');
        const end = Date.parse(GENERATED_AT);
        const steps = 10;
        const movement: LinePoint[] = [];
        for (let i = 0; i <= steps; i++) {
          const f = i / steps;
          const eased = f < 0.6 ? f * 0.5 : 0.3 + (f - 0.6) * 1.75; // late steam
          let line = mk.open + (mk.line - mk.open) * clamp(eased, 0, 1);
          line = i === steps ? mk.line : Math.round(line / 0.5) * 0.5;
          const drift = (mk.line - mk.open) / Math.max(sd, 1);
          const pOver = clamp(0.5 + drift * 0.2 * (1 - f) + gaussian(prand) * 0.012, 0.35, 0.65);
          const pinn = books.find((b) => b.book === 'pinnacle')!;
          movement.push({
            t: new Date(start + (end - start) * f).toISOString(),
            line,
            over: i === steps ? pinn.over : probToAmerican(pOver + 0.012),
            under: i === steps ? pinn.under : probToAmerican(1 - pOver + 0.012),
          });
        }

        props.push({
          id: `${pc.id}:${mk.key}`,
          playerId: pc.id,
          market: mk.key,
          line: mk.line,
          openLine: mk.open,
          books,
          movement,
          updatedAt: GENERATED_AT,
        });
      });
    });
  });

  // Keep the player order as configured (NFL then NBA)
  const order = PLAYERS.map((p) => p.id);
  players.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

  return {
    generatedAt: GENERATED_AT,
    source: 'mock',
    players,
    logs,
    props,
    defense,
    correlations: CORRELATIONS,
  };
}
