import { BOOKS, TEAM_COUNT } from '../data/constants';
import type {
  BookKey,
  BookOdds,
  CorrelationPair,
  Dataset,
  GameLog,
  Player,
  PropLine,
  Side,
  StatKey,
} from '../data/types';

// ------------------------------------------------------------------------------- odds math
export const americanToDecimal = (a: number): number => (a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a));
export const americanToProb = (a: number): number => (a > 0 ? 100 / (a + 100) : Math.abs(a) / (Math.abs(a) + 100));
export const decimalToAmerican = (d: number): number => {
  if (d <= 1) return -10000;
  return d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1));
};
export const probToAmerican = (p: number): number => {
  const q = Math.min(0.995, Math.max(0.005, p));
  return q >= 0.5 ? Math.round((-100 * q) / (1 - q)) : Math.round((100 * (1 - q)) / q);
};
export const fmtOdds = (a: number): string => (a > 0 ? `+${a}` : `${a}`);
export const fmtPct = (p: number, digits = 0): string => `${(p * 100).toFixed(digits)}%`;
export const fmtNum = (n: number, digits = 1): string =>
  Number.isInteger(n) ? `${n}` : n.toFixed(digits).replace(/\.0$/, '');

/** Multiplicative de-vig of a two-way market → fair probability of `side`. */
export const devig = (over: number, under: number, side: Side): number => {
  const po = americanToProb(over);
  const pu = americanToProb(under);
  return side === 'over' ? po / (po + pu) : pu / (po + pu);
};

// ------------------------------------------------------------------------------- log math
export const isHit = (value: number, threshold: number, side: Side): boolean =>
  side === 'over' ? value >= threshold : value < threshold;

