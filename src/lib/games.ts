import type { BookKey, Game, GameLineQuote, TeamResult } from '../data/types';

/** The line shown for one side: the point most books quote, at the best price among them. */
export interface SideLine {
  point: number | null;
  price: number;
  book: BookKey;
  /** Books quoting this side (any point). */
  books: number;
  /** Consensus point / median price when the line was first stored. */
  openPoint: number | null;
  openPrice: number;
}

export interface GameSummary {
  ml: { home?: SideLine; away?: SideLine; draw?: SideLine };
  spread: { home?: SideLine; away?: SideLine };
  total: { over?: SideLine; under?: SideLine };
}

const mode = (xs: (number | null)[]): number | null => {
  const counts = new Map<number | null, number>();
  xs.forEach((x) => counts.set(x, (counts.get(x) ?? 0) + 1));
  let best: number | null = null;
  let n = -1;
  // Ties: the point closest to zero (the less extreme line).
  counts.forEach((c, x) => {
    if (c > n || (c === n && Math.abs(x ?? 0) < Math.abs(best ?? 0))) {
      best = x;
      n = c;
    }
  });
  return best;
};

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

/** Higher American odds pay more for the same stake. */
const better = (a: number, b: number) => a > b;

export function sideLine(quotes: GameLineQuote[]): SideLine | undefined {
  if (!quotes.length) return undefined;
  const point = mode(quotes.map((q) => q.point));
  const at = quotes.filter((q) => q.point === point);
  const best = at.reduce((x, q) => (better(q.price, x.price) ? q : x), at[0]);
  return {
    point,
    price: best.price,
    book: best.book,
    books: quotes.length,
    openPoint: mode(quotes.map((q) => q.openPoint)),
    openPrice: median(quotes.map((q) => q.openPrice)),
  };
}

export function summarize(g: Game): GameSummary {
  const pick = (market: GameLineQuote['market'], side: GameLineQuote['side']) => sideLine(g.lines.filter((l) => l.market === market && l.side === side));
  return {
    ml: { home: pick('h2h', 'home'), away: pick('h2h', 'away'), draw: pick('h2h', 'draw') },
    spread: { home: pick('spreads', 'home'), away: pick('spreads', 'away') },
    total: { over: pick('totals', 'over'), under: pick('totals', 'under') },
  };
}

export const isLive = (g: Game) => g.status === 'in_progress';

/** "Q3 · 6:02", "End of Q1", "Halftime", or "Live" when the feed gives no period. */
export function liveLabel(g: Pick<Game, 'period' | 'clock'>): string {
  const period = g.period?.trim() || '';
  const clock = g.clock?.trim() || '';
  if (!period) return clock ? `Live · ${clock}` : 'Live';
  if (/^(0+:)?0+(\.0+)?$/.test(clock) || /^(0+:)?00$/.test(clock)) return /^(Q|P)\d$|^OT\d*$/.test(period) ? `End of ${period}` : period;
  return clock ? `${period} · ${clock}` : period;
}
export const isOver = (g: Game) => ['final', 'cancelled', 'postponed', 'expired', 'retired', 'walkover'].includes(g.status);
/** Started by the clock, even if no score update has said so yet. */
export const hasStarted = (g: Game, now = Date.now()) => isLive(g) || isOver(g) || Date.parse(g.startsAt) <= now;

export type Res = 'W' | 'L' | 'D';
export const result = (r: TeamResult): Res => (r.pf > r.pa ? 'W' : r.pf < r.pa ? 'L' : 'D');

export interface FormSummary {
  games: number;
  w: number;
  l: number;
  d: number;
  /** e.g. "W3" (empty with no games). */
  streak: string;
  pf: number;
  pa: number;
  /** Against the spread / over-under, only over games with a stored closing line. */
  ats: { w: number; l: number; p: number };
  ou: { o: number; u: number; p: number };
}

export function formOf(rows: TeamResult[], n = rows.length): FormSummary {
  const xs = rows.slice(0, n);
  const out: FormSummary = { games: xs.length, w: 0, l: 0, d: 0, streak: '', pf: 0, pa: 0, ats: { w: 0, l: 0, p: 0 }, ou: { o: 0, u: 0, p: 0 } };
  xs.forEach((r) => {
    const res = result(r);
    if (res === 'W') out.w++;
    else if (res === 'L') out.l++;
    else out.d++;
    out.pf += r.pf / xs.length;
    out.pa += r.pa / xs.length;
    if (r.spread !== null) {
      const m = r.pf + r.spread - r.pa;
      if (m > 0) out.ats.w++;
      else if (m < 0) out.ats.l++;
      else out.ats.p++;
    }
    if (r.total !== null) {
      const t = r.pf + r.pa;
      if (t > r.total) out.ou.o++;
      else if (t < r.total) out.ou.u++;
      else out.ou.p++;
    }
  });
  if (xs.length) {
    const first = result(xs[0]);
    let k = 0;
    while (k < xs.length && result(xs[k]) === first) k++;
    out.streak = `${first}${k}`;
  }
  return out;
}

/** "6-4" (or "5-2-3" W-D-L when draws happen). */
export const record = (f: { w: number; l: number; d: number }) => (f.d ? `${f.w}-${f.d}-${f.l}` : `${f.w}-${f.l}`);
