/**
 * @fileoverview Tests for integer powers of a matrix under numericType "number" and
 * "BigNumber". Fraction-mode powers are tested in complex-exact.test.ts.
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
  ] as const)('%s: %s fails', (numericType, expression, reason, message) => {
    const error = failure(expression, numericType);
    expect(error.reason).toBe(reason);
    expect(error.message).toContain(message);
  });
});
