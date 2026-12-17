import { describe, expect, it } from 'vitest';
import { correlationStats, isHit, isPush, legPairStats, summarize, type DataIndex } from '../../src/lib/analytics';
import { legVerdict, type LiveEvent } from '../../src/lib/live';
import { legModel } from '../../src/lib/parlay';
import type { CorrelationPair, GameLog, Player, StatKey } from '../../src/data/types';

let n = 0;
const log = (playerId: string, date: string, stats: Partial<Record<StatKey, number>>, team = 'AAA', opponent = 'BBB'): GameLog => ({
  id: `g${++n}`,
  playerId,
  date,
  season: 2026,
  team,
  opponent,
  home: true,
  result: 'W 1-0',
  minutes: 30,
  snaps: null,
  snapPct: null,
  stats,
  absences: [],
});
/** Most recent first, one game a day going back from Jan 31. */
const series = (values: number[], market: StatKey = 'reb', playerId = 'a') =>
  values.map((v, i) => log(playerId, `2026-01-${String(31 - i).padStart(2, '0')}`, { [market]: v }));

describe('isPush / isHit (sportsbook line)', () => {
  it('an exact landing on a whole-number line is a push, neither a hit nor a miss', () => {
    expect(isPush(20, 20)).toBe(true);
    expect(isHit(20, 20, 'over')).toBe(false);
    expect(isHit(20, 20, 'under')).toBe(false);
  });
  it('over wins only above the line, under only below it', () => {
    expect(isHit(21, 20, 'over')).toBe(true);
    expect(isHit(19, 20, 'over')).toBe(false);
    expect(isHit(19, 20, 'under')).toBe(true);
    expect(isHit(21, 20, 'under')).toBe(false);
  });
  it('a half-point line can never push', () => {
    expect(isPush(6.5, 6.5)).toBe(false);
    expect(isPush(7, 6.5)).toBe(false);
    expect(isHit(7, 6.5, 'over')).toBe(true);
    expect(isHit(6, 6.5, 'under')).toBe(true);
  });
});

describe('isPush / isHit (inclusive research threshold, custom "≥ / <" legs)', () => {
  it('never pushes; over wins at the threshold, under below it', () => {
    expect(isPush(20, 20, true)).toBe(false);
    expect(isHit(20, 20, 'over', true)).toBe(true);
    expect(isHit(20, 20, 'under', true)).toBe(false);
    expect(isHit(19, 20, 'under', true)).toBe(true);
  });
});

