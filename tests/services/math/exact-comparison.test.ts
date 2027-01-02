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
import { evaluate, failure, textOf } from '../../helpers/evaluate.js';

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

describe('matrix comparison', () => {
  const column = 'matrix([134217729;0], "dense", "number")';
  const scalar = 'number(134217729)';
  const sparseColumn = 'matrix([134217729;0], "sparse", "number")';

  it.each([
    [`compare(${column}, ${scalar})`, '[[0], [-1]]'],
    [`compare(${scalar}, ${column})`, '[[0], [1]]'],
    [`${column} == ${scalar}`, '[[true], [false]]'],
    [`${scalar} != ${column}`, '[[false], [true]]'],
    [`${column} <= ${sparseColumn}`, '[[true], [true]]'],
    [`${sparseColumn} >= ${column}`, '[[true], [true]]'],
    ['matrix([10],"dense","number") > matrix([2],"dense","number")', '[true]'],
    ['matrix([2],"dense","number") < matrix([10],"dense","number")', '[true]'],
    ['matrix([2],"dense","number") + matrix([1],"dense","number")', '[3]'],
    ['matrix([2],"dense","number") + 1', '[3]'],
    ['matrix([2],"dense","number") == 2', '[true]'],
  ])('reads BigNumber entries in %s', async (expression, result) => {
    const response = await runToolContract(calculateTool, { expression, numericType: 'BigNumber' });
    expect(response.structuredContent).toMatchObject({ result, resultType: 'DenseMatrix' });
    expect(textOf(response)).toContain(`Result: ${result}`);
  });

  it.each(['number', 'BigNumber', 'Fraction'] as const)('explicit BigNumbers in %s', (mode) => {
    const a = 'matrix(bignumber([2]),"dense","number")';
    expect(evaluate(`compare(${a}, number(2))`, mode).result).toBe('[0]');
    expect(evaluate(`${a} + ${a}`, mode).result).toBe('[4]');
    const b = 'matrix(number([2]),"dense","BigNumber")';
    expect(evaluate(`compare(${b}, ${b})`, mode).result).toBe('[0]');
  });

  it.each(['number', 'BigNumber', 'Fraction'] as const)('keeps sparse conversion in %s', (mode) => {
    expect(evaluate(`compare(${sparseColumn}, ${scalar})`, mode).result).toBe('[[0], [-1]]');
    expect(evaluate(`${sparseColumn} == ${scalar}`, mode).result).toBe('[[true], [false]]');
  });

  const product = (storage: string, tag: string) => {
    const matrix = `matrix(number([134217729;0]), "${storage}"${tag})`;
    return `(${matrix} .* ${matrix})`;
  };

  it.each([
    ['dense', 'dense'],
    ['sparse', 'sparse'],
    ['dense', 'sparse'],
    ['sparse', 'dense'],
  ])('orders promoted entries in %s and %s storage', (left, right) => {
    const sparse = left === 'sparse' && right === 'sparse';
    // Sparse results omit false and zero entries.
    const no = sparse ? '0' : 'false';
    const zero = sparse ? '0' : '0/1';
    for (const tag of ['', ', "number"']) {
      const a = product(left, tag);
      const b = `(${product(right, tag)} + matrix(number([1;0]), "${right}"${tag}))`;
      for (const [x, y, expected] of [
        [a, b, `[true, true, ${no}, ${no}, -1/1, ${no}, true]`],
        [b, a, `[${no}, ${no}, true, true, 1/1, ${no}, true]`],
        [a, product(right, tag), `[${no}, true, ${no}, true, ${zero}, true, ${no}]`],
      ]) {
        const expression = `[(${x} < ${y})[1,1], (${x} <= ${y})[1,1], (${x} > ${y})[1,1], (${x} >= ${y})[1,1], compare(${x}, ${y})[1,1], (${x} == ${y})[1,1], (${x} != ${y})[1,1]]`;
        expect(evaluate(expression).result).toBe(expected);
      }
    }
  });

  it.each(['sparse', 'dense'])('compares a promoted %s column to a scalar', (storage) => {
    const a = product(storage, ', "number"');
    expect(evaluate(`${a} > 18014398777917440`).result).toBe('[[true], [false]]');
    expect(evaluate(`18014398777917440 < ${a}`).result).toBe('[[true], [false]]');
    expect(evaluate(`${a} == 18014398777917441`).result).toBe('[[true], [false]]');
    expect(evaluate(`18014398777917441 != ${a}`).result).toBe('[[false], [true]]');
  });

  it.each(['number', 'BigNumber', 'Fraction'] as const)('tagged unequal in %s', (mode) => {
    const x = 'matrix(number([2;0]), "dense", "number")';
    const y = 'matrix(number([3;0]), "sparse", "number")';
    expect(evaluate(`${x} != ${x}`, mode).result).toBe('[[false], [false]]');
    expect(evaluate(`unequal(${x}, ${y})`, mode).result).toBe('[[true], [false]]');
    expect(evaluate(`${y} != number(2)`, mode).result).toBe('[[true], [true]]');
    expect(evaluate(`number(3) != ${y}`, mode).result).toBe('[[false], [true]]');
  });

  const larger = 'matrix([18014398777917442],"dense","number")';
  const smaller = 'matrix([18014398777917441],"dense","number")';
  it.each([
    [`compare(${larger}, ${smaller})`, '[1/1]'],
    [`${larger} != ${smaller}`, '[true]'],
  ])('compares exact dense literals on both surfaces with %s', async (expression, result) => {
    const response = await runToolContract(calculateTool, { expression, numericType: 'Fraction' });
    expect(response.structuredContent).toMatchObject({ result, resultType: 'DenseMatrix' });
    expect(textOf(response)).toContain(`Result: ${result}`);
  });

  it('keeps tolerance for rounded pairs and exact ordering for safe integers', () => {
    const x = 'matrix([number(1)/number(49)*number(49), number(10^13)], "dense", "number")';
    const y = 'matrix(number([1, 10^13+1]), "dense", "number")';
    expect(evaluate(`compare(${x}, ${y})`).result).toBe('[0, -1]');
    expect(evaluate(`${x} == ${y}`).result).toBe('[true, false]');
  });

  it('preserves sparse omission of false entries', () => {
    expect(evaluate('sparse([0;2]) != sparse([0;3])')).toEqual({
      result: 'Sparse Matrix [2 x 1] density: 0.5\n\n    (1, 0) ==> true',
      resultType: 'SparseMatrix',
    });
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

describe('logical functions on Fractions and tagged matrices (#82)', () => {
  const modes = ['Fraction', 'BigNumber', 'number'] as const;
  const denseNum = 'matrix([0;1],"dense","number")';
  const sparseNum02 = 'matrix([0;2],"sparse","number")';
  const sparseNum20 = 'matrix([2;0],"sparse","number")';
  const emptySparse2x1 = 'Sparse Matrix [2 x 1] density: 0\n';

  describe('characterization — existing logical behavior', () => {
    it.each([
      ['not(true)', 'Fraction', 'false'],
      ['not(false)', 'Fraction', 'true'],
      ['not(m)', 'Fraction', 'true'],
      ['not(pi)', 'Fraction', 'false'],
      ['not(zeros(0))', 'Fraction', '[]'],
      ['xor(0, 0i)', 'Fraction', 'false'],
      ['xor(0, 1i)', 'Fraction', 'true'],
      [`and(${denseNum}, 0)`, 'number', '[[0], [0]]'],
      [`and(${denseNum}, 0)`, 'BigNumber', '[[0], [0]]'],
      [
        'not(matrix([0;1],"sparse","number"))',
        'number',
        'Sparse Matrix [2 x 1] density: 0.5\n\n    (0, 0) ==> 1',
      ],
      ['[0, 1] xor [0, 2]', 'number', '[false, false]'],
      ['[0, 1] and [0, 2]', 'number', '[false, true]'],
      ['[0, 1] or [0, 2]', 'number', '[false, true]'],
    ] as const)('%s (%s) → %s', (expression, mode, expected) => {
      expect(evaluate(expression, mode).result).toBe(expected);
    });
  });

  describe('repros on both wire surfaces', () => {
    it.each([
      [`xor(${denseNum}, ${sparseNum02})`, '[[false], [false]]', 'DenseMatrix'],
      [`${denseNum} xor ${sparseNum02}`, '[[false], [false]]', 'DenseMatrix'],
      [`and(${denseNum}, ${sparseNum20})`, emptySparse2x1, 'SparseMatrix'],
      [`${denseNum} and ${sparseNum20}`, emptySparse2x1, 'SparseMatrix'],
      [`or(${denseNum}, ${sparseNum02})`, '[[false], [true]]', 'DenseMatrix'],
      [`${denseNum} or ${sparseNum02}`, '[[false], [true]]', 'DenseMatrix'],
    ])('%s across all numeric types', async (expression, result, resultType) => {
      for (const numericType of modes) {
        const response = await runToolContract(calculateTool, { expression, numericType });
        expect(response.isError, `${numericType}: ${expression}`).not.toBe(true);
        expect(response.structuredContent, numericType).toMatchObject({ result, resultType });
        expect(textOf(response), numericType).toContain(`Result: ${result.trim()}`);
      }
    });

    it.each([
      ['xor(0, 0)', 'false'],
      ['0 xor 0', 'false'],
      ['and(1, 1)', 'true'],
      ['1 and 1', 'true'],
      ['or(0, 1)', 'true'],
      ['0 or 1', 'true'],
      ['not(0)', 'true'],
      ['not 0', 'true'],
    ])('Fraction scalar %s on both surfaces', async (expression, result) => {
      const response = await runToolContract(calculateTool, {
        expression,
        numericType: 'Fraction',
      });
      expect(response.isError).not.toBe(true);
      expect(response.structuredContent).toMatchObject({ result, resultType: 'boolean' });
      expect(textOf(response)).toContain(`Result: ${result}`);
    });
  });

  describe('Fraction scalars, mixed types, Units, and short-circuiting', () => {
    it.each([
      ['xor(0, 0)', 'false'],
      ['xor(0, 1)', 'true'],
      ['xor(1, 0)', 'true'],
      ['xor(-1, 1)', 'false'],
      ['xor(1/2, -1/2)', 'false'],
      ['(1/2) xor (-1/2)', 'false'],
      ['xor(2^60, 0)', 'true'],
      ['xor(0, 2^60)', 'true'],
      ['and(0, 0)', 'false'],
      ['and(0, 1)', 'false'],
      ['and(1, 0)', 'false'],
      ['and(1, 1)', 'true'],
      ['and(-1, 1)', 'true'],
      ['and(1/2, -1/2)', 'true'],
      ['(1/2) and (-1/2)', 'true'],
      ['and(2^60, 1/3)', 'true'],
      ['or(0, 0)', 'false'],
      ['or(0, 1)', 'true'],
      ['or(1, 0)', 'true'],
      ['or(-1, 1)', 'true'],
      ['or(1/2, -1/2)', 'true'],
      ['(1/2) or (-1/2)', 'true'],
      ['or(0, -1/2)', 'true'],
      ['not(0)', 'true'],
      ['not 0', 'true'],
      ['not(1)', 'false'],
      ['not(-1)', 'false'],
      ['not(1/2)', 'false'],
      ['not(-1/2)', 'false'],
      ['not (1/2)', 'false'],
      ['not(2^60)', 'false'],
      // Mixed exact scalar types under Fraction
      ['xor(0, number(0))', 'false'],
      ['xor(0, number(1))', 'true'],
      ['xor(number(0), 1)', 'true'],
      ['xor(0, number(0.1))', 'true'],
      ['xor(number(0.1), 0)', 'true'],
      ['xor(0, false)', 'false'],
      ['xor(0, true)', 'true'],
      ['xor(false, 0)', 'false'],
      ['xor(true, 0)', 'true'],
      ['xor(0, bigint(1))', 'true'],
      ['xor(bigint(1), 0)', 'true'],
      ['xor(0, "1")', 'true'],
      ['xor("0", 0)', 'false'],
      ['xor(1/2, 1i)', 'false'],
      ['and(1, number(0))', 'false'],
      ['and(1, number(1))', 'true'],
      ['and(1, number(0.1))', 'true'],
      ['and(number(1), 1)', 'true'],
      ['and(1, true)', 'true'],
      ['and(true, 1)', 'true'],
      ['and(1, false)', 'false'],
      ['and(1, bigint(1))', 'true'],
      ['and(1, "1")', 'true'],
      ['and(1, 0i)', 'false'],
      ['and(1, 1i)', 'true'],
      ['or(0, number(0))', 'false'],
      ['or(0, number(1))', 'true'],
      ['or(0, number(0.1))', 'true'],
      ['or(number(0), 1)', 'true'],
      ['or(0, false)', 'false'],
      ['or(0, true)', 'true'],
      ['or(false, 1)', 'true'],
      ['or(0, bigint(1))', 'true'],
      ['or(0, "1")', 'true'],
      ['or(0, 1i)', 'true'],
      ['or(0, 0i)', 'false'],
    ])('%s → %s', (expression, expected) => {
      expect(evaluate(expression, 'Fraction').result).toBe(expected);
    });

    it.each(modes)('explicit fraction() scalars work in %s mode', (mode) => {
      expect(evaluate('xor(fraction(0), fraction("1/2"))', mode).result).toBe('true');
      expect(evaluate('xor(fraction("-1/2"), fraction("1/2"))', mode).result).toBe('false');
      expect(evaluate('and(fraction("1/2"), fraction("-1/2"))', mode).result).toBe('true');
      expect(evaluate('and(fraction(0), 1/0)', mode).result).toBe('false');
      expect(evaluate('or(fraction(0), fraction("1/2"))', mode).result).toBe('true');
      expect(evaluate('or(fraction("1/2"), 1/0)', mode).result).toBe('true');
      expect(evaluate('not(fraction(0))', mode).result).toBe('true');
      expect(evaluate('not(fraction("1/2"))', mode).result).toBe('false');
      expect(evaluate('not(unit(fraction(0), "m"))', mode).result).toBe('true');
      expect(evaluate('not(unit(fraction("1/2"), "m"))', mode).result).toBe('false');
      expect(evaluate('xor(unit(fraction(0), "m"), unit(fraction("1/2"), "m"))', mode).result).toBe(
        'true',
      );
    });

    it.each(modes)('Unit operands work in %s mode', (mode) => {
      expect(evaluate('xor(0 m, 1 m)', mode).result).toBe('true');
      expect(evaluate('xor(1/2 m, -1/2 m)', mode).result).toBe('false');
      expect(evaluate('xor(0 m, 0 m)', mode).result).toBe('false');
      expect(evaluate('xor(m, 1 m)', mode).result).toBe('true');
      expect(evaluate('xor(1 m, m)', mode).result).toBe('true');
      expect(evaluate('not(0 m)', mode).result).toBe('true');
      expect(evaluate('not(1/2 m)', mode).result).toBe('false');
      expect(evaluate('not(m)', mode).result).toBe('true');
    });

    it.each(modes)('preserves short-circuiting in %s mode', (mode) => {
      expect(evaluate('0 and (1/0)', mode).result).toBe('false');
      expect(evaluate('and(0, 1/0)', mode).result).toBe('false');
      expect(evaluate('0 and sin(1)', mode).result).toBe('false');
      expect(evaluate('0 and missing', mode).result).toBe('false');
      expect(evaluate('1 or (1/0)', mode).result).toBe('true');
      expect(evaluate('or(1, 1/0)', mode).result).toBe('true');
      expect(evaluate('1 or sin(1)', mode).result).toBe('true');
      expect(evaluate('1 or missing', mode).result).toBe('true');
      expect(failure('1 and missing', mode).reason).toBe('parse_failed');
      expect(failure('0 or missing', mode).reason).toBe('parse_failed');
    });

    it('evaluates non-short-circuited Fraction division by zero', () => {
      expect(failure('1 and (1/0)', 'Fraction').reason).toBe('undefined_result');
      expect(failure('0 or (1/0)', 'Fraction').reason).toBe('undefined_result');
    });

    it.each([
      'xor(0, pi)',
      'xor(pi, 0)',
      'xor(0, sin(pi))',
      'xor(sin(pi), 0)',
      'xor(2^60, number(2^60))',
      'and(1, pi)',
      'and(pi, 0)',
      'and(1, sin(pi))',
      'or(0, pi)',
      'or(0, sin(pi))',
      'xor(1/3, 1i)',
    ])('rejects rounded float in %s as fraction_unsupported', (expression) => {
      expect(failure(expression, 'Fraction').reason).toBe('fraction_unsupported');
    });

    it('surfaces fraction_unsupported on both wire surfaces for xor(0, pi)', async () => {
      const response = await runToolContract(calculateTool, {
        expression: 'xor(0, pi)',
        numericType: 'Fraction',
      });
      expect(response.isError).toBe(true);
      expect(response.structuredContent).toMatchObject({
        error: { data: { reason: 'fraction_unsupported' } },
      });
      expect(textOf(response)).toContain('reason fraction_unsupported');
    });
  });

  describe('tagged matrices, storage pairs, arrays, broadcasts, and chaining', () => {
    it.each(modes)('handles dense/sparse/scalar orders and broadcasts in %s mode', (mode) => {
      // Reversed operand orders (sparse × dense)
      expect(evaluate(`xor(${sparseNum02}, ${denseNum})`, mode).result).toBe('[[false], [false]]');
      expect(evaluate(`and(${sparseNum20}, ${denseNum})`, mode).result).toBe(emptySparse2x1);
      expect(evaluate(`or(${sparseNum02}, ${denseNum})`, mode).result).toBe('[[false], [true]]');
      // Dense × dense
      expect(evaluate(`xor(${denseNum}, matrix([0;2],"dense","number"))`, mode).result).toBe(
        '[[false], [false]]',
      );
      expect(evaluate(`and(${denseNum}, matrix([0;2],"dense","number"))`, mode).result).toBe(
        '[[false], [true]]',
      );
      expect(evaluate(`or(${denseNum}, matrix([0;2],"dense","number"))`, mode).result).toBe(
        '[[false], [true]]',
      );
      // Sparse × sparse (including implicit zeros)
      expect(evaluate(`xor(${sparseNum02}, ${sparseNum20})`, mode).result).toBe(
        'Sparse Matrix [2 x 1] density: 1\n\n    (0, 0) ==> true\n    (1, 0) ==> true',
      );
      expect(evaluate(`and(${sparseNum02}, ${sparseNum20})`, mode).result).toBe(emptySparse2x1);
      expect(evaluate(`and(${sparseNum02}, ${sparseNum02})`, mode).result).toBe(
        'Sparse Matrix [2 x 1] density: 0.5\n\n    (1, 0) ==> true',
      );
      expect(evaluate(`or(${sparseNum02}, ${sparseNum20})`, mode).result).toBe(
        'Sparse Matrix [2 x 1] density: 1\n\n    (1, 0) ==> true\n    (0, 0) ==> true',
      );
      // Opposite-sign nonzeros
      expect(
        evaluate(
          'xor(matrix([-1;0;1/2],"dense","number"), matrix([1;0;-1/2],"sparse","number"))',
          mode,
        ).result,
      ).toBe('[[false], [false], [false]]');
      expect(
        evaluate(
          'and(matrix([-1;0;1/2],"dense","number"), matrix([1;0;-1/2],"dense","number"))',
          mode,
        ).result,
      ).toBe('[[true], [false], [true]]');
      // Matrix × scalar and scalar × Matrix (both mode-native and explicit number())
      expect(evaluate(`xor(${denseNum}, 0)`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`xor(0, ${denseNum})`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`xor(${denseNum}, number(0))`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`xor(${sparseNum02}, 1)`, mode).result).toBe('[[true], [false]]');
      expect(evaluate(`xor(1, ${sparseNum02})`, mode).result).toBe('[[true], [false]]');
      expect(evaluate(`and(${denseNum}, 1)`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`and(1, ${denseNum})`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`and(${denseNum}, number(1))`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`and(${denseNum}, 0)`, mode).result).toBe('[[0], [0]]');
      expect(evaluate(`and(0, ${denseNum})`, mode).result).toBe('false');
      expect(evaluate(`and(${sparseNum02}, 1)`, mode).result).toBe(
        'Sparse Matrix [2 x 1] density: 0.5\n\n    (1, 0) ==> true',
      );
      expect(evaluate(`and(1, ${sparseNum02})`, mode).result).toBe(
        'Sparse Matrix [2 x 1] density: 0.5\n\n    (1, 0) ==> true',
      );
      expect(evaluate(`or(${denseNum}, 0)`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`or(0, ${denseNum})`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`or(${denseNum}, number(0))`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`or(1, ${denseNum})`, mode).result).toBe('true');
      expect(evaluate(`or(${sparseNum02}, 0)`, mode).result).toBe('[[false], [true]]');
      expect(evaluate(`or(0, ${sparseNum02})`, mode).result).toBe('[[false], [true]]');
      // 2×1 vs 1×2 broadcasts
      expect(evaluate(`xor(${denseNum}, matrix([[0,2]],"dense","number"))`, mode).result).toBe(
        '[[false, true], [true, false]]',
      );
      expect(evaluate(`xor(${denseNum}, matrix([[0,2]],"sparse","number"))`, mode).result).toBe(
        '[[false, true], [true, false]]',
      );
      expect(evaluate(`and(${denseNum}, matrix([[0,2]],"dense","number"))`, mode).result).toBe(
        '[[false, false], [false, true]]',
      );
      expect(evaluate(`or(${denseNum}, matrix([[0,2]],"dense","number"))`, mode).result).toBe(
        '[[false, true], [true, true]]',
      );
      // Array × Matrix, Matrix × Array, Array × Array, Array × scalar, scalar × Array
      expect(evaluate('xor(mode([0, 1]), matrix([0, 2],"dense","number"))', mode).result).toBe(
        '[false, false]',
      );
      expect(evaluate('xor(matrix([0, 2],"dense","number"), mode([0, 1]))', mode).result).toBe(
        '[false, false]',
      );
      expect(evaluate('and(mode([0, 1]), matrix([0, 2],"dense","number"))', mode).result).toBe(
        '[false, true]',
      );
      expect(evaluate('or(mode([0, 1]), matrix([2, 0],"dense","number"))', mode).result).toBe(
        '[true, true]',
      );
      expect(evaluate('xor(mode([0, 1]), mode([0, 2]))', mode).result).toBe('[false, false]');
      expect(evaluate('xor(mode([0, 1]), 0)', mode).result).toBe('[false, true]');
      expect(evaluate('xor(0, mode([0, 1]))', mode).result).toBe('[false, true]');
      // not() on tagged dense and sparse matrices
      expect(evaluate(`not(${denseNum})`, mode).result).toBe('[[true], [false]]');
      expect(evaluate('not(matrix([0;1],"dense"))', mode).result).toBe('[[true], [false]]');
      expect(evaluate('not(matrix([0;1],"sparse","number"))', mode).result).toBe(
        'Sparse Matrix [2 x 1] density: 0.5\n\n    (0, 0) ==> 1',
      );
      // Chained boolean matrices whose _datatype remains "number"
      expect(
        evaluate(`(${denseNum} xor matrix([0;0],"dense","number")) xor ${sparseNum02}`, mode)
          .result,
      ).toBe('[[false], [false]]');
      expect(evaluate(`not(${denseNum}) and matrix([1;1],"dense","number")`, mode).result).toBe(
        '[[true], [false]]',
      );
      expect(
        evaluate(
          `(${denseNum} and matrix([1;1],"dense","number")) or matrix([1;0],"dense","number")`,
          mode,
        ).result,
      ).toBe('[[true], [true]]');
      expect(evaluate(`not(${denseNum}) xor 0`, mode).result).toBe('[[true], [false]]');
    });

    it.each(modes)(
      'handles explicit Fraction, BigNumber, and Complex entries in "number"-tagged matrices in %s mode',
      (mode) => {
        for (const entries of ['fraction([0;1])', 'bignumber([0;1])', '[0i;1i]']) {
          const dense = `matrix(${entries},"dense","number")`;
          expect(
            evaluate(`xor(${dense}, matrix(number([0;2]),"sparse","number"))`, mode).result,
          ).toBe('[[false], [false]]');
          expect(
            evaluate(`and(${dense}, matrix(number([0;2]),"dense","number"))`, mode).result,
          ).toBe('[[false], [true]]');
          expect(
            evaluate(`or(${dense}, matrix(number([0;2]),"sparse","number"))`, mode).result,
          ).toBe('[[false], [true]]');
          expect(evaluate(`not(${dense})`, mode).result).toBe('[[true], [false]]');
        }
      },
    );

    it.each(['BigNumber', 'number'] as const)(
      'handles "BigNumber"-tagged matrices in %s mode',
      (mode) => {
        const denseBn = 'matrix([0;1],"dense","BigNumber")';
        const sparseBn = 'matrix([0;2],"sparse","BigNumber")';
        expect(evaluate(`xor(${denseBn}, ${sparseBn})`, mode).result).toBe('[[false], [false]]');
        expect(evaluate(`and(${denseBn}, matrix([0;2],"dense","BigNumber"))`, mode).result).toBe(
          '[[false], [true]]',
        );
        expect(evaluate(`or(${denseBn}, matrix([0;2],"dense","BigNumber"))`, mode).result).toBe(
          '[[false], [true]]',
        );
        expect(evaluate(`not(${denseBn})`, mode).result).toBe('[[true], [false]]');
      },
    );

    it('handles "BigNumber"-tagged matrices and Fraction/BigNumber mismatches under Fraction', () => {
      // Dense × dense keeps Fraction entries and dispatches by entry type.
      expect(
        evaluate(
          'xor(matrix([0;1],"dense","BigNumber"), matrix([0;2],"dense","BigNumber"))',
          'Fraction',
        ).result,
      ).toBe('[[false], [false]]');
      expect(
        evaluate(
          'and(matrix([0;1],"dense","BigNumber"), matrix([0;2],"dense","BigNumber"))',
          'Fraction',
        ).result,
      ).toBe('[[false], [true]]');
      expect(
        evaluate(
          'or(matrix([0;1],"dense","BigNumber"), matrix([0;2],"dense","BigNumber"))',
          'Fraction',
        ).result,
      ).toBe('[[false], [true]]');
      // Sparse "BigNumber" converts its stored entries to BigNumber, so Fraction meets BigNumber.
      expect(
        failure(
          'xor(matrix([0;1],"dense","BigNumber"), matrix([0;2],"sparse","BigNumber"))',
          'Fraction',
        ).reason,
      ).toBe('fraction_unsupported');
      expect(failure('xor(0, bignumber(1))', 'Fraction').reason).toBe('fraction_unsupported');
      expect(failure('xor(fraction(0), bignumber(1))', 'number').reason).toBe('type_mismatch');
      expect(failure('xor(fraction(0), bignumber(1))', 'BigNumber').reason).toBe('type_mismatch');
    });

    it('handles promoted entries in "number"-tagged dense and sparse matrices under Fraction', () => {
      for (const storage of ['dense', 'sparse']) {
        const base = `matrix(number([134217729;0]),"${storage}","number")`;
        const promoted = `(${base} .* ${base})`;
        expect(evaluate(`xor(${promoted}, matrix([1;0],"sparse","number"))`).result).toBe(
          storage === 'sparse' ? emptySparse2x1 : '[[false], [false]]',
        );
        expect(evaluate(`and(${promoted}, matrix([1;1],"sparse","number"))`).result).toBe(
          'Sparse Matrix [2 x 1] density: 0.5\n\n    (0, 0) ==> true',
        );
        expect(evaluate(`or(${promoted}, matrix([0;0],"sparse","number"))`).result).toBe(
          storage === 'sparse'
            ? 'Sparse Matrix [2 x 1] density: 0.5\n\n    (0, 0) ==> true'
            : '[[true], [false]]',
        );
        expect(evaluate(`not(${promoted})`).result).toBe(
          storage === 'sparse'
            ? 'Sparse Matrix [2 x 1] density: 0.5\n\n    (1, 0) ==> 1'
            : '[[false], [true]]',
        );
      }
    });

    it('handles empty matrices and rejects invalid shapes and arity under Fraction', () => {
      expect(evaluate('xor(zeros(0), zeros(0))', 'Fraction').result).toBe('[]');
      expect(evaluate('and(zeros(0), zeros(0))', 'Fraction').result).toBe('[]');
      expect(evaluate('or(zeros(0), zeros(0))', 'Fraction').result).toBe('[]');
      expect(evaluate('not(zeros(0))', 'Fraction').result).toBe('[]');
      expect(failure('xor([1, 2], [1, 2, 3])', 'Fraction').reason).toBe('evaluation_failed');
      expect(failure('and([1, 2], [1, 2, 3])', 'Fraction').reason).toBe('evaluation_failed');
      expect(failure('or([1, 2], [1, 2, 3])', 'Fraction').reason).toBe('evaluation_failed');
      expect(failure('and(1)', 'Fraction').reason).toBe('evaluation_failed');
      expect(failure('or(1)', 'Fraction').reason).toBe('evaluation_failed');
      expect(failure('xor(1)', 'Fraction').reason).toBe('evaluation_failed');
      expect(failure('not()', 'Fraction').reason).toBe('parse_failed');
      expect(failure('not("abc")', 'Fraction').reason).toBe('type_mismatch');
    });
  });
});
