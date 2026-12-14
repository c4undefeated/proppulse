import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Dataset } from '../data/types';
import { buildIndex, type DataIndex } from '../lib/analytics';
import { loadDataset, type LoadedFrom } from '../lib/dataSource';

interface DataState {
  dataset: Dataset;
  index: DataIndex;
  from: LoadedFrom;
  warning?: string;
}

const DataCtx = createContext<DataState | null>(null);

export function DataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ dataset: Dataset; from: LoadedFrom; warning?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadDataset()
      .then((r) => alive && setState(r))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  const value = useMemo<DataState | null>(
    () => (state ? { ...state, index: buildIndex(state.dataset) } : null),
    [state],
  );

  if (error) {
    return (
      <div className="grid min-h-screen place-items-center p-6">
        <div className="bento max-w-md text-center">
          <p className="font-display text-lg font-semibold text-coral">Couldn't load prop data</p>
          <p className="mt-2 text-sm text-white/60">{error}</p>
          <button className="pill pill-volt mt-5" onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!value) {
    return (
      <div className="grid min-h-screen place-items-center">
        <div className="flex flex-col items-center gap-4">
          <div className="h-14 w-14 animate-pulse rounded-2xl border border-white/10 bg-carbon shadow-volt" />
          <p className="text-sm text-white/50">Loading props…</p>
        </div>
      </div>
    );
  }

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export const useData = (): DataState => {
  const v = useContext(DataCtx);
  if (!v) throw new Error('useData must be used inside <DataProvider>');
  return v;
};