describe('summarize', () => {
  it('whole-number over: pushes leave the denominator but stay in avg, median and games', () => {
    const s = summarize(series([20, 21, 19, 20, 22]), 'reb', 20, 'over');
    expect(s).toMatchObject({ hits: 2, total: 3, pushes: 2, games: 5 });
    expect(s.rate).toBeCloseTo(2 / 3);
    expect(s.avg).toBeCloseTo(20.4);
    expect(s.median).toBe(20);
  });
  it('whole-number under: exact line is a push', () => {
    const s = summarize(series([20, 19, 21, 20, 18]), 'reb', 20, 'under');
    expect(s).toMatchObject({ hits: 2, total: 3, pushes: 2, games: 5 });
    expect(s.rate).toBeCloseTo(2 / 3);
  });
  it('half-point line: no pushes', () => {
    const s = summarize(series([7, 6, 8]), 'reb', 6.5, 'over');
    expect(s).toMatchObject({ hits: 2, total: 3, pushes: 0, games: 3 });
  });
  it('only pushes: no decided games, rate 0 (not NaN), average still reported', () => {
    const s = summarize(series([20, 20]), 'reb', 20, 'over');
    expect(s).toMatchObject({ hits: 0, total: 0, pushes: 2, games: 2, rate: 0, avg: 20, median: 20, streak: 0 });
  });
  it('a push neither extends nor breaks a streak', () => {
    expect(summarize(series([20, 22, 21, 18]), 'reb', 20, 'over').streak).toBe(2);
    expect(summarize(series([22, 20, 21, 18]), 'reb', 20, 'over').streak).toBe(2);
    expect(summarize(series([18, 20, 21]), 'reb', 20, 'over').streak).toBe(0);
  });
  it('L5 / L10 / L20 windows each count their own pushes', () => {
    const logs = series([20, 21, 22, 19, 20, 21, 21, 20, 18, 23, 20, 20]);
    const l5 = summarize(logs.slice(0, 5), 'reb', 20, 'over');
    const l10 = summarize(logs.slice(0, 10), 'reb', 20, 'over');
    const l20 = summarize(logs.slice(0, 20), 'reb', 20, 'over');
    expect([l5.pushes, l5.total, l5.hits]).toEqual([2, 3, 2]);
    expect([l10.pushes, l10.total, l10.hits]).toEqual([3, 7, 5]);
    expect([l20.pushes, l20.total, l20.games]).toEqual([5, 7, 12]);
  });
  it('inclusive mode counts the threshold as a hit for overs (no pushes)', () => {
    const s = summarize(series([20, 21, 19, 20, 22]), 'reb', 20, 'over', true);
    expect(s).toMatchObject({ hits: 4, total: 5, pushes: 0, games: 5 });
  });
  it('games without the stat are left out entirely', () => {
    const logs = [...series([21]), log('a', '2026-01-01', {})];
    expect(summarize(logs, 'reb', 20, 'over')).toMatchObject({ total: 1, games: 1 });
  });
});

const player = (id: string, team: string): Player => ({ id, team, sport: 'NBA', name: id, nextGame: { opponent: 'BBB', startsAt: '' } }) as unknown as Player;
const indexOf = (logs: GameLog[], players: Player[]): DataIndex => {
  const logsByPlayer = new Map<string, GameLog[]>();
  logs.forEach((l) => logsByPlayer.set(l.playerId, [...(logsByPlayer.get(l.playerId) ?? []), l]));
  logsByPlayer.forEach((arr) => arr.sort((a, b) => b.date.localeCompare(a.date)));
  return { players: new Map(players.map((p) => [p.id, p])), logsByPlayer, props: new Map(), defense: new Map() };
};
const pair: CorrelationPair = {
  id: 't',
  label: '',
  note: '',
  legs: [
    { playerId: 'a', market: 'reb', side: 'over' },
    { playerId: 'b', market: 'reb', side: 'over' },
  ],
};

describe('correlationStats', () => {
  const logs = [
    log('a', '2026-01-01', { reb: 20 }), log('b', '2026-01-01', { reb: 21 }, 'AAA'), // A pushes
    log('a', '2026-01-02', { reb: 22 }), log('b', '2026-01-02', { reb: 20 }, 'AAA'), // B pushes
    log('a', '2026-01-03', { reb: 18 }), log('b', '2026-01-03', { reb: 25 }, 'AAA'), // decided
  ];
  const idx = indexOf(logs, [player('a', 'AAA'), player('b', 'AAA')]);
  it('pushes leave each leg’s own denominator and the co-hit denominator', () => {
    const s = correlationStats(idx, pair, { 'a:reb': 20, 'b:reb': 20 });
    expect(s).toMatchObject({ shared: 3, pushesA: 1, pushesB: 1, paired: 1, coHits: 0 });
    expect(s.rateA).toBeCloseTo(0.5);
    expect(s.rateB).toBe(1);
  });
  it('half-point lines: every shared game is paired', () => {
    const s = correlationStats(idx, pair, { 'a:reb': 19.5, 'b:reb': 19.5 });
    expect(s).toMatchObject({ shared: 3, paired: 3, pushesA: 0, pushesB: 0, coHits: 2 });
  });
  it('custom (inclusive) legs never push', () => {
    const s = correlationStats(idx, pair, { 'a:reb': 20, 'b:reb': 20 }, { 'a:reb': true, 'b:reb': true });
    expect(s).toMatchObject({ shared: 3, paired: 3, coHits: 2 });
  });
  it('legPairStats needs 5 decided (paired) games, not 5 shared ones', () => {
    const many: GameLog[] = [];
    for (let d = 1; d <= 6; d++) {
      const date = `2026-02-${String(d).padStart(2, '0')}`;
      // Two of the six shared games are pushes for A → only 4 paired.
      many.push(log('a', date, { reb: d <= 2 ? 20 : 25 }), log('b', date, { reb: 25 }, 'AAA'));
    }
    const i2 = indexOf(many, [player('a', 'AAA'), player('b', 'AAA')]);
    const a = { playerId: 'a', market: 'reb' as StatKey, side: 'over' as const, line: 20 };
    const b = { playerId: 'b', market: 'reb' as StatKey, side: 'over' as const, line: 20 };
    expect(legPairStats(i2, a, b)).toBeNull();
    expect(legPairStats(i2, { ...a, line: 19.5 }, b)?.paired).toBe(6);
  });
});

