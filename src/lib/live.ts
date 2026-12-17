import type { Side, Sport, StatKey } from '../data/types';
import { isHit, isPush } from './analytics';

/** One game's box score as api/live-stats.php serves it (PropLine /events/{id}/stats, cached). */
export interface LiveEvent {
  sport: Sport;
  eventId: string;
  /** upcoming | in_progress | final | postponed | cancelled | … | unknown */
  status: string;
  startsAt?: string;
  homeTeam?: string;
  awayTeam?: string;
  homeScore?: number | null;
  awayScore?: number | null;
  fetchedAt?: string;
  players: Record<string, Partial<Record<StatKey, number>>>;
}

/** A box score that will not change any more. */
export const isDone = (status: string) => ['final', 'cancelled', 'postponed', 'retired', 'walkover', 'expired'].includes(status);

export type Verdict = 'won' | 'lost' | 'push' | 'live' | 'pending' | 'void';

export interface LegLive {
  verdict: Verdict;
  /** The player's current value for the leg's market (null before he records any stat). */
  value: number | null;
  event: LiveEvent;
}

/**
 * Where a leg stands. Over: won as soon as the value passes the line, lost only at the final.
 * Under: lost as soon as the value passes the line, won only at the final. At the final, an exact
 * landing on a whole-number sportsbook line is a push. A custom "≥ / <" leg is decided at the
 * threshold (over wins at it) and never pushes. A player with no box score at the final (did not
 * play) or a called-off game is void, as books settle it. Mirrors Parlays::legVerdict in PHP.
 */
export function legVerdict(leg: { playerId: string; market: StatKey; side: Side; line: number; custom?: boolean }, ev: LiveEvent): LegLive {
  const stats = ev.players[leg.playerId];
  // He is in the box score but has no row for this stat: he recorded none of it.
  const value = stats ? (stats[leg.market] ?? 0) : null;
  const custom = !!leg.custom;
  if (ev.status === 'cancelled' || ev.status === 'postponed') return { verdict: 'void', value, event: ev };
  if (isDone(ev.status)) {
    if (value === null) return { verdict: 'void', value, event: ev };
    if (isPush(value, leg.line, custom)) return { verdict: 'push', value, event: ev };
    return { verdict: isHit(value, leg.line, leg.side, custom) ? 'won' : 'lost', value, event: ev };
  }
  if (ev.status === 'in_progress') {
    const v = value ?? 0;
    const past = custom ? v >= leg.line : v > leg.line;
    if (past) return { verdict: leg.side === 'over' ? 'won' : 'lost', value: v, event: ev };
    return { verdict: 'live', value, event: ev };
  }
  return { verdict: 'pending', value: null, event: ev };
}

export const eventKey = (sport: Sport, eventId: string) => `${sport}:${eventId}`;

/** How long before / after the start a game is worth asking about. */
export const LIVE_LEAD_MS = 15 * 60_000;
export const LIVE_TAIL_MS = 12 * 3600_000;
