/**
 * The landing page's product preview, computed with the app's own analytics from the bundled DEMO
 * dataset (simulated players' games and prices). Everything here is shown labelled "Sample data":
 * it is never presented as live odds or a current betting opportunity.
 */
import type { BookKey, Dataset, Player, Side, StatKey } from '../data/types';
import { MARKETS } from '../data/constants';
import { bestPrice, buildIndex, devig, edgeOf, propRow, sharpBook, trendOf, type EdgeBreakdown, type HitSummary, type Trend } from './analytics';
import { formOf, record, result, type FormSummary } from './games';
import { hitChance, legModel, pairLifts } from './parlay';

export interface SampleOdds {
  book: BookKey;
  line: number;
  price: number;
}

export interface Sample {
  /** Real dataset row, kept for the calculations; the page shows only the anonymous labels below. */
  player: Player;
  /** "Sample NBA player": demo stats are simulated, so no real person's name is attached to them. */
  playerLabel: string;
  sport: Player['sport'];
  market: StatKey;
  marketLabel: string;
  side: Side;
  line: number;
  l5: HitSummary;
  l10: HitSummary;
  l20: HitSummary;
  edge: EdgeBreakdown;
  odds: SampleOdds[];
  best: SampleOdds;
  /** Pinnacle no-vig fair probability for the side, when Pinnacle quotes this line. */
  fair: number | null;
  ev: number | null;
  trend: Trend;
  /** Last 10 values, oldest first (chart order). */
  recent: number[];
  parlay: {
    legs: { text: string; p: number }[];
    independent: number;
    adjusted: number;
    lift: number;
  } | null;
  form: { last5: ('W' | 'L' | 'D')[]; summary: FormSummary; meetings: number; record: string } | null;
}

const parseResult = (r: string): { pf: number; pa: number } | null => {
  const m = /(\d+)-(\d+)/.exec(r);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  // "W 27-20" / "L 17-24": the player's team score first.
  return r.startsWith('L') ? { pf: Math.min(a, b), pa: Math.max(a, b) } : { pf: Math.max(a, b), pa: Math.min(a, b) };
};

export function buildSample(d: Dataset): Sample | null {
  const index = buildIndex(d);
  // The strongest sample prop with a full 20-game record and a Pinnacle price (so every panel has data).
  const rows = d.props
    .map((p) => propRow(index, p))
    .filter((r): r is NonNullable<typeof r> => !!r && !!r.edge && r.l20.total >= 15 && r.prop.books.length >= 4 && !!sharpBook(r.prop))
    .filter((r) => !['tds', 'goals', 'dbl_dbl', 'trp_dbl'].includes(r.prop.market) && r.prop.line >= 1.5)
    .sort((a, b) => edgeOf(b) - edgeOf(a));
  const row = rows.find((r) => r.player.sport === 'NBA') ?? rows[0];
  if (!row || !row.edge) return null;

  const { prop, player, side } = row;
  const odds = prop.books
    .filter((b) => b.line === prop.line)
    .map((b) => ({ book: b.book, line: b.line, price: b[side] }))
    .sort((a, b) => b.price - a.price);
  const best = bestPrice(prop, side);
  const sharp = sharpBook(prop);
  const fair = sharp && sharp.line === prop.line ? devig(sharp.over, sharp.under, side) : null;
  const dec = best.odds > 0 ? 1 + best.odds / 100 : 1 + 100 / Math.abs(best.odds);
  const logs = index.logsByPlayer.get(player.id) ?? [];

  // Sample parlay: the sample dataset's strongest correlated pair, both legs at their best price.
  let parlay: Sample['parlay'] = null;
  for (const c of d.correlations) {
    const legs = c.legs.map((l) => {
      const p = index.props.get(`${l.playerId}:${l.market}`);
      if (!p || !p.books.length) return null;
      const bp = bestPrice(p, l.side);
      return { playerId: l.playerId, market: l.market, side: l.side, line: bp.line, odds: bp.odds };
    });
    if (legs.some((l) => !l)) continue;
    const ls = legs as NonNullable<(typeof legs)[number]>[];
    const models = ls.map((l) => legModel(index, l));
    const { pairs } = pairLifts(index, ls);
    if (!pairs.length || models.some((m) => m.p === null)) continue;
    const hc = hitChance(
      models.map((m) => m.p),
      pairs.map((p) => p.lift),
    );
    if (!parlay || hc.corrFactor > parlay.lift) {
      parlay = {
        legs: models.map((m) => ({
          text: `${m.leg.side === 'over' ? 'Over' : 'Under'} ${m.leg.line} ${MARKETS[m.leg.market]?.short ?? m.leg.market}`,
          p: m.p ?? 0,
        })),
        independent: hc.independent,
        adjusted: hc.adjusted,
        lift: hc.corrFactor,
      };
    }
  }

  // Sample form / head-to-head from the player's team results in the sample game logs.
  let form: Sample['form'] = null;
  const games = logs
    .map((l) => ({ l, s: parseResult(l.result) }))
    .filter((x): x is { l: (typeof logs)[number]; s: { pf: number; pa: number } } => !!x.s)
    .map(({ l, s }) => ({ date: l.date, opp: l.opponent, home: l.home, pf: s.pf, pa: s.pa, spread: null, total: null }));
  if (games.length >= 5) {
    const opp = player.nextGame.opponent;
    const h2h = games.filter((g) => g.opp === opp);
    const hs = formOf(h2h);
    form = {
      last5: games.slice(0, 5).map(result),
      summary: formOf(games, 10),
      meetings: h2h.length,
      record: record(hs),
    };
  }

  return {
    player,
    playerLabel: `Sample ${player.sport} player`,
    sport: player.sport,
    market: prop.market,
    marketLabel: MARKETS[prop.market]?.label ?? prop.market,
    side,
    line: prop.line,
    l5: row.l5,
    l10: row.l10,
    l20: row.l20,
    edge: row.edge,
    odds,
    best: { book: best.book, line: best.line, price: best.odds },
    fair,
    ev: fair !== null ? fair * dec - 1 : null,
    trend: trendOf(logs, prop.market),
    recent: [...row.recent].reverse(),
    parlay,
    form,
  };
}

/** Loads the bundled demo dataset (a separate chunk) and builds the sample. */
export async function loadSample(): Promise<Sample | null> {
  const { buildMockDataset } = await import('../data/mockData');
  return buildSample(buildMockDataset());
}
