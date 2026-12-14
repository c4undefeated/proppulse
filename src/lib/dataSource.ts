import type { CorrelationPair, Dataset, DefenseRanking, GameLog, Player, PropLine } from '../data/types';

export type LoadedFrom = 'bundled-mock' | 'api-mock' | 'api-mysql';

const MODE = import.meta.env.VITE_DATA_SOURCE ?? 'auto';
const API_BASE = (import.meta.env.VITE_API_BASE ?? './api').replace(/\/$/, '');

interface PropsResponse {
  ok: boolean;
  source: 'mock' | 'mysql';
  generatedAt: string;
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

const fetchJson = async <T,>(url: string, timeoutMs = 6000): Promise<T> => {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('application/json')) throw new Error(`${url} → not JSON (${type || 'unknown'})`);
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
};

const loadFromApi = async (): Promise<{ dataset: Dataset; from: LoadedFrom }> => {
  const [props, logs] = await Promise.all([
    fetchJson<PropsResponse>(`${API_BASE}/get-props.php?sport=all`),
    fetchJson<LogsResponse>(`${API_BASE}/get-player-logs.php?player_id=all`),
  ]);
  if (!props.ok || !logs.ok || !Array.isArray(props.players) || !props.players.length) {
    throw new Error('API returned an empty or invalid payload');
  }
  return {
    dataset: {
      generatedAt: props.generatedAt,
      source: props.source,
      players: props.players,
      props: props.props,
      correlations: props.correlations ?? [],
      logs: logs.logs,
      defense: logs.defense,
    },
    from: props.source === 'mysql' ? 'api-mysql' : 'api-mock',
  };
};

const loadBundled = async (): Promise<{ dataset: Dataset; from: LoadedFrom }> => {
  const { buildMockDataset } = await import('../data/mockData');
  return { dataset: buildMockDataset(), from: 'bundled-mock' };
};

export const loadDataset = async (): Promise<{ dataset: Dataset; from: LoadedFrom; warning?: string }> => {
  if (MODE === 'mock') return loadBundled();
  try {
    return await loadFromApi();
  } catch (err) {
    if (MODE === 'api') throw err;
    const fallback = await loadBundled();
    return { ...fallback, warning: err instanceof Error ? err.message : String(err) };
  }
};
