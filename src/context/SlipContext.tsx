import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SlipLeg } from '../data/types';

const STORAGE_KEY = 'proppulse.slip.v1';

interface Toast {
  id: number;
  text: string;
}

interface SlipState {
  legs: SlipLeg[];
  stake: number;
  setStake: (n: number) => void;
  has: (id: string) => boolean;
  add: (legs: SlipLeg | SlipLeg[], toast?: string) => void;
  remove: (id: string) => void;
  /** Change a leg in place without a toast (e.g. typing a custom leg's odds). */
  update: (id: string, patch: Partial<Omit<SlipLeg, 'id'>>) => void;
  toggle: (leg: SlipLeg) => void;
  clear: () => void;
  toast: Toast | null;
}

const SlipCtx = createContext<SlipState | null>(null);

const restore = (): { legs: SlipLeg[]; stake: number } => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { legs?: SlipLeg[]; stake?: number };
      return { legs: Array.isArray(parsed.legs) ? parsed.legs : [], stake: Number(parsed.stake) || 10 };
    }
  } catch {
    /* storage unavailable (private mode) — start empty */
  }
  return { legs: [], stake: 10 };
};

export function SlipProvider({ children }: { children: ReactNode }) {
  const initial = useRef(restore());
  const [legs, setLegs] = useState<SlipLeg[]>(initial.current.legs);
  const [stake, setStake] = useState<number>(initial.current.stake);
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ legs, stake }));
    } catch {
      /* ignore quota / private mode */
    }
  }, [legs, stake]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const notify = useCallback((text: string) => setToast({ id: Date.now(), text }), []);

  const add = useCallback(
    (input: SlipLeg | SlipLeg[], msg?: string) => {
      const incoming = Array.isArray(input) ? input : [input];
      setLegs((prev) => {
        const next = [...prev];
        incoming.forEach((leg) => {
          // One side per player-market: replace an existing opposite-side / different-book leg.
          const i = next.findIndex((l) => l.playerId === leg.playerId && l.market === leg.market);
          if (i >= 0) next[i] = leg;
          else next.push(leg);
        });
        return next;
      });
      notify(msg ?? (incoming.length > 1 ? `Stacked ${incoming.length} legs to slip` : 'Added to slip'));
    },
    [notify],
  );

  const remove = useCallback((id: string) => setLegs((prev) => prev.filter((l) => l.id !== id)), []);
  const update = useCallback(
    (id: string, patch: Partial<Omit<SlipLeg, 'id'>>) => setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l))),
    [],
  );
  const has = useCallback((id: string) => legs.some((l) => l.id === id), [legs]);
  const toggle = useCallback(
    (leg: SlipLeg) => {
      if (legs.some((l) => l.id === leg.id && l.book === leg.book)) {
        remove(leg.id);
        notify('Removed from slip');
      } else add(leg);
    },
    [legs, add, remove, notify],
  );
  const clear = useCallback(() => setLegs([]), []);

  const value = useMemo(
    () => ({ legs, stake, setStake, has, add, remove, update, toggle, clear, toast }),
    [legs, stake, has, add, remove, update, toggle, clear, toast],
  );
  return <SlipCtx.Provider value={value}>{children}</SlipCtx.Provider>;
}

export const useSlip = (): SlipState => {
  const v = useContext(SlipCtx);
  if (!v) throw new Error('useSlip must be used inside <SlipProvider>');
  return v;
};

export const legId = (playerId: string, market: string, side: string) => `${playerId}:${market}:${side}`;
