import type { SlipLeg } from '../data/types';
import { americanToProb, devig, legPairStats, sharpBook, summarize, type CorrelationStats, type DataIndex } from './analytics';
import { gameKey } from './format';

/** The leg fields the hit-chance model reads. */
export type ModelLeg = Pick<SlipLeg, 'playerId' | 'market' | 'side' | 'line' | 'odds' | 'custom'>;

/**
 * One leg's model probability: its L20 hit rate blended with the market (Pinnacle no-vig at the same
 * line when quoted, otherwise the price's implied probability), weighted by sample size.
 */
export function legModel<L extends ModelLeg>(index: DataIndex, leg: L) {
  const player = index.players.get(leg.playerId);
  const prop = index.props.get(`${leg.playerId}:${leg.market}`);
  const logs = index.logsByPlayer.get(leg.playerId) ?? [];
  // A posted line pushes on an exact whole-number landing; a custom "≥ / <" leg never does.
  const hit = summarize(logs.slice(0, 20), leg.market, leg.line, leg.side, !!leg.custom);
  const sharp = prop ? sharpBook(prop) : undefined;
  const sharpFair = sharp && sharp.line === leg.line ? devig(sharp.over, sharp.under, leg.side) : null;
  const implied = leg.odds !== null ? americanToProb(leg.odds) : null;
  // Market anchor: sharp no-vig when available, otherwise this price's implied probability.
  const fair = sharpFair ?? implied;
  // Blend sample hit rate with the market anchor (sample-size weighted) to tame small-sample noise.
  // A custom leg with no price has no anchor: its own record, kept off 0% / 100% by one
  // imaginary hit and miss ((hits + 1) / (games + 2)), so 20/20 reads 95%, not a certainty.
  const p = legProbability(hit.hits, hit.total, fair);
  return { leg, player, prop, hit, implied, sharpFair, p };
}

/**
 * The leg probability formula (mirrored by pp_bt_leg_probability in api/lib/backtest.php, which the
 * backtest scores): sample hit rate (pushes excluded) blended with the market anchor, weighted
 * total / (total + 20); with no anchor, (hits + 1) / (total + 2); with neither, unknown.
 */
export function legProbability(hits: number, total: number, fair: number | null): number | null {
  const w = total / (total + 20);
  if (fair !== null) return total ? w * (hits / total) + (1 - w) * fair : fair;
  return total ? (hits + 1) / (total + 2) : null;
}

/** Co-hit lift shrunk toward 1 on few decided shared games, clamped to 0.4–2.5 (mirrored in PHP). */
export function shrinkLift(lift: number, paired: number): number {
  const shrunk = 1 + ((lift || 1) - 1) * (paired / (paired + 10));
  return Math.min(2.5, Math.max(0.4, shrunk));
}

/** Pairwise same-game correlation (co-hit lift, shrunk toward 1 on small samples) and same-game pairs too thin to measure. */
export function pairLifts<L extends ModelLeg>(index: DataIndex, legs: L[]) {
  const pairs: { a: L; b: L; stats: CorrelationStats; lift: number }[] = [];
  const thin: { a: L; b: L }[] = [];
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      const s = legPairStats(index, legs[i], legs[j]);
      if (!s) {
        // Same game but too few shared games to measure: say so instead of guessing.
        const pa = index.players.get(legs[i].playerId);
        const pb = index.players.get(legs[j].playerId);
        if (pa && pb && gameKey(pa) === gameKey(pb)) thin.push({ a: legs[i], b: legs[j] });
        continue;
      }
      pairs.push({ a: legs[i], b: legs[j], stats: s, lift: shrinkLift(s.lift, s.paired) });
    }
  }
  return { pairs, thin };
}

/** Chance every leg hits: product of leg probabilities × pair lifts, never above the weakest leg. */
export function hitChance(probs: (number | null)[], lifts: number[]) {
  const unknown = probs.filter((p) => p === null).length;
  const ps = probs.map((p) => p ?? 0);
  const independent = ps.reduce((acc, p) => acc * p, 1);
  const corrFactor = lifts.reduce((acc, l) => acc * l, 1);
  const minLeg = ps.length ? Math.min(...ps) : 0;
  const known = ps.length > 0 && unknown === 0;
  return { independent, corrFactor, adjusted: known ? Math.min(minLeg, independent * corrFactor) : 0, known, unknown };
}
