/**
 * @fileoverview Tests for whole numbers compared exactly under numericType "Fraction",
 * and for the functions that order their arguments.
 * @module services/math/exact-comparison.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { calculateTool } from '@/mcp-server/tools/definitions/calculate.tool.js';
import { initMathService } from '@/services/math/math-service.js';
import { evaluate, textOf } from '../../helpers/evaluate.js';

beforeAll(() => {
  initMathService(getServerConfig());
});

/** 10^13, 10^13 + 1, and 10^13 + 2, which math.js's relative tolerance of 1e-12 takes for one value. */
const [A, B, C] = ['number(10^13)', 'number(10^13+1)', 'number(10^13+2)'];

describe('two whole numbers under Fraction', () => {
  it.each([
    [`${A} == ${B}`, 'false'],
    [`${A} == ${A}`, 'true'],
    [`${A} != ${B}`, 'true'],
    [`${A} < ${B}`, 'true'],
    [`${B} < ${A}`, 'false'],
    [`${B} <= ${A}`, 'false'],
    [`${A} <= ${A}`, 'true'],
    [`${B} > ${A}`, 'true'],
    [`${A} > ${B}`, 'false'],
    [`${A} >= ${B}`, 'false'],
    [`${A} >= ${A}`, 'true'],
    [`compare(${A}, ${B})`, '-1'],
    [`compare(${B}, ${A})`, '1'],
    [`compare(${A}, ${A})`, '0'],
    [`compare(-${A}, -${B})`, '1'],
    [`compareNatural(${A}, ${B})`, '-1'],
    [`[${A}, ${B}] == [${B}, ${B}]`, '[false, true]'],
    [`[${A}; ${B}] < ${B}`, '[[true], [false]]'],
    [`sparse([${A}, 0; 0, ${B}]) > ${A}`, '[[false, false], [false, true]]'],
    [`deepEqual([${A}], [${B}])`, 'false'],
    // The largest two safe integers.
    ['number(2^53-1) == number(2^53-2)', 'false'],
    ['number(2^53-1) > number(2^53-2)', 'true'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    [`max(${A}, ${B})`, '10000000000001'],
    [`max([${A}, ${B}; ${C}, ${A}], 1)`, '[10000000000002, 10000000000001]'],
    [`min(${B}, ${A})`, '10000000000000'],
    [`sort([${C}, ${A}, ${B}])`, '[10000000000000, 10000000000001, 10000000000002]'],
    [`sort([${A}, ${C}, ${B}], "desc")`, '[10000000000002, 10000000000001, 10000000000000]'],
    [`median([${B}, ${C}, ${A}])`, '10000000000001'],
    [`partitionSelect([${C}, ${B}, ${A}], number(0))`, '10000000000000'],
    [`setDistinct([${A}, ${B}])`, '[10000000000000, 10000000000001]'],
    [`setIntersect([${A}], [${B}])`, '[]'],
    [`norm([${A}, ${B}], "inf")`, '10000000000001'],
    [`max(eigenvalues([10^13, 0; 0, 10^13+1]))`, '10000000000001'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('keeps the tolerance for rounded numbers', () => {
    // 1/49 · 49 is 0.9999999999999999 in floats; past 2^53 a whole number can be rounded too.
    expect(evaluate('number(1)/number(49)*number(49) == number(1)').result).toBe('true');
    expect(evaluate('number(1)/number(49)*number(49) < number(1)').result).toBe('false');
    expect(evaluate('number(2^60) == number(2^60+256)').result).toBe('true');
    expect(evaluate('number(2^60) < number(2^60+256)').result).toBe('false');
  });

  it('returns the exact maximum on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: `max(${A}, ${B})`,
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({
      result: '10000000000001',
      resultType: 'number',
    });
    expect(textOf(response)).toContain('Result: 10000000000001');
  });

  it('leaves number and BigNumber comparisons to their tolerance', () => {
    for (const mode of ['number', 'BigNumber'] as const) {
      expect(evaluate('10000000000000 == 10000000000001', mode).result).toBe('true');
      expect(evaluate('max(10000000000000, 10000000000001)', mode).result).toBe('10000000000000');
    }
  });
});

describe('a number beside a Fraction', () => {
  it.each([
    ['number(1234567890123456) > 1/2', 'true'],
    ['number(1234567890123456) >= 1/2', 'true'],
    ['number(1234567890123456) < 1/2', 'false'],
    ['number(1234567890123456) <= 1/2', 'false'],
    ['1/2 > number(1234567890123456)', 'false'],
    ['1/2 >= number(1234567890123456)', 'false'],
    ['1/2 < number(1234567890123456)', 'true'],
    ['1/2 <= number(1234567890123456)', 'true'],
    // One part in 10^30 apart, which a float comparison would call equal.
    ['number(1234567890123456) < 1234567890123456 + 1/10^15', 'true'],
    ['number(1234567890123456) >= 1234567890123456 + 1/10^15', 'false'],
    ['number(1234567890123456) <= 1234567890123456', 'true'],
    ['number(1234567890123456) >= 1234567890123456', 'true'],
    ['number(2^60) > 2^60 - 1', 'true'],
    ['number(2^60) < 2^60 - 1', 'false'],
    ['compare(number(1234567890123456), 1/2)', '1/1'],
    ['[number(1234567890123456), 1/3] > 1/2', '[true, false]'],
    ['max(eigenvalues([1234567890123456, 0; 0, 1/2]))', '1234567890123456'],
    ['min(eigenvalues([1234567890123456, 0; 0, 1/2]))', '1/2'],
    ['sort(eigenvalues([1234567890123456, 0; 0, 1/2]), "desc")', '[1234567890123456, 1/2]'],
    ['lusolve([1234567890123456i, 1; 0, 1], [1234567890123456i; 0])', '[[1], [0]]'],
    // A rounded number keeps the tolerance.
    ['pi > 3', 'true'],
    ['3 > pi', 'false'],
    ['pi <= 22/7', 'true'],
    ['22/7 <= pi', 'false'],
    ['max(pi, 4)', '4/1'],
    ['number(0.1) > 1/10', 'false'],
    ['number(0.1) >= 1/10', 'true'],
    ['1/3 < number(1/3)', 'false'],
    ['1/3 <= number(1/3)', 'true'],
    ['true > 1/2', 'true'],
    ['"3" > 1/2', 'true'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('orders the pivots of a complex matrix with an entry past 15 digits', () => {
    // |2^50·i| > 1 moves row 2 to the top.
    expect(evaluate('lup([1, 1; 1125899906842624i, 0]).p').result).toBe('[1, 0]');
  });
});
