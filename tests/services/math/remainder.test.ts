/**
 * @fileoverview Tests for `mod` and `%` where the quotient is too large for math.js's
 * floating-point rule, in every numeric type that rounds, through the real math.js
 * instances. Expected remainders come from exact rational arithmetic.
 * @module services/math/remainder.test
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { initMathService } from '@/services/math/math-service.js';
import { SIMPLE_FRACTION_LIMIT, simpleFraction } from '@/services/math/remainder.js';
import { evaluate, failure, type NumericType } from '../../helpers/evaluate.js';

beforeAll(() => {
  initMathService(getServerConfig());
});

const remainder = (expression: string, numericType: NumericType) =>
  evaluate(expression, numericType).result;

describe('mod with a large quotient', () => {
  it.each([
    // A dividend past 2^53.
    ['mod(2^53, 0.1)', '0'],
    ['mod(10^17, 0.1)', '0'],
    ['mod(10^17, 0.3)', '0.1'],
    ['mod(10^17, -0.3)', '-0.2'],
    ['mod(-(2^60), 0.3)', '0.2'],
    ['mod(2^53, 2.5)', '2'],
    ['mod(2^60 + 256, 1.5)', '0.5'],
    ['2^53 % 0.1', '0'],
    ['mod([2^53, 10^17], 0.3)', '[0.2, 0.1]'],
    ['mod(10^17, [0.1; 0.3])', '[[0], [0.1]]'],
    // A safe-integer dividend, where the quotient sits within 1e-12 of a whole number.
    ['mod(1281727831124, 2.5)', '1.5'],
    ['mod(-1281727831124, 2.5)', '1'],
    ['mod(145450479427, -0.3)', '-0.2'],
    ['mod(3700720057, 1.0001)', '0.9979'],
    ['mod(2^53 - 1, 1.5)', '1'],
    ['mod(2^52 + 1, 0.3)', '0.2'],
    // A dividend with a fraction.
    ['mod(1281727831124.5, 3)', '2.5'],
    ['mod(10000000000003.5, 0.3)', '0'],
    // A divisor that is a simple fraction no decimal writes.
    ['mod(2^53, 1/3)', '0'],
    ['mod(2^53 - 1, 1/3)', '0'],
    ['mod(10^17, 2/7)', '0'],
    ['mod(10^17 + 16, 3/7)', '0.2857142857142857'],
    ['mod(10^17 + 16, -3/7)', '-0.14285714285714285'],
    // Magnitudes at the ends of the float range.
    ['mod(10^300, 1e-300)', '0'],
    ['mod(bigint(10^15), 0.3)', '0.1'],
    ['mod(bigint(1281727831124), 2.5)', '1.5'],
    ['mod(1281727831124.5, bigint(3))', '2.5'],
    // 10^17 + 1, which no float holds, is 6 modulo 7.
    ['mod(bigint(10^17) + bigint(1), 7)', '6'],
  ])('takes %s exactly under number', (expression, result) => {
    expect(remainder(expression, 'number')).toBe(result);
  });

  it.each([
    ['mod(1281727831124, 2.5)', '1.5'],
    ['mod(145450479427, -0.3)', '-0.2'],
    ['mod(10^80, 7)', '2'],
    ['mod(-10^80, 7)', '5'],
    ['mod(10^80, -7)', '-5'],
    ['mod(-10^80, -7)', '-2'],
    ['mod(10^400, 0.7)', '0.5'],
    ['mod(12345678901234567890123.25, 1.5)', '0.25'],
    ['10^80 % 7', '2'],
    ['mod([10^80, 10^81], 7)', '[2, 6]'],
    // 10^6 is 1 modulo 7, and 9·10^12 is a multiple of 6.
    ['mod(10^(9 * 10^12), 7)', '1'],
  ])('takes %s exactly under BigNumber', (expression, result) => {
    expect(remainder(expression, 'BigNumber')).toBe(result);
  });
});

describe('mod keeps the floating-point rule elsewhere', () => {
  it.each([
    ['mod(1, 0.1)', 'number', '0'],
    ['mod(5.5, 2)', 'number', '1.5'],
    ['mod(-5.5, 2)', 'number', '0.5'],
    ['mod(2, 2/3)', 'number', '0'],
    ['mod(10^9, 1/60/60/24)', 'number', '0'],
    ['mod(7, 0)', 'number', '7'],
    ['mod(2^60, 0)', 'number', '1152921504606847000'],
    // The remainder of the two doubles, for a divisor no short decimal or fraction stands for.
    ['mod(2^53 + 2, 1 + 2^-40)', 'number', '7.448761607520282e-9'],
    ['mod(2, 2/3)', 'BigNumber', '0'],
    ['mod(10^20, 2/3)', 'BigNumber', '0'],
    ['mod(5, 0)', 'BigNumber', '5'],
  ] as const)('%s under %s', (expression, numericType, result) => {
    expect(remainder(expression, numericType)).toBe(result);
  });

  it.each([
    ['mod(2^60, Infinity)', 'number'],
    ['mod(Infinity, 0.1)', 'number'],
    ['mod(10^80, Infinity)', 'BigNumber'],
    ['mod(Infinity, 7)', 'BigNumber'],
  ] as const)('%s under %s is undefined', (expression, numericType) => {
    expect(failure(expression, numericType).reason).toBe('undefined_result');
  });
});

describe('simpleFraction', () => {
  it('finds exact continued fractions within SIMPLE_FRACTION_LIMIT', () => {
    expect(simpleFraction(0.5)).toEqual([1, 2]);
    expect(simpleFraction(1 / 3)).toEqual([1, 3]);
    expect(simpleFraction(1e-7)).toEqual([1, 10_000_000]);
    expect(simpleFraction(2 ** -26)).toEqual([1, SIMPLE_FRACTION_LIMIT]);
    expect(simpleFraction(1000000.5)).toEqual([2_000_001, 2]);
  });

  it('rejects non-positive, non-finite, irrational, unsafe, and subnormal values', () => {
    for (const value of [
      0,
      -0,
      -0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Math.sqrt(1803),
      Math.PI,
      Math.E,
      2 ** 53,
      1e-8,
      1e-16,
      Number.MIN_VALUE,
    ]) {
      expect(simpleFraction(value)).toBeUndefined();
    }
  });
});
