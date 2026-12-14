import type { LoadedFrom } from './dataSource';

export type FreshKind = 'demo' | 'fresh' | 'aging' | 'stale' | 'unknown';

export interface Freshness {
  kind: FreshKind;
  /** Short badge text: "Simulated", "2m ago", "Stale · 3h ago". */
  label: string;
  /** Sentence for tooltips / screen readers. */
  detail: string;
}

export const isDemo = (from: LoadedFrom) => from !== 'api-mysql';

const MIN = 60_000;

export const relTime = (iso: string, now = Date.now()): string => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'unknown';
  const d = now - t;
  if (d < 0) return 'just now';
  if (d < MIN) return 'just now';
  if (d < 60 * MIN) return `${Math.round(d / MIN)}m ago`;
  if (d < 48 * 60 * MIN) return `${Math.round(d / (60 * MIN))}h ago`;
  return `${Math.round(d / (24 * 60 * MIN))}d ago`;
};

export const absTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * Freshness of a price/line captured at `iso`.
 * Demo data is never "fresh": it is a simulated snapshot and labelled as such.
 * Live data ages through fresh → aging (≥ ½ the threshold) → stale (≥ threshold).
 */
export const freshness = (iso: string | null | undefined, from: LoadedFrom, staleMinutes: number, now = Date.now()): Freshness => {
  if (isDemo(from)) {
    return {
      kind: 'demo',
      label: 'Simulated',
      detail: iso ? `Simulated demo snapshot (${absTime(iso)}). Not live sportsbook data.` : 'Simulated demo data. Not live sportsbook data.',
    };
  }
  if (!iso || Number.isNaN(Date.parse(iso))) {
    return { kind: 'unknown', label: 'Time unknown', detail: 'No capture time was recorded for this price, so its freshness cannot be confirmed.' };
  }
  const ageMin = (now - Date.parse(iso)) / MIN;
  const rel = relTime(iso, now);
  if (ageMin >= staleMinutes) {
    return { kind: 'stale', label: `Stale · ${rel}`, detail: `Last captured ${absTime(iso)} (${rel}). Prices may have changed since.` };
  }
  if (ageMin >= staleMinutes / 2) {
    return { kind: 'aging', label: rel, detail: `Captured ${absTime(iso)} (${rel}).` };
  }
  return { kind: 'fresh', label: rel, detail: `Captured ${absTime(iso)} (${rel}).` };
};