export const median = (vals: number[]): number => {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export const mean = (vals: number[]): number => (vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0);

export interface HitSummary {
  hits: number;
  total: number;
  rate: number;
  avg: number;
  median: number;
  streak: number; // consecutive hits from most recent game
}

/** `logs` must be sorted most-recent first. */
export const summarize = (logs: GameLog[], market: StatKey, threshold: number, side: Side): HitSummary => {
  const vals = logs.map((l) => l.stats[market]).filter((v): v is number => typeof v === 'number');
  const hits = vals.filter((v) => isHit(v, threshold, side)).length;
  let streak = 0;
  for (const v of vals) {
    if (isHit(v, threshold, side)) streak++;
    else break;
  }
  return {
    hits,
    total: vals.length,
    rate: vals.length ? hits / vals.length : 0,
    avg: mean(vals),
    median: median(vals),
    streak,
  };
};

export type Timeframe = 'L5' | 'L10' | 'L20' | 'H2H';

export const applyTimeframe = (logs: GameLog[], tf: Timeframe, opponent?: string): GameLog[] => {
  switch (tf) {
    case 'L5':
      return logs.slice(0, 5);
    case 'L10':
      return logs.slice(0, 10);
    case 'H2H':
      return logs.filter((l) => l.opponent === opponent);
    default:
      return logs.slice(0, 20);
  }
};

// ------------------------------------------------------------------------------- indexes
export interface DataIndex {
  players: Map<string, Player>;
  logsByPlayer: Map<string, GameLog[]>; // most-recent first
  props: Map<string, PropLine>; // `${playerId}:${market}`
  defense: Map<string, Partial<Record<StatKey, number>>>; // `${sport}:${team}:${position}`
}

export const buildIndex = (d: Dataset): DataIndex => {
  const logsByPlayer = new Map<string, GameLog[]>();
  d.logs.forEach((l) => {
    const arr = logsByPlayer.get(l.playerId) ?? [];
    arr.push(l);
    logsByPlayer.set(l.playerId, arr);
  });
  logsByPlayer.forEach((arr) => arr.sort((a, b) => b.date.localeCompare(a.date)));
  return {
    players: new Map(d.players.map((p) => [p.id, p])),
    logsByPlayer,
    props: new Map(d.props.map((p) => [`${p.playerId}:${p.market}`, p])),
    defense: new Map(d.defense.map((x) => [`${x.sport}:${x.team}:${x.position}`, x.ranks])),
  };
};

export const matchupRank = (idx: DataIndex, player: Player, market: StatKey): number | null =>
  idx.defense.get(`${player.sport}:${player.nextGame.opponent}:${player.position}`)?.[market] ?? null;

// ------------------------------------------------------------------------------- books
export interface BestPrice {
  book: BookKey;
  odds: number;
  line: number;
}

/** Best price for `side` among books quoting the consensus line (falls back to any line). */
export const bestPrice = (prop: PropLine, side: Side): BestPrice => {
  const atLine = prop.books.filter((b) => b.line === prop.line);
  const pool = atLine.length ? atLine : prop.books;
  const best = pool.reduce((a, b) => (americanToDecimal(b[side]) > americanToDecimal(a[side]) ? b : a));
  return { book: best.book, odds: best[side], line: best.line };
};

export const sharpBook = (prop: PropLine): BookOdds | undefined =>
  prop.books.find((b) => BOOKS[b.book].sharp) ?? prop.books.find((b) => b.line === prop.line);

// ------------------------------------------------------------------------------- edge score
export interface EdgeBreakdown {
  score: number; // 0–100
  hitPts: number;
  matchupPts: number;
  valuePts: number;
  impliedProb: number;
  valueEdge: number; // hit rate − implied probability
}

/**
 * Edge Score (0–100) = 45 × hit rate
 *                    + 30 × matchup softness (rank / N, inverted for unders)
 *                    + 25 × odds value   (hit rate − implied prob of best price, mapped −10%…+15% → 0…1)
 * Mirrored in api/lib/analytics.php so server-ranked feeds match the UI.
 */
export const edgeScore = (hitRate: number, rank: number | null, teams: number, side: Side, bestOdds: number): EdgeBreakdown => {
  const hitPts = 45 * hitRate;
  const r = rank ?? (teams + 1) / 2;
  const soft = (r - 1) / (teams - 1);
  const matchupPts = 30 * (side === 'over' ? soft : 1 - soft);
  const impliedProb = americanToProb(bestOdds);
  const valueEdge = hitRate - impliedProb;
  const valuePts = 25 * Math.min(1, Math.max(0, (valueEdge + 0.1) / 0.25));
  return {
    score: Math.round(Math.min(100, Math.max(0, hitPts + matchupPts + valuePts))),
    hitPts,
    matchupPts,
    valuePts,
    impliedProb,
    valueEdge,
  };
};

// ------------------------------------------------------------------------------- prop rows
export interface PropRow {
  prop: PropLine;
  player: Player;
  side: Side;
  l5: HitSummary;
  l10: HitSummary;
  l20: HitSummary;
  rank: number | null;
  best: BestPrice;
  edge: EdgeBreakdown;
  move: number; // current − open
  recent: number[]; // last 10 values (most recent first)
}

export const propRow = (idx: DataIndex, prop: PropLine, forcedSide?: Side): PropRow | null => {
  const player = idx.players.get(prop.playerId);
  if (!player) return null;
  const logs = idx.logsByPlayer.get(player.id) ?? [];
  const pick = (side: Side) => ({
    side,
    l5: summarize(logs.slice(0, 5), prop.market, prop.line, side),
    l10: summarize(logs.slice(0, 10), prop.market, prop.line, side),
    l20: summarize(logs.slice(0, 20), prop.market, prop.line, side),
  });
  const over = pick('over');
  const under = pick('under');
  const chosen = forcedSide ? (forcedSide === 'over' ? over : under) : over.l10.rate + over.l20.rate * 0.5 >= under.l10.rate + under.l20.rate * 0.5 ? over : under;
  const rank = matchupRank(idx, player, prop.market);
  const best = bestPrice(prop, chosen.side);
  return {
    prop,
    player,
    side: chosen.side,
    l5: chosen.l5,
    l10: chosen.l10,
    l20: chosen.l20,
    rank,
    best,
    edge: edgeScore(chosen.l10.rate, rank, TEAM_COUNT[player.sport], chosen.side, best.odds),
    move: prop.line - prop.openLine,
    recent: logs.slice(0, 10).map((l) => l.stats[prop.market] ?? 0),
  };
};

// ------------------------------------------------------------------------------- EV scanner
export interface EvRow {
  prop: PropLine;
  player: Player;
  side: Side;
  book: BookKey;
  odds: number;
  fairProb: number;
  fairOdds: number;
  ev: number; // expected return per 1 unit staked
  kelly: number; // quarter-Kelly fraction of bankroll
  modelHit: number; // L20 hit rate at the line
}

export const evRows = (idx: DataIndex, props: PropLine[]): EvRow[] => {
  const out: EvRow[] = [];
  props.forEach((prop) => {
    const player = idx.players.get(prop.playerId);
    const sharp = sharpBook(prop);
    if (!player || !sharp) return;
    const logs = idx.logsByPlayer.get(player.id) ?? [];
    (['over', 'under'] as Side[]).forEach((side) => {
      const fairProb = devig(sharp.over, sharp.under, side);
      prop.books
        .filter((b) => b.book !== sharp.book && b.line === sharp.line)
        .forEach((b) => {
          const dec = americanToDecimal(b[side]);
          const ev = fairProb * dec - 1;
          const kellyFull = (fairProb * dec - 1) / (dec - 1);
          out.push({
            prop,
            player,
            side,
            book: b.book,
            odds: b[side],
            fairProb,
            fairOdds: probToAmerican(fairProb),
            ev,
            kelly: Math.max(0, kellyFull / 4),
            modelHit: summarize(logs.slice(0, 20), prop.market, prop.line, side).rate,
          });
        });
    });
  });
  return out.sort((a, b) => b.ev - a.ev);
};

// ------------------------------------------------------------------------------- correlations
export interface CorrelationStats {
  pair: CorrelationPair;
  shared: number; // games where both legs have a value
  coHits: number;
  coHitRate: number;
  rateA: number;
  rateB: number;
  lift: number; // coHitRate / (rateA × rateB)
}

const legLine = (idx: DataIndex, playerId: string, market: StatKey, fallback?: number) =>
  idx.props.get(`${playerId}:${market}`)?.line ?? fallback ?? 0;

export const correlationStats = (
  idx: DataIndex,
  pair: CorrelationPair,
  lines?: Partial<Record<string, number>>,
): CorrelationStats => {
  const [a, b] = pair.legs;
  const la = lines?.[`${a.playerId}:${a.market}`] ?? legLine(idx, a.playerId, a.market);
  const lb = lines?.[`${b.playerId}:${b.market}`] ?? legLine(idx, b.playerId, b.market);
  const logsA = new Map((idx.logsByPlayer.get(a.playerId) ?? []).map((l) => [l.date, l]));
  const logsB = idx.logsByPlayer.get(b.playerId) ?? [];
  let shared = 0;
  let coHits = 0;
  let hitsA = 0;
  let hitsB = 0;
  logsB.forEach((lB) => {
    const lA = logsA.get(lB.date);
    const va = lA?.stats[a.market];
    const vb = lB.stats[b.market];
    if (va === undefined || vb === undefined) return;
    shared++;
    const ha = isHit(va, la, a.side);
    const hb = isHit(vb, lb, b.side);
    if (ha) hitsA++;
    if (hb) hitsB++;
    if (ha && hb) coHits++;
  });
  const rateA = shared ? hitsA / shared : 0;
  const rateB = shared ? hitsB / shared : 0;
  const coHitRate = shared ? coHits / shared : 0;
  return { pair, shared, coHits, coHitRate, rateA, rateB, lift: rateA && rateB ? coHitRate / (rateA * rateB) : 1 };
};

/** Co-hit stats for two arbitrary legs (used by the slip builder). */
export const legPairStats = (
  idx: DataIndex,
  a: { playerId: string; market: StatKey; side: Side; line: number },
  b: { playerId: string; market: StatKey; side: Side; line: number },
): CorrelationStats | null => {
  const pair: CorrelationPair = {
    id: 'adhoc',
    label: '',
    note: '',
    legs: [
      { playerId: a.playerId, market: a.market, side: a.side },
      { playerId: b.playerId, market: b.market, side: b.side },
    ],
  };
  const s = correlationStats(idx, pair, { [`${a.playerId}:${a.market}`]: a.line, [`${b.playerId}:${b.market}`]: b.line });
  return s.shared >= 5 ? s : null;
};
