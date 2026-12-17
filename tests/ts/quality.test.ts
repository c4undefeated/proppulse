import { describe, expect, it } from 'vitest';
import { excludedNote, propIssues, splitReliable } from '../../src/lib/quality';
import { freshness } from '../../src/lib/freshness';
import type { PropLine } from '../../src/data/types';

const now = Date.parse('2026-12-17T12:00:00Z');
const live = (iso: string | null | undefined) => freshness(iso, 'api-mysql', 90, now);
const demo = (iso: string | null | undefined) => freshness(iso, 'api-mock', 90, now);
const prop = (id: string, updatedAt: string, warnings: PropLine['warnings'] = []): PropLine =>
  ({ id, playerId: id, market: 'pts', line: 20.5, openLine: 20.5, books: [], movement: [], updatedAt, warnings }) as PropLine;

describe('prop data issues', () => {
  it('a live price older than the stale threshold is an issue; a fresh one is not', () => {
    expect(propIssues(prop('a', '2026-12-17T09:00:00Z'), live)).toEqual(['stale']);
    expect(propIssues(prop('b', '2026-12-17T11:30:00Z'), live)).toEqual([]);
  });
  it('a player/game mismatch from the server is an issue', () => {
    expect(propIssues(prop('c', '2026-12-17T11:30:00Z', ['team-mismatch']), live)).toEqual(['team-mismatch']);
  });
  it('demo data is labelled simulated, never "stale" (nothing to exclude)', () => {
    expect(propIssues(prop('d', '2020-01-01T00:00:00Z'), demo)).toEqual([]);
  });
  it('rankings keep only reliable props and say what was left out', () => {
    const r = splitReliable([prop('a', '2026-12-17T09:00:00Z'), prop('b', '2026-12-17T11:30:00Z'), prop('c', '2026-12-17T08:00:00Z', ['team-mismatch'])], live);
    expect(r.ok.map((p) => p.id)).toEqual(['b']);
    expect(r.left).toBe(2);
    expect(r.excluded).toEqual({ stale: 2, 'team-mismatch': 1 });
    expect(excludedNote(r.excluded, r.left)).toBe('2 props left out of this ranking: 2 stale prices, 1 team / game mismatch.');
    expect(excludedNote({ stale: 0, 'team-mismatch': 0 }, 0)).toBeNull();
  });
});
