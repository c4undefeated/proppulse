import type { LegResult, NewParlayLeg, Parlay, ParlayStats, ParlayStatus, Player, SlipLeg } from '../data/types';
import { API_BASE, fetchJson } from './dataSource';

export interface ParlaysResponse {
  ok: boolean;
  demo: boolean;
  parlays: Parlay[];
  stats: ParlayStats;
}

/** A refused change: `code` is "duplicate" when the same open prop is already in another parlay. */
export class ParlayError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
    this.name = 'ParlayError';
  }
}

export const fetchParlays = () => fetchJson<ParlaysResponse>(`${API_BASE}/parlays.php`, 20_000);

export async function saveParlay(body: Record<string, unknown>): Promise<{ ok: true; id: number; legId?: number }> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/parlay-save.php`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ParlayError("Couldn't reach PropPulse. Check your connection and try again.", 0);
  }
  if (res.status === 401) window.dispatchEvent(new Event('pp:unauthorized'));
  const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; code?: string; id?: number; legId?: number } | null;
  if (!res.ok || !data?.ok) throw new ParlayError(data?.error ?? `Couldn't save (HTTP ${res.status})`, res.status, data?.code);
  return data as { ok: true; id: number; legId?: number };
}

export const STATUS_LABEL: Record<ParlayStatus, string> = { open: 'Open', pending: 'Pending', won: 'Won', lost: 'Lost', push: 'Push', void: 'Void' };
export const RESULT_LABEL: Record<LegResult, string> = { pending: 'Pending', won: 'Hit', lost: 'Missed', push: 'Push', void: 'Void' };

/** Text / chip colors per status, in the app's tokens. */
export const STATUS_TONE: Record<ParlayStatus, string> = {
  open: 'border-white/10 bg-white/[0.05] text-slate-300',
  pending: 'border-teal/30 bg-teal/10 text-teal',
  won: 'border-pos/30 bg-pos/15 text-pos',
  lost: 'border-neg/30 bg-neg/15 text-neg',
  push: 'border-white/10 bg-white/[0.06] text-slate-400',
  void: 'border-white/10 bg-white/[0.06] text-slate-500',
};

export const isSettled = (s: ParlayStatus) => s === 'won' || s === 'lost' || s === 'push' || s === 'void';

/** A leg for the server from a player and a priced (or custom) prop; null without a game to attach it to. */
export function toNewLeg(player: Player, leg: Pick<SlipLeg, 'market' | 'side' | 'line' | 'odds' | 'book' | 'custom' | 'eventId' | 'startsAt'>, demo: boolean): NewParlayLeg | null {
  const eventId = leg.eventId ?? player.nextGame.eventId ?? null;
  const startsAt = leg.startsAt ?? (player.nextGame.startsAt || null);
  if (!eventId && !startsAt) return null;
  return {
    playerId: player.id,
    playerName: player.name,
    sport: player.sport,
    team: player.team,
    opponent: player.nextGame.opponentName ?? player.nextGame.opponent,
    market: leg.market,
    side: leg.side,
    line: leg.line,
    odds: leg.odds,
    book: leg.book,
    custom: !!leg.custom,
    eventId,
    startsAt,
    demo,
  };
}
