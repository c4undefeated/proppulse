import type { BookKey, MarketDef, Sport, StatKey } from './types';

export const MARKETS: Record<StatKey, MarketDef> = {
  pass_yds: { key: 'pass_yds', sport: 'NFL', label: 'Passing Yards', short: 'Pass Yds', step: 1 },
  pass_tds: { key: 'pass_tds', sport: 'NFL', label: 'Passing TDs', short: 'Pass TDs', step: 0.5 },
  rush_yds: { key: 'rush_yds', sport: 'NFL', label: 'Rushing Yards', short: 'Rush Yds', step: 1 },
  rec_yds: { key: 'rec_yds', sport: 'NFL', label: 'Receiving Yards', short: 'Rec Yds', step: 1 },
  receptions: { key: 'receptions', sport: 'NFL', label: 'Receptions', short: 'Rec', step: 0.5 },
  tds: { key: 'tds', sport: 'NFL', label: 'Anytime TDs', short: 'ATDs', step: 0.5 },
  pts: { key: 'pts', sport: 'NBA', label: 'Points', short: 'Pts', step: 0.5 },
  reb: { key: 'reb', sport: 'NBA', label: 'Rebounds', short: 'Reb', step: 0.5 },
  ast: { key: 'ast', sport: 'NBA', label: 'Assists', short: 'Ast', step: 0.5 },
  threes: { key: 'threes', sport: 'NBA', label: '3-Pointers Made', short: '3PM', step: 0.5 },
  pra: { key: 'pra', sport: 'NBA', label: 'Pts + Reb + Ast', short: 'PRA', step: 0.5 },
};

export const SPORT_STATS: Record<Sport, StatKey[]> = {
  NFL: ['pass_yds', 'pass_tds', 'rush_yds', 'rec_yds', 'receptions', 'tds'],
  NBA: ['pts', 'reb', 'ast', 'threes', 'pra'],
};

export const SPORT_POSITIONS: Record<Sport, string[]> = {
  NFL: ['QB', 'RB', 'WR', 'TE'],
  NBA: ['PG', 'SG', 'SF', 'PF', 'C'],
};

export const BOOKS: Record<BookKey, { name: string; abbr: string; sharp?: boolean }> = {
  fanduel: { name: 'FanDuel', abbr: 'FD' },
  draftkings: { name: 'DraftKings', abbr: 'DK' },
  betmgm: { name: 'BetMGM', abbr: 'MGM' },
  fanatics: { name: 'Fanatics', abbr: 'FAN' },
  bet365: { name: 'bet365', abbr: '365' },
  pinnacle: { name: 'Pinnacle', abbr: 'PIN', sharp: true },
};

export const BOOK_ORDER: BookKey[] = ['fanduel', 'draftkings', 'betmgm', 'fanatics', 'bet365', 'pinnacle'];

export const NFL_TEAMS = [
  'ARI', 'ATL', 'BAL', 'BUF', 'CAR', 'CHI', 'CIN', 'CLE', 'DAL', 'DEN', 'DET', 'GB', 'HOU', 'IND', 'JAX', 'KC',
  'LAC', 'LAR', 'LV', 'MIA', 'MIN', 'NE', 'NO', 'NYG', 'NYJ', 'PHI', 'PIT', 'SEA', 'SF', 'TB', 'TEN', 'WAS',
];

export const NBA_TEAMS = [
  'ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE', 'DAL', 'DEN', 'DET', 'GSW', 'HOU', 'IND', 'LAC', 'LAL', 'MEM', 'MIA',
  'MIL', 'MIN', 'NOP', 'NYK', 'OKC', 'ORL', 'PHI', 'PHX', 'POR', 'SAC', 'SAS', 'TOR', 'UTA', 'WAS',
];

export const TEAM_COUNT: Record<Sport, number> = { NFL: NFL_TEAMS.length, NBA: NBA_TEAMS.length };

export const ordinal = (n: number): string => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
