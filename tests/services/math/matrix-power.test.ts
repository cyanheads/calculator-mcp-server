/**
 * @fileoverview Tests for integer powers of a matrix under numericType "number" and
 * "BigNumber", and of plain numbers under "Fraction". Fraction-mode powers of exact
 * entries are tested in complex-exact.test.ts.
 * @module tests/services/math/matrix-power.test
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { initMathService } from '@/services/math/math-service.js';
import { evaluate, failure } from '../../helpers/evaluate.js';

beforeAll(() => {
  initMathService(getServerConfig());
});

describe('a matrix to an integer power', () => {
  // [1, 1; 0, 1]^k is [1, k; 0, 1], so the corner reads back the exponent that was used.
  it.each([
    ['number', '[1, 1; 0, 1]^(2^31)', '[[1, 2147483648], [0, 1]]'],
    ['number', '[1, 1; 0, 1]^(2^32 + 1)', '[[1, 4294967297], [0, 1]]'],
    ['number', '[1, 1; 0, 1]^(-10^10)', '[[1, -10000000000], [0, 1]]'],
    ['number', '[1, 1; 0, 1]^(10^20)', '[[1, 100000000000000000000], [0, 1]]'],
    ['number', 'sparse([1, 1; 0, 1])^(10^10)', '[[1, 10000000000], [0, 1]]'],
    ['number', '[0.5, 0; 0, 1]^(2^40)', '[[0, 0], [0, 1]]'],
    ['BigNumber', '[1, 1; 0, 1]^(10^20)', '[[1, 100000000000000000000], [0, 1]]'],
    ['BigNumber', '[1, 1; 0, 1]^(2^80 + 1)', '[[1, 1.208925819614629174706177e+24], [0, 1]]'],
  ] as const)('%s: %s uses the whole exponent', (numericType, expression, expected) => {
    expect(evaluate(expression, numericType).result).toBe(expected);
  });

  it.each([
    ['number', '[1, 2; 3, 4]^2', '[[7, 10], [15, 22]]'],
    ['number', '[1, 2; 3, 4].toArray()^2', '[[7, 10], [15, 22]]'],
    ['number', '[1, 2; 3, 4]^0', '[[1, 0], [0, 1]]'],
    ['number', '[1, 2; 3, 4]^(-1)', '[[-2, 1], [1.5, -0.5]]'],
    ['number', '[1, 1; 0, 1]^(2^31 - 1)', '[[1, 2147483647], [0, 1]]'],
    ['number', '[1 + i, 2; 3, 4]^3', '[[34 + 14i, 52 + 12i], [78 + 18i, 118 + 6i]]'],
    ['BigNumber', '[1, 2; 3, 4]^(-2)', '[[5.5, -2.5], [-3.75, 1.75]]'],
  ] as const)('%s: %s keeps its result', (numericType, expression, expected) => {
    expect(evaluate(expression, numericType).result).toBe(expected);
  });

  it.each([
    ['number', '[1, 2; 3, 4]^0.5', 'evaluation_failed', 'b must be an integer (value is 0.5)'],
    ['number', '[1, 2; 2, 4]^(-1)', 'evaluation_failed', 'when A is not invertible'],
    ['number', '[1, 2, 3; 3, 4, 5]^2', 'evaluation_failed', 'A must be square'],
    ['number', '[1, 2; 3, 4]^(2^31)', 'undefined_result', 'non-finite'],
    ['BigNumber', '[1, 2; 3, 4]^(-0.5)', 'evaluation_failed', 'b must be an integer'],
    // An exponent of 10^15 digits.
    ['BigNumber', '[1, 1; 0, 1]^bignumber("1e999999999999999")', 'result_too_large', 'pow()'],
  ] as const)('%s: %s fails', (numericType, expression, reason, message) => {
    const error = failure(expression, numericType);
    expect(error.reason).toBe(reason);
    expect(error.message).toContain(message);
  });
});

describe('a literal power of a matrix of plain numbers under Fraction', () => {
  it.each([
    // 3^39 = 4052555153018976267, which a float rounds to a multiple of 512.
    ['(ones(3,3)^40)[1,1]', '4052555153018976267/1'],
    ['mod((ones(3,3)^40)[1,1], 10)', '7/1'],
    ['mod((number([134217729,0;0,1])^2)[1,1], 10)', '1/1'],
    [
      'number([134217729,-134217728;-134217730,134217729])^(-2)',
      '[[36028797555834881/1, 36028797287399424/1], [36028797824270340/1, 36028797555834881/1]]',
    ],
    ['[number(134217729),0;number(1),1/2]^2', '[[18014398777917441/1, 0/1], [268435459/2, 1/4]]'],
    // Each product a·a and a·(a − 1) is below 2^53 for a = 94906265, and their sum is not.
    ['mod((number([94906265,94906265;94906264,94906264])^2)[1,1], 10)', '5/1'],
    // Same exactness when the integer exponent is a plain number.
    ['(ones(3,3)^number(40))[1,1]', '4052555153018976267/1'],
    ['mod((ones(3,3)^number(40))[1,1], 10)', '7/1'],
    ['mod((number([134217729,0;0,1])^number(2))[1,1], 10)', '1/1'],
    [
      'number([134217729,-134217728;-134217730,134217729])^number(-2)',
      '[[36028797555834881/1, 36028797287399424/1], [36028797824270340/1, 36028797555834881/1]]',
    ],
    ['number([2,0;0,1])^number(-2)', '[[1/4, 0], [0, 1]]'],
  ])('%s → %s without rounding', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('enforces the digit limit for plain-number matrix exponents', () => {
    const { reason, message } = failure('number([2,0;0,2])^number(10^9)');
    expect(reason).toBe('result_too_large');
    expect(message).toContain('pow()');
  });

  it.each([
    ['ones(2,2)^3', '[[4, 4], [4, 4]]'],
    ['number([1,1;0,1])^(2^32+1)', '[[1, 4294967297], [0, 1]]'],
    // The inverse holds a Fraction, and the whole entries are numbers again.
    ['number([2,0;0,1])^(-2)', '[[1/4, 0], [0, 1]]'],
    // Rounded floats keep the float product.
    ['round(number([1.5,0;0,1])^2)', '[[2, 0], [0, 1]]'],
    ['ones(2,2)^number(3)', '[[4, 4], [4, 4]]'],
    ['round(number([1.5,0;0,1])^number(2))', '[[2, 0], [0, 1]]'],
    ['round(number([pi,0;0,1])^number(2))', '[[10, 0], [0, 1]]'],
  ])('%s → %s in plain numbers', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });
});
