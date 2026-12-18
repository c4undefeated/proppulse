import { americanToDecimal, americanToProb } from './analytics';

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

/**
 * Calculate model-estimated EV for a single sportsbook price.
 *
 * modelProbability is conditional on a decided result (the same convention used by PropPulse's
 * hit-rate summaries, which exclude pushes). pushProbability is the share of all observations
 * that push. A null or omitted push estimate deliberately produces no EV rather than silently
 * assuming whole-number lines cannot push.
 */
export function modelValue(
  modelProbability: number | null,
  americanOdds: number | null,
  pushProbability: number | null = null,
): ModelValue | null {
  if (
    modelProbability === null ||
    americanOdds === null ||
    pushProbability === null ||
    !Number.isFinite(modelProbability) ||
    !Number.isFinite(americanOdds) ||
    !Number.isFinite(pushProbability) ||
    modelProbability < 0 ||
    modelProbability > 1 ||
    pushProbability < 0 ||
    pushProbability >= 1 ||
    americanOdds === 0 ||
    Math.abs(americanOdds) < 100
  ) return null;

  const decimal = americanToDecimal(americanOdds);
  const impliedProbability = americanToProb(americanOdds);
  const expectedValue = (1 - pushProbability) * (modelProbability * decimal - 1);

  return {
    modelProbability,
    impliedProbability,
    probabilityEdge: modelProbability - impliedProbability,
    expectedValue,
    expectedValuePer100: expectedValue * 100,
    pushProbability,
  };
}

/** A price is eligible only when it quotes the exact same line as the prediction. */
export function isExactLine(predictionLine: number, offeredLine: number): boolean {
  return Number.isFinite(predictionLine) &&
    Number.isFinite(offeredLine) &&
    Math.abs(predictionLine - offeredLine) < 1e-9;
}
