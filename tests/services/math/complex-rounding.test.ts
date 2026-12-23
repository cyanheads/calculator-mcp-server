/**
 * @fileoverview Tests for rounding a Complex to a digit count under numericType "Fraction".
 * @module tests/services/math/complex-rounding.test
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { initMathService } from '@/services/math/math-service.js';
import { evaluate, failure } from '../../helpers/evaluate.js';

beforeAll(() => {
  initMathService(getServerConfig());
});

describe('rounding a Complex under numericType "Fraction"', () => {
  it.each([
    // Scaling 2^53 − 1 by ten in 64-bit floats loses its last digit.
    ['round(9007199254740991 + i, 1)', '9007199254740991 + i'],
    ['floor(9007199254740991 + i, 1)', '9007199254740991 + i'],
    ['ceil(9007199254740991 + i, 1)', '9007199254740991 + i'],
    ['fix(9007199254740991 + i, 1)', '9007199254740991 + i'],
    ['round(9007199254740991 + i, number(1))', '9007199254740991 + i'],
    ['fix(9007199254740991 + i, bignumber(1))', '9007199254740991 + i'],
    // A value with no digit past the count is unchanged, at any count.
    ['round(i/2, 1) * 2', 'i'],
    ['round(3 + i, 400)', '3 + i'],
    ['floor([i/4, 1/3], 2) * [4, 0; 0, 100]', '[i, 33]'],
    // A tie goes up, as in a one-argument round and in number mode.
    ['round((1 - 3i)/4, 0)', '-i'],
    ['round((2 + 6i)/4, 0)', '1 + 2i'],
    ['round((-2 - 6i)/4, 0)', '-i'],
    ['floor((1 - 3i)/4, 0)', '-i'],
    ['ceil((1 - 3i)/4, 0)', '1'],
    ['fix((5 - 7i)/4, 0)', '1 - i'],
    // Halves are the only non-integers with one digit that a float holds.
    ['floor((9 + 17i)/16, 1) * 2', '1 + 2i'],
    // A negative count rounds to tens, as in number mode.
    ['round(15 + i, -1)', '20'],
    ['round(15 + i, number(-1))', '20'],
    ['floor(-15 + 27i, -1)', '-20 + 20i'],
    ['ceil(-15 + 27i, -1)', '-10 + 30i'],
    ['fix(-15 + 27i, -1)', '-10 + 20i'],
    ['round([15 + i, 25 - 5i], -1)', '[20, 30]'],
    ['round(15 + i, -10^5)', '0'],
  ])('%s is %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    // 0.3 has no exact 64-bit float.
    ['round(i/4, 1) * 10', 'fraction_unsupported'],
    // −10^17 is past the integers a float part can hold exactly.
    ['floor(-1 + i, -17)', 'fraction_unsupported'],
    ['round(3 + i, number(1.5))', 'evaluation_failed'],
    ['floor(3 + i, number(1.5))', 'evaluation_failed'],
    ['round(3 + i, 1/2)', 'evaluation_failed'],
    ['round(15, -1)', 'evaluation_failed'],
    ['round([15, 25], -1)', 'evaluation_failed'],
  ])('%s fails with %s', (expression, reason) => {
    expect(failure(expression).reason).toBe(reason);
  });

  it.each([
    ['round(15 + i, -1)', '20'],
    ['round(-0.25i, 1)', '-0.2i'],
  ])('leaves %s in number mode at %s', (expression, expected) => {
    expect(evaluate(expression, 'number').result).toBe(expected);
  });
});
