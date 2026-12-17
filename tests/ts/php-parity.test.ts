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
