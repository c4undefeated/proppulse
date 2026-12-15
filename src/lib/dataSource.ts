import type { ApiStatus, CorrelationPair, Dataset, DefenseRanking, GameLog, Player, PropLine } from '../data/types';
import { withCombos } from '../data/combos';

/**
 * Where the dataset on screen came from. The UI labels every mode:
 *   bundled-mock  demo data compiled into the app (no API involved)
 *   api-mock      demo data served by the PHP API (USE_MOCK_DATA = true)
 *   api-mysql     live data from MySQL, written by the sync providers
 */
export type LoadedFrom = 'bundled-mock' | 'api-mock' | 'api-mysql';

const MODE = import.meta.env.VITE_DATA_SOURCE ?? 'auto';
export const API_BASE = (import.meta.env.VITE_API_BASE ?? './api').replace(/\/$/, '');

interface PropsResponse {
  ok: boolean;
  source: 'mock' | 'mysql';
  generatedAt: string | null;
  players: Player[];
  props: PropLine[];
  correlations: CorrelationPair[];
}

interface LogsResponse {
  ok: boolean;
  source: 'mock' | 'mysql';
  logs: GameLog[];
  defense: DefenseRanking[];
}

export interface LoadResult {
  dataset: Dataset;
  from: LoadedFrom;
  /** Set when the API was expected but failed and bundled demo data is shown instead. */
  fallbackReason?: string;
  status: ApiStatus | null;
}

// Generous: ~700 KB of live props + game logs can take several seconds on a cellular connection, and
// timing out here means falling back to the demo dataset.
const DATA_TIMEOUT_MS = 20_000;

export class UnauthorizedError extends Error {
  constructor(url: string) {
    super(`${url} → sign-in required`);
    this.name = 'UnauthorizedError';
  }
}

export const fetchJson = async <T,>(url: string, timeoutMs = DATA_TIMEOUT_MS): Promise<T> => {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (res.status === 401) {
      // Members-only data and nobody (or no active membership) signed in: never show demo data
      // instead; the account check takes the visitor to the home page.
      window.dispatchEvent(new Event('pp:unauthorized'));
      throw new UnauthorizedError(url);
    }
    if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('application/json')) throw new Error(`${url} → not JSON (${type || 'unknown'})`);
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw new Error(`${url} timed out`);
    throw e;
  } finally {
    window.clearTimeout(timer);
  }
};

/** Status is informative only: a failure here never blocks the app. */
const loadStatus = async (): Promise<ApiStatus | null> => {
  try {
    const s = await fetchJson<ApiStatus>(`${API_BASE}/status.php`, 5000);
    return s && s.ok ? s : null;
  } catch {
    return null;
  }
};

const loadFromApi = async (): Promise<LoadResult> => {
  const [props, logs, status] = await Promise.all([
    fetchJson<PropsResponse>(`${API_BASE}/get-props.php?sport=all`),
    fetchJson<LogsResponse>(`${API_BASE}/get-player-logs.php?player_id=all`),
    loadStatus(),
  ]);
  if (!props.ok || !logs.ok || !Array.isArray(props.players) || !Array.isArray(props.props)) {
    throw new Error('API returned an invalid payload');
  }
  // An empty live database is a real state ("nothing synced yet"), not an error: it is shown as
  // such and never papered over with demo data.
  return {
    dataset: {
      generatedAt: props.generatedAt ?? null,
      source: props.source,
      players: props.players,
      props: props.props,
      correlations: props.correlations ?? [],
      logs: logs.logs ?? [],
      defense: logs.defense ?? [],
    },
    from: props.source === 'mysql' ? 'api-mysql' : 'api-mock',
    status,
  };
};

const loadBundled = async (): Promise<Omit<LoadResult, 'status'>> => {
  const { buildMockDataset } = await import('../data/mockData');
  return { dataset: buildMockDataset(), from: 'bundled-mock' };
};

const loadRaw = async (): Promise<LoadResult> => {
  if (MODE === 'mock') return { ...(await loadBundled()), status: null };
  try {
    return await loadFromApi();
  } catch (err) {
    if (MODE === 'api' || err instanceof UnauthorizedError) throw err;
    // Auto mode: keep the app usable, but say loudly that this is demo data (see DataBanner).
    const fallback = await loadBundled();
    return { ...fallback, status: null, fallbackReason: err instanceof Error ? err.message : String(err) };
  }
};

/** Loads the dataset and adds the combined markets (Rush + Rec Yds, …) derived from game logs. */
export const loadDataset = async (): Promise<LoadResult> => {
  const r = await loadRaw();
  return { ...r, dataset: withCombos(r.dataset) };
};
