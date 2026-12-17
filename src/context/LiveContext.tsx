import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Side, StatKey } from '../data/types';
import { API_BASE, fetchJson } from '../lib/dataSource';
import { eventKey, isDone, legVerdict, LIVE_LEAD_MS, LIVE_TAIL_MS, type LegLive, type LiveEvent } from '../lib/live';
import { useData } from './DataContext';
import { usePicks } from './PicksContext';
import { useSlip } from './SlipContext';

/**
 * Live leg tracking for the slip and My Picks.
 *
 * Each leg / pick remembers its game (PropLine event id). While one of those games is about to
 * start or in progress, the app asks api/live-stats.php for its box score once a minute (only
 * while the app is on screen); the server caches PropLine's answer, so this costs about one
 * request per live game per minute however many devices watch. Final box scores are kept on this
 * device and never asked for again. Open picks settle themselves (won / lost / void) once their
 * result is certain; the user can still change any status by hand. Demo data never settles a pick.
 */
const STORAGE_KEY = 'proppulse.live.v1';
const POLL_MS = 60_000;

interface LiveState {
  /** Live / final status of a leg, or null when its game is unknown or not tracked. */
  legLive: (leg: { playerId: string; market: StatKey; side: Side; line: number; custom?: boolean; eventId?: string | null }) => LegLive | null;
  /** True while at least one tracked game is being polled. */
  polling: boolean;
}

const LiveCtx = createContext<LiveState | null>(null);

const restore = (): Record<string, LiveEvent> => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, LiveEvent>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

export function LiveProvider({ children }: { children: ReactNode }) {
  const { index, demo } = useData();
  const { legs, update: updateLeg } = useSlip();
  const { picks, update: updatePick } = usePicks();
  const [events, setEvents] = useState<Record<string, LiveEvent>>(restore);
  const [polling, setPolling] = useState(false);

  // 1. Remember each leg's / pick's game while it is still the player's next game.
  useEffect(() => {
    if (demo) return;
    const now = Date.now();
    legs.forEach((leg) => {
      if (leg.eventId) return;
      const ng = index.players.get(leg.playerId)?.nextGame;
      if (ng?.eventId && ng.startsAt && Date.parse(ng.startsAt) > now - LIVE_TAIL_MS) updateLeg(leg.id, { eventId: ng.eventId, startsAt: ng.startsAt });
    });
    picks.forEach((p) => {
      if (p.eventId || p.demo || !p.gameAt || (p.status !== 'saved' && p.status !== 'pending')) return;
      const ng = index.players.get(p.playerId)?.nextGame;
      // Only when it is the very game the pick was saved for.
      if (ng?.eventId && ng.startsAt && Math.abs(Date.parse(ng.startsAt) - Date.parse(p.gameAt)) < 60_000) updatePick(p.id, { eventId: ng.eventId });
    });
  }, [demo, index, legs, picks, updateLeg, updatePick]);

  // 2. The games worth asking about right now.
  const sportOf = useCallback((playerId: string) => index.players.get(playerId)?.sport, [index]);
  const wantedKey = useMemo(() => {
    if (demo) return '[]';
    const out = new Map<string, number | null>();
    legs.forEach((l) => {
      const sport = sportOf(l.playerId);
      if (sport && l.eventId) out.set(eventKey(sport, l.eventId), l.startsAt ? Date.parse(l.startsAt) : null);
    });
    picks.forEach((p) => {
      if (p.eventId && !p.demo && (p.status === 'saved' || p.status === 'pending')) out.set(eventKey(p.sport, p.eventId), p.gameAt ? Date.parse(p.gameAt) : null);
    });
    return JSON.stringify([...out.entries()].filter(([k]) => !(events[k] && isDone(events[k].status))).map(([k, start]) => ({ k, start })));
  }, [demo, legs, picks, sportOf, events]);
  // Compare by content: a poll that changes the box score must not restart the poll timer (or it would loop).
  const wanted = useMemo(() => JSON.parse(wantedKey) as { k: string; start: number | null }[], [wantedKey]);

  const poll = useCallback(async () => {
    const now = Date.now();
    const due = wanted.filter(({ start }) => start === null || (now >= start - LIVE_LEAD_MS && now <= start + LIVE_TAIL_MS)).map(({ k }) => k);
    setPolling(due.length > 0);
    if (!due.length || document.visibilityState !== 'visible') return;
    try {
      const r = await fetchJson<{ ok: boolean; events: LiveEvent[] }>(`${API_BASE}/live-stats.php?events=${encodeURIComponent(due.slice(0, 16).join(','))}`, 15_000);
      if (!r.ok || !Array.isArray(r.events)) return;
      setEvents((prev) => {
        let next = prev;
        r.events.forEach((e) => {
          const k = eventKey(e.sport, e.eventId);
          if (e.status === 'unknown' || JSON.stringify(prev[k]) === JSON.stringify(e)) return;
          if (next === prev) next = { ...prev };
          next[k] = e;
        });
        return next;
      });
    } catch {
      /* offline or the API is busy: try again on the next tick */
    }
  }, [wanted]);

  useEffect(() => {
    if (!wanted.length) {
      setPolling(false);
      return;
    }
    void poll();
    const t = window.setInterval(() => void poll(), POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && void poll();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [wanted, poll]);

  // Keep final box scores (only those still referenced, at most 200) for the next visit.
  useEffect(() => {
    try {
      const keep = Object.fromEntries(Object.entries(events).filter(([, e]) => isDone(e.status)).slice(-200));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(keep));
    } catch {
      /* private mode */
    }
  }, [events]);

  const legLive = useCallback(
    (leg: { playerId: string; market: StatKey; side: Side; line: number; custom?: boolean; eventId?: string | null }) => {
      const sport = sportOf(leg.playerId);
      if (!leg.eventId || !sport) return null;
      const ev = events[eventKey(sport, leg.eventId)];
      return ev ? legVerdict(leg, ev) : null;
    },
    [events, sportOf],
  );

  // 3. Settle open picks whose result is certain (never demo picks, never a status the user set).
  useEffect(() => {
    picks.forEach((p) => {
      if (p.demo || !p.eventId || (p.status !== 'saved' && p.status !== 'pending')) return;
      const ev = events[eventKey(p.sport, p.eventId)];
      if (!ev) return;
      const v = legVerdict(p, ev).verdict;
      if (v === 'won' || v === 'lost' || v === 'push' || v === 'void') updatePick(p.id, { status: v, autoSettled: true });
    });
  }, [events, picks, updatePick]);

  const value = useMemo(() => ({ legLive, polling }), [legLive, polling]);
  return <LiveCtx.Provider value={value}>{children}</LiveCtx.Provider>;
}

export function useLive(): LiveState {
  const ctx = useContext(LiveCtx);
  if (!ctx) throw new Error('useLive must be used inside LiveProvider');
  return ctx;
}
