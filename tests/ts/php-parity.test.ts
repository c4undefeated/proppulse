import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { summarize } from '../../src/lib/analytics';
import type { GameLog, Side } from '../../src/data/types';

/**
 * The same logs through src/lib/analytics.ts (summarize) and api/lib/analytics.php (pp_summarize)
 * must give the same hits / total / pushes / games / rate / avg / median / streak.
 */
const php = (cases: unknown): unknown[] =>
  JSON.parse(
    execFileSync('php', ['-r', `require '${resolve(__dirname, '../../api/lib/analytics.php')}'; $in = json_decode(stream_get_contents(STDIN), true); echo json_encode(array_map(fn ($c) => pp_summarize(array_map(fn ($v) => ['stats' => ['reb' => $v]], $c['values']), 'reb', (float) $c['line'], $c['side']), $in));`], {
      input: JSON.stringify(cases),
    }).toString(),
  );

let hasPhp = true;
try {
  execFileSync('php', ['-v']);
} catch {
  hasPhp = false;
}

describe.runIf(hasPhp)('TypeScript ↔ PHP hit-rate parity', () => {
  it('matches on 300 random samples (whole and half lines, both sides)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const cases = Array.from({ length: 300 }, () => {
      const line = Math.floor(rnd() * 8) + (rnd() < 0.5 ? 0 : 0.5);
      const values = Array.from({ length: Math.floor(rnd() * 21) }, () => Math.floor(rnd() * 12));
      return { line, side: (rnd() < 0.5 ? 'over' : 'under') as Side, values };
    });
    const out = php(cases) as Record<string, number>[];
    cases.forEach((c, i) => {
      const logs = c.values.map((v) => ({ stats: { reb: v } }) as unknown as GameLog);
      const ts = summarize(logs, 'reb', c.line, c.side);
      const p = out[i];
      expect([p.hits, p.total, p.pushes, p.games, p.streak]).toEqual([ts.hits, ts.total, ts.pushes, ts.games, ts.streak]);
      expect(p.rate).toBeCloseTo(ts.rate, 9);
      expect(p.avg).toBeCloseTo(ts.avg, 9);
      expect(p.median).toBeCloseTo(ts.median, 9);
    });
  });
});

describe.runIf(hasPhp)('TypeScript ↔ PHP model formula parity (backtest scores the same model the app shows)', () => {
  it('legProbability and shrinkLift match pp_bt_leg_probability and pp_bt_shrink_lift', async () => {
    const { legProbability, shrinkLift } = await import('../../src/lib/parlay');
    const cases: { hits: number; total: number; fair: number | null; lift: number; paired: number }[] = [];
    for (let total = 0; total <= 20; total += 4)
      for (let hits = 0; hits <= total; hits += 3)
        for (const fair of [null, 0.31, 0.5, 0.74]) cases.push({ hits, total, fair, lift: 0.3 + (hits + total) / 9, paired: total });
    const lib = resolve(__dirname, '../../api/lib');
    const out = JSON.parse(
      execFileSync('php', ['-r', `require '${lib}/bootstrap.php'; require '${lib}/backtest.php'; $in = json_decode(stream_get_contents(STDIN), true); echo json_encode(array_map(fn ($c) => [pp_bt_leg_probability($c['hits'], $c['total'], $c['fair'] === null ? null : (float) $c['fair']), pp_bt_shrink_lift((float) $c['lift'], $c['paired'])], $in));`], {
        input: JSON.stringify(cases),
        env: { ...process.env, PP_USE_MOCK_DATA: 'false' },
      }).toString(),
    ) as [number | null, number][];
    cases.forEach((c, i) => {
      const ts = legProbability(c.hits, c.total, c.fair);
      if (ts === null) expect(out[i][0]).toBeNull();
      else expect(out[i][0]).toBeCloseTo(ts, 12);
      expect(out[i][1]).toBeCloseTo(shrinkLift(c.lift, c.paired), 12);
    });
  });
});
