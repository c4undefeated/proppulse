import { describe, expect, it } from 'vitest';
import { isExactLine, modelValue } from './ev';

describe('modelValue', () => {
  it('calculates positive EV from model probability and plus-money odds', () => {
    const value = modelValue(0.55, 110, 0);
    expect(value).not.toBeNull();
    expect(value?.impliedProbability).toBeCloseTo(100 / 210, 8);
    expect(value?.probabilityEdge).toBeCloseTo(0.55 - 100 / 210, 8);
    expect(value?.expectedValue).toBeCloseTo(0.155, 8);
    expect(value?.expectedValuePer100).toBeCloseTo(15.5, 8);
  });

  it('accepts valid even-money American odds', () => {
    const plus = modelValue(0.55, 100, 0);
    const minus = modelValue(0.55, -100, 0);
    expect(plus?.impliedProbability).toBeCloseTo(0.5, 8);
    expect(plus?.expectedValue).toBeCloseTo(0.1, 8);
    expect(minus?.impliedProbability).toBeCloseTo(0.5, 8);
    expect(minus?.expectedValue).toBeCloseTo(0.1, 8);
  });

  it('calculates negative EV when the offered price is too expensive', () => {
    const value = modelValue(0.55, -150, 0);
    expect(value?.expectedValue).toBeCloseTo(0.55 * (1 + 100 / 150) - 1, 8);
    expect(value?.expectedValue).toBeLessThan(0);
  });

  it('accounts for pushes when model probability is conditional on a decision', () => {
    const withoutPushes = modelValue(0.55, 110, 0);
    const withPushes = modelValue(0.55, 110, 0.1);
    expect(withPushes?.expectedValue).toBeCloseTo((withoutPushes?.expectedValue ?? 0) * 0.9, 8);
    expect(withPushes?.expectedValuePer100).toBeCloseTo(13.95, 8);
  });

  it('returns null when push probability is unknown or omitted', () => {
    expect(modelValue(0.55, -110, null)).toBeNull();
    expect(modelValue(0.55, -110)).toBeNull();
  });

  it.each([
    [null, -110, 0],
    [0.55, null, 0],
    [-0.01, -110, 0],
    [1.01, -110, 0],
    [0.55, 0, 0],
    [0.55, 99, 0],
    [0.55, -110, -0.01],
    [0.55, -110, 1],
    [Number.NaN, -110, 0],
  ] as [number | null, number | null, number | null][])('rejects invalid inputs (%s, %s, %s)', (probability, odds, pushProbability) => {
    expect(modelValue(probability, odds, pushProbability)).toBeNull();
  });
});

describe('isExactLine', () => {
  it('accepts the exact same line with floating-point tolerance', () => {
    expect(isExactLine(4.5, 4.5)).toBe(true);
    expect(isExactLine(4.5, 4.5000000001)).toBe(true);
  });

  it('rejects alternate lines and non-finite values', () => {
    expect(isExactLine(4.5, 5.5)).toBe(false);
    expect(isExactLine(Number.NaN, 4.5)).toBe(false);
    expect(isExactLine(4.5, Number.POSITIVE_INFINITY)).toBe(false);
  });
});
