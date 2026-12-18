import { americanToDecimal, americanToProb } from './analytics';
import type { BookKey, BookOdds, Side } from '../data/types';

export interface ModelValue {
  /** Model win probability conditional on a decided outcome (pushes excluded). */
  modelProbability: number;
  /** Raw implied probability from the offered American price; includes sportsbook margin. */
  impliedProbability: number;
  /** Model probability minus the offered price's raw implied probability. */
  probabilityEdge: number;
  /** Expected net return per 1 unit staked, including returned stakes on pushes. */
  expectedValue: number;
  /** Expected net return per 100 units staked. */
  expectedValuePer100: number;
  /** Estimated chance of a push, measured over all outcomes. */
  pushProbability: number;
}

/** Calculate EV using a win probability conditional on a decided result and an explicit push rate. */
export function modelValue(modelProbability: number | null, americanOdds: number | null, pushProbability: number | null = null): ModelValue | null {
  if (modelProbability === null || americanOdds === null || pushProbability === null ||
    !Number.isFinite(modelProbability) || !Number.isFinite(americanOdds) || !Number.isFinite(pushProbability) ||
    modelProbability < 0 || modelProbability > 1 || pushProbability < 0 || pushProbability >= 1 ||
    americanOdds === 0 || Math.abs(americanOdds) < 100) return null;
  const decimal = americanToDecimal(americanOdds);
  const impliedProbability = americanToProb(americanOdds);
  const expectedValue = (1 - pushProbability) * (modelProbability * decimal - 1);
  return { modelProbability, impliedProbability, probabilityEdge: modelProbability - impliedProbability,
    expectedValue, expectedValuePer100: expectedValue * 100, pushProbability };
}

/** A price is eligible only when it quotes the exact same line as the prediction. */
export function isExactLine(predictionLine: number, offeredLine: number): boolean {
  return Number.isFinite(predictionLine) && Number.isFinite(offeredLine) && Math.abs(predictionLine - offeredLine) < 1e-9;
}

/** Select the best quote at the prediction's exact line; an optional book filter never falls back. */
export function exactLineQuote(books: BookOdds[], predictionLine: number, side: Side, book?: BookKey): BookOdds | null {
  let best: BookOdds | null = null;
  for (const quote of books) {
    if (!isExactLine(predictionLine, quote.line) || (book !== undefined && quote.book !== book)) continue;
    if (!best || americanToDecimal(quote[side]) > americanToDecimal(best[side])) best = quote;
  }
  return best;
}

/** Half-point lines cannot push; whole-number estimates require at least 20 recorded outcomes. */
export function pushProbabilityForLine(line: number, pushes: number, games: number, minimumSamples = 20): number | null {
  if (!Number.isFinite(line) || !Number.isInteger(pushes) || !Number.isInteger(games) ||
    pushes < 0 || games < 0 || pushes > games || !Number.isInteger(minimumSamples) || minimumSamples < 1) return null;
  if (!Number.isInteger(line)) return 0;
  return games >= minimumSamples ? pushes / games : null;
}
