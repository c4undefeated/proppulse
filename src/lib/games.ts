import type { BookKey, Game, GameLineQuote } from '../data/types';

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
export const isOver = (g: Game) => ['final', 'cancelled', 'postponed', 'expired', 'retired', 'walkover'].includes(g.status);
/** Started by the clock, even if no score update has said so yet. */
export const hasStarted = (g: Game, now = Date.now()) => isLive(g) || isOver(g) || Date.parse(g.startsAt) <= now;
