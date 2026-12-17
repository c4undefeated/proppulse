import { describe, expect, it } from 'vitest';
import { excludedNote, gameStarted, propIssues, propStarted, splitReliable } from '../../src/lib/quality';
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
    expect(r.excluded).toEqual({ started: 0, stale: 2, 'team-mismatch': 1, 'history-incomplete': 0 });
    expect(excludedNote(r.excluded, r.left)).toBe('2 props left out of this ranking: 2 stale prices, 1 team / game mismatch.');
    expect(excludedNote({ started: 0, stale: 0, 'team-mismatch': 0, 'history-incomplete': 0 }, 0)).toBeNull();
  });
  it('a started game (server flag) is "In progress · Lines closed" and never ranked', () => {
    const p = prop('s', '2026-12-17T11:30:00Z', ['started']);
    expect(propIssues(p, live, now)).toEqual(['started']);
    const r = splitReliable([p, prop('b', '2026-12-17T11:30:00Z')], live, now);
    expect(r.ok.map((x) => x.id)).toEqual(['b']);
    expect(excludedNote(r.excluded, r.left)).toBe('1 prop left out of this ranking: 1 in progress · lines closed.');
  });
  it('a start time in the past counts as started even if a cached response lacks the flag', () => {
    const p = { ...prop('t', '2026-12-17T11:30:00Z'), startsAt: '2026-12-17T11:59:00Z' };
    expect(propStarted(p, now)).toBe(true);
    expect(propStarted({ ...p, startsAt: '2026-12-17T12:01:00Z' }, now)).toBe(false);
    // started outranks "stale": a closed line is expected to stop moving
    expect(propIssues({ ...p, updatedAt: '2026-12-17T08:00:00Z' }, live, now)).toEqual(['started']);
  });
  it('history-incomplete from the server is excluded from rankings', () => {
    const r = splitReliable([prop('h', '2026-12-17T11:30:00Z', ['history-incomplete'])], live, now);
    expect(r.ok).toEqual([]);
    expect(r.excluded['history-incomplete']).toBe(1);
  });
  it('gameStarted for device-saved picks', () => {
    expect(gameStarted('2026-12-17T11:00:00Z', now)).toBe(true);
    expect(gameStarted('2026-12-17T13:00:00Z', now)).toBe(false);
    expect(gameStarted(null, now)).toBe(false);
  });
});