describe('legVerdict (live / final settlement of a slip leg or single pick)', () => {
  const ev = (status: string, reb?: number): LiveEvent => ({ sport: 'NBA', eventId: 'e', status, players: reb === undefined ? {} : { a: { reb } } });
  const leg = { playerId: 'a', market: 'reb' as StatKey, side: 'over' as const, line: 20 };
  it('final exact landing on a whole-number line is a push', () => {
    expect(legVerdict(leg, ev('final', 20)).verdict).toBe('push');
    expect(legVerdict({ ...leg, side: 'under' }, ev('final', 20)).verdict).toBe('push');
  });
  it('final above/below decides as usual', () => {
    expect(legVerdict(leg, ev('final', 21)).verdict).toBe('won');
    expect(legVerdict(leg, ev('final', 19)).verdict).toBe('lost');
    expect(legVerdict({ ...leg, side: 'under' }, ev('final', 19)).verdict).toBe('won');
  });
  it('in progress: reaching a whole-number line is not yet a win for the over (or a loss for the under)', () => {
    expect(legVerdict(leg, ev('in_progress', 20)).verdict).toBe('live');
    expect(legVerdict({ ...leg, side: 'under' }, ev('in_progress', 20)).verdict).toBe('live');
    expect(legVerdict(leg, ev('in_progress', 21)).verdict).toBe('won');
    expect(legVerdict({ ...leg, side: 'under' }, ev('in_progress', 21)).verdict).toBe('lost');
  });
  it('custom ≥ legs are decided at the threshold and never push', () => {
    expect(legVerdict({ ...leg, custom: true }, ev('in_progress', 20)).verdict).toBe('won');
    expect(legVerdict({ ...leg, custom: true }, ev('final', 20)).verdict).toBe('won');
    expect(legVerdict({ ...leg, side: 'under', custom: true }, ev('final', 20)).verdict).toBe('lost');
  });
  it('did not play / called off is void', () => {
    expect(legVerdict(leg, ev('final')).verdict).toBe('void');
    expect(legVerdict(leg, ev('postponed', 25)).verdict).toBe('void');
  });
});

describe('legModel (slip hit chance)', () => {
  const idx = indexOf(series([20, 20, 21, 19]), [player('a', 'AAA')]);
  it('a posted whole-number line excludes pushes from the sample', () => {
    const m = legModel(idx, { playerId: 'a', market: 'reb', side: 'over', line: 20, odds: null });
    expect(m.hit).toMatchObject({ hits: 1, total: 2, pushes: 2 });
    expect(m.p).toBeCloseTo((1 + 1) / (2 + 2));
  });
  it('a custom ≥ leg counts the threshold as a hit', () => {
    const m = legModel(idx, { playerId: 'a', market: 'reb', side: 'over', line: 20, odds: null, custom: true });
    expect(m.hit).toMatchObject({ hits: 3, total: 4, pushes: 0 });
  });
});
