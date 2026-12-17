import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LegResult, NewParlayLeg, Parlay, ParlayStats } from '../data/types';
import { fetchParlays, isSettled, ParlayError, saveParlay } from '../lib/parlays';
import { LIVE_LEAD_MS, LIVE_TAIL_MS } from '../lib/live';

/**
 * Named parlays, kept on the PropPulse server under the signed-in account (api/parlays.php), so
 * they follow you to any device. The server settles legs from the box score and works out each
 * parlay's status; this context only reads that back. While one of your parlays has a game about
 * to start or in progress, it re-reads once a minute (only while the app is on screen).
 */
const POLL_MS = 60_000;

export interface ParlayActionResult {
  ok: boolean;
  /** Plain-English reason when not ok. */
  error?: string;
  /** "duplicate": the same open prop is in another parlay; retry with allowDuplicate to confirm. */
  code?: string;
  id?: number;
}

interface ParlaysState {
  parlays: Parlay[];
  stats: ParlayStats | null;
  /** First load still running. */
  loading: boolean;
  /** Why the list could not be read (offline, server down). */
  error: string | null;
  /** A change is being saved. */
  busy: boolean;
  reload: () => Promise<void>;
  create: (name: string, legs?: NewParlayLeg[], allowDuplicate?: boolean, historical?: boolean) => Promise<ParlayActionResult>;
  rename: (id: number, name: string) => Promise<ParlayActionResult>;
  remove: (id: number) => Promise<ParlayActionResult>;
  /** historical: log a leg whose game already started (kept, never counted in the record). */
  addLeg: (parlayId: number, leg: NewParlayLeg, allowDuplicate?: boolean, historical?: boolean) => Promise<ParlayActionResult>;
  removeLeg: (legId: number) => Promise<ParlayActionResult>;
  moveLeg: (legId: number, toParlayId: number) => Promise<ParlayActionResult>;
  setLegResult: (legId: number, result: LegResult) => Promise<ParlayActionResult>;
}

const Ctx = createContext<ParlaysState | null>(null);

export function ParlaysProvider({ children }: { children: ReactNode }) {
  const [parlays, setParlays] = useState<Parlay[]>([]);
  const [stats, setStats] = useState<ParlayStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await fetchParlays();
      if (n !== seq.current) return; // a newer read is on its way
      setParlays(r.parlays);
      setStats(r.stats);
      setError(null);
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error && /timed out|Failed to fetch|NetworkError/i.test(e.message) ? "Couldn't reach PropPulse to load your parlays." : 'Your parlays could not be loaded right now.');
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Re-read once a minute while a game of an unsettled parlay is about to start or on.
  const live = useMemo(() => {
    const now = Date.now();
    return parlays.some(
      (p) =>
        !isSettled(p.status) &&
        p.legs.some((l) => l.result === 'pending' && l.startsAt && now >= Date.parse(l.startsAt) - LIVE_LEAD_MS && now <= Date.parse(l.startsAt) + LIVE_TAIL_MS),
    );
  }, [parlays]);
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && void reload();
    document.addEventListener('visibilitychange', onVisible);
    const t = live ? window.setInterval(() => document.visibilityState === 'visible' && void reload(), POLL_MS) : undefined;
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (t) window.clearInterval(t);
    };
  }, [live, reload]);

  const run = useCallback(
    async (body: Record<string, unknown>): Promise<ParlayActionResult> => {
      setBusy(true);
      try {
        const r = await saveParlay(body);
        await reload();
        return { ok: true, id: r.id };
      } catch (e) {
        if (e instanceof ParlayError) {
          if (e.status === 404) void reload(); // it changed on another device
          return { ok: false, error: e.message, code: e.code };
        }
        return { ok: false, error: 'Something went wrong. Try again.' };
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const value = useMemo<ParlaysState>(
    () => ({
      parlays,
      stats,
      loading,
      error,
      busy,
      reload,
      create: (name, legs = [], allowDuplicate = false, historical = false) => run({ action: 'create', name, legs, allowDuplicate, historical }),
      rename: (id, name) => run({ action: 'rename', id, name }),
      remove: (id) => run({ action: 'delete', id }),
      addLeg: (parlayId, leg, allowDuplicate = false, historical = false) => run({ action: 'addLeg', parlayId, leg, allowDuplicate, historical }),
      removeLeg: (legId) => run({ action: 'removeLeg', legId }),
      moveLeg: (legId, toParlayId) => run({ action: 'moveLeg', legId, toParlayId }),
      setLegResult: (legId, result) => run({ action: 'setLegResult', legId, result }),
    }),
    [parlays, stats, loading, error, busy, reload, run],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useParlays = (): ParlaysState => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useParlays must be used inside <ParlaysProvider>');
  return v;
};
