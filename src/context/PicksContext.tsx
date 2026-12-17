import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { PickRecord } from '../data/types';
import { gameStarted } from '../lib/quality';

/**
 * Single-pick storage (My Picks → Single picks).
 *
 * Single picks live only in this browser's localStorage: they are never sent to the server and
 * nobody else can see them. A live-data pick with a known game settles itself in the browser from
 * PropLine's box score once its result is certain, including pushes (see LiveContext); demo data
 * never decides whether a real bet won, and the user can always change a status.
 *
 * Named parlays are different: they are stored on the server against the signed-in account and
 * settled there (ParlaysContext, api/parlays.php, api/lib/parlays.php).
 */
const STORAGE_KEY = 'proppulse.picks.v1';

type NewPick = Omit<PickRecord, 'id' | 'createdAt' | 'status' | 'settledAt' | 'note' | 'stake'> & Partial<Pick<PickRecord, 'status' | 'note' | 'stake'>>;

interface PicksState {
  picks: PickRecord[];
  save: (p: NewPick) => PickRecord;
  update: (id: string, patch: Partial<PickRecord>) => void;
  remove: (id: string) => void;
  /** An open (saved / pending) pick on the same player, market and side, if any. */
  findOpen: (playerId: string, market: string, side: string) => PickRecord | undefined;
  importPicks: (list: PickRecord[]) => number;
  storageOk: boolean;
}

const PicksCtx = createContext<PicksState | null>(null);

const STATUSES: PickRecord['status'][] = ['saved', 'pending', 'won', 'lost', 'push', 'void'];

const valid = (p: unknown): p is PickRecord => {
  if (!p || typeof p !== 'object') return false;
  const r = p as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.playerId === 'string' &&
    typeof r.market === 'string' &&
    (r.side === 'over' || r.side === 'under') &&
    typeof r.line === 'number' &&
    STATUSES.includes(r.status as PickRecord['status'])
  );
};

const restore = (): { picks: PickRecord[]; ok: boolean } => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return { picks: Array.isArray(parsed) ? parsed.filter(valid) : [], ok: true };
  } catch {
    return { picks: [], ok: false };
  }
};

const newId = () => `pk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function PicksProvider({ children }: { children: ReactNode }) {
  const [{ picks, ok }, setState] = useState(restore);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(picks));
    } catch {
      /* quota / private mode: picks stay in memory for this visit */
    }
  }, [picks]);

  // Keep several open tabs in step.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setState(restore());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const save = useCallback((p: NewPick): PickRecord => {
    // A live-data pick saved once its game has started is a historical log: kept, never counted.
    const late = p.late ?? (!p.demo && gameStarted(p.gameAt));
    const rec: PickRecord = { ...p, ...(late ? { late: true } : {}), id: newId(), createdAt: new Date().toISOString(), status: p.status ?? 'saved', settledAt: null, note: p.note ?? '', stake: p.stake ?? null };
    setState((s) => ({ ...s, picks: [rec, ...s.picks] }));
    return rec;
  }, []);

  const update = useCallback((id: string, patch: Partial<PickRecord>) => {
    setState((s) => ({
      ...s,
      picks: s.picks.map((p) => {
        if (p.id !== id) return p;
        const next = { ...p, ...patch, id: p.id };
        if (patch.status) next.settledAt = ['won', 'lost', 'push', 'void'].includes(patch.status) ? (p.settledAt ?? new Date().toISOString()) : null;
        return next;
      }),
    }));
  }, []);

  const remove = useCallback((id: string) => setState((s) => ({ ...s, picks: s.picks.filter((p) => p.id !== id) })), []);

  const findOpen = useCallback(
    (playerId: string, market: string, side: string) =>
      picks.find((p) => p.playerId === playerId && p.market === market && p.side === side && (p.status === 'saved' || p.status === 'pending')),
    [picks],
  );

  const importPicks = useCallback((list: PickRecord[]) => {
    const good = list.filter(valid);
    setState((s) => {
      const have = new Set(s.picks.map((p) => p.id));
      return { ...s, picks: [...good.filter((p) => !have.has(p.id)), ...s.picks] };
    });
    return good.length;
  }, []);

  const value = useMemo(() => ({ picks, save, update, remove, findOpen, importPicks, storageOk: ok }), [picks, save, update, remove, findOpen, importPicks, ok]);
  return <PicksCtx.Provider value={value}>{children}</PicksCtx.Provider>;
}

export const usePicks = (): PicksState => {
  const v = useContext(PicksCtx);
  if (!v) throw new Error('usePicks must be used inside <PicksProvider>');
  return v;
};
