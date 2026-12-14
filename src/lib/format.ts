import type { Player, Side } from '../data/types';
import { fmtNum } from './analytics';

/** "CIN vs DET", "SF @ SEA", "vs Charles Oliveira". */
export const matchupLabel = (p: Player): string => {
  const g = p.nextGame;
  if (p.sport === 'UFC') return `vs ${g.opponentName ?? g.opponent}`;
  return `${p.team} ${g.home ? 'vs' : '@'} ${g.opponent}`;
};

/** "vs DET", "@ SEA". */
export const oppShort = (p: Player): string => (p.sport === 'UFC' ? `vs ${p.nextGame.opponent}` : `${p.nextGame.home ? 'vs' : '@'} ${p.nextGame.opponent}`);

/** "Thu, Dec 17 · 7:00 PM" in the viewer's locale/time zone, or the provider label if unparsable. */
export const gameTime = (p: Player): string => {
  const t = Date.parse(p.nextGame.startsAt);
  if (Number.isNaN(t)) return p.nextGame.label;
  const d = new Date(t);
  return `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
};

/** Local calendar day key (YYYY-MM-DD) of the next game, used for date filters. */
export const gameDayKey = (p: Player): string => {
  const t = Date.parse(p.nextGame.startsAt);
  if (Number.isNaN(t)) return 'unknown';
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const dayLabel = (key: string): string => {
  if (key === 'unknown') return 'Date TBD';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};

/** Stable game id for filters: both teams sorted + day. */
export const gameKey = (p: Player): string => {
  const teams = [p.team, p.nextGame.opponent].sort().join('-');
  return `${p.sport}:${teams}:${gameDayKey(p)}`;
};

export const sideWord = (s: Side) => (s === 'over' ? 'Over' : 'Under');
export const sideLetter = (s: Side) => (s === 'over' ? 'O' : 'U');
export const lineText = (s: Side, line: number) => `${sideLetter(s)} ${fmtNum(line)}`;

export const signed = (n: number, digits = 1) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtNum(Math.abs(n), digits)}`;
