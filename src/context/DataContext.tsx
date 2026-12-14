import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ApiStatus, Dataset } from '../data/types';
import { buildIndex, type DataIndex } from '../lib/analytics';
import { loadDataset, type LoadedFrom, type LoadResult } from '../lib/dataSource';
import { freshness, isDemo, type Freshness } from '../lib/freshness';
import { LogoMark } from '../components/ui/Logo';
import { isStandalone } from '../lib/pwa';

const DEFAULT_STALE_MINUTES = 90;
/** Foreground resyncs closer together than this are skipped. */
const RESUME_MIN_GAP_MS = 60_000;

interface DataState {
  dataset: Dataset;
  index: DataIndex;
  from: LoadedFrom;
  /** True for every simulated source (bundled or API-served demo data). */
  demo: boolean;
  /** API failed in auto mode and the bundled demo data is shown instead. */
  fallbackReason?: string;
  status: ApiStatus | null;
  staleMinutes: number;
  /** Freshness of a timestamp under the current data mode. */
  fresh: (iso: string | null | undefined) => Freshness;
  /** True when a live dataset has no players / props yet. */
  empty: boolean;
  /** Hard reload: shows the loading shell. */
  reload: () => void;
  /** Background refresh: keeps the current screen and swaps the data in when it arrives. */
  refresh: () => Promise<void>;
  refreshing: boolean;
}

const DataCtx = createContext<DataState | null>(null);

function LoadingShell() {
  return (
    <div className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-6 lg:pl-28" aria-busy="true" aria-live="polite">
      <div className="flex h-14 items-center gap-3 rounded-full border border-white/[0.08] bg-surface/70 px-3">
        <LogoMark size={36} />
        <span className="text-sm text-muted">Loading PropPulse data…</span>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-24" />
        ))}
      </div>
      <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton h-56 rounded-bento" />
        ))}
      </div>
    </div>
  );
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LoadResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const current = useRef<LoadResult | null>(null);
  current.current = state;
  const inFlight = useRef<Promise<void> | null>(null);
  const lastLoad = useRef(0);

  const reload = useCallback(() => {
    setError(null);
    setState(null);
    setAttempt((a) => a + 1);
  }, []);

  const refresh = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current;
    setRefreshing(true);
    const run = loadDataset()
      .then((r) => {
        lastLoad.current = Date.now();
        const prev = current.current;
        // Never swap a live screen for the demo fallback: a failed background refresh keeps
        // the last good live data (its freshness badges still age honestly).
        if (prev && !isDemo(prev.from) && isDemo(r.from)) return;
        setState(r);
      })
      .catch(() => {
        /* keep what is on screen; the next refresh tries again */
      })
      .finally(() => {
        inFlight.current = null;
        setRefreshing(false);
      });
    inFlight.current = run;
    return run;
  }, []);

  useEffect(() => {
    let alive = true;
    loadDataset()
      .then((r) => {
        lastLoad.current = Date.now();
        if (alive) setState(r);
      })
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [attempt]);

  // Home Screen app: resync in the background whenever it returns to the foreground.
  useEffect(() => {
    if (!isStandalone()) return;
    const resume = () => {
      if (document.visibilityState !== 'visible' || !current.current) return;
      if (Date.now() - lastLoad.current < RESUME_MIN_GAP_MS) return;
      void refresh();
    };
    const onShow = (e: PageTransitionEvent) => e.persisted && resume();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', onShow);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', onShow);
    };
  }, [refresh]);

  const index = useMemo(() => (state ? buildIndex(state.dataset) : null), [state]);
  const value = useMemo<DataState | null>(() => {
    if (!state || !index) return null;
    const staleMinutes = state.status?.oddsStaleMinutes ?? DEFAULT_STALE_MINUTES;
    return {
      ...state,
      index,
      demo: isDemo(state.from),
      staleMinutes,
      fresh: (iso) => freshness(iso, state.from, staleMinutes),
      empty: state.dataset.players.length === 0 || state.dataset.props.length === 0,
      reload,
      refresh,
      refreshing,
    };
  }, [state, index, reload, refresh, refreshing]);

  if (error) {
    return (
      <div className="grid min-h-screen place-items-center p-6">
        <div className="bento max-w-md text-center" role="alert">
          <p className="font-display text-lg font-semibold text-neg">Couldn't load prop data</p>
          <p className="mt-2 text-sm text-muted">
            The PropPulse API didn't respond with usable data, and this build is set to API-only mode, so nothing is shown rather than guessing.
          </p>
          <p className="mt-3 break-words rounded-2xl bg-white/[0.04] px-3 py-2 font-mono text-xs text-slate-400">{error}</p>
          <button className="pill pill-volt mt-5" onClick={reload}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!value) return <LoadingShell />;

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export const useData = (): DataState => {
  const v = useContext(DataCtx);
  if (!v) throw new Error('useData must be used inside <DataProvider>');
  return v;
};
