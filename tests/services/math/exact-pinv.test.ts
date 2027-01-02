/**
 * @fileoverview Tests for the exact Moore–Penrose inverse under numericType "Fraction".
 * Expected values come from an independent exact computation (Greville's recursion).
 * @module services/math/exact-pinv.test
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

describe('pinv under Fraction', () => {
  it.each([
    // Singular, so no ordinary inverse exists.
    ['pinv([1, 1; 1, 1])', '[[1/4, 1/4], [1/4, 1/4]]'],
    ['pinv([0, 0; 1, 0])', '[[0/1, 1/1], [0/1, 0/1]]'],
    [
      'pinv([1, 2, 3; 2, 4, 7; 3, 6, 10])',
      '[[17/15, -13/15, 4/15], [34/15, -26/15, 8/15], [-5/3, 4/3, -1/3]]',
    ],
    // The independent columns are not the leading ones.
    ['pinv([0, 2; 0, 3])', '[[0/1, 0/1], [2/13, 3/13]]'],
    ['pinv([1, 2, 3; 2, 4, 7])', '[[7/5, -3/5], [14/5, -6/5], [-2/1, 1/1]]'],
    // Full rank, taller than wide.
    ['pinv([3, 1; 1, 2; 0, 1])', '[[13/35, -4/35, -1/7], [-1/7, 3/7, 2/7]]'],
    [
      'pinv([1/3, 1/6; 1/2, 1; 0, 2/7])',
      '[[1956/649, -6/649, -1120/649], [-882/649, 588/649, 728/649]]',
    ],
    // An entry no float tells from zero, beside 1 or alone.
    ['pinv([1/2^45, 0; 0, 1; 0, 0])', '[[35184372088832/1, 0/1, 0/1], [0/1, 1/1, 0/1]]'],
    ['pinv([1/2^45, 0; 0, 0; 0, 0])', '[[35184372088832/1, 0/1, 0/1], [0/1, 0/1, 0/1]]'],
    ['pinv([1/2^45, 1/2^45])', '[17592186044416/1, 17592186044416/1]'],
    ['pinv([1/10^20; 1/10^20])', '[[50000000000000000000/1, 50000000000000000000/1]]'],
    [
      'pinv([9007199254740991, 1; 1, 0; 0, 0])',
      '[[0/1, 1/1, 0/1], [1/1, -9007199254740991/1, 0/1]]',
    ],
    // Zero has a zero pseudoinverse.
    ['pinv([0, 0; 0, 0; 0, 0])', '[[0/1, 0/1, 0/1], [0/1, 0/1, 0/1]]'],
    ['pinv([0, 0])', '[0/1, 0/1]'],
    ['pinv([1, 2, 3])', '[1/14, 1/7, 3/14]'],
    // A square matrix of full rank keeps its ordinary inverse.
    ['pinv([1, 2; 3, 4])', '[[-2/1, 1/1], [3/2, -1/2]]'],
    ['pinv([2])', '[1/2]'],
    ['pinv(4)', '1/4'],
    ['pinv(0)', '0/1'],
    ['pinv([1, 1; 1, 1].toArray())', '[[1/4, 1/4], [1/4, 1/4]]'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    ['pinv(ones(2, 3))', '[[1/6, 1/6], [1/6, 1/6], [1/6, 1/6]]'],
    ['pinv(number([1, 1; 1, 1; 1, 2]))', '[[1, 1, -1], [-1/2, -1/2, 1]]'],
    ['pinv(number([0, 2; 0, 3]))', '[[0, 0], [2/13, 3/13]]'],
    ['pinv([true, false; false, true; false, false])', '[[1, 0, 0], [0, 1, 0]]'],
    ['pinv([number(1), 1/2; 0, 0])', '[[4/5, 0/1], [2/5, 0/1]]'],
    ['pinv(number([1, 200000001; 0, 1; 0, 0]))', '[[1, -200000001, 0], [0, 1, 0]]'],
    ['pinv(ones(60, 40))[1, 1]', '1/2400'],
  ])('takes plain numbers: %s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    ['pinv([i, 0; 0, 2; 0, 0]) * 2', '[[-2i, 0, 0], [0, 1, 0]]'],
    ['pinv([1, i; i, -1]) * 4', '[[1, -i], [-i, -1]]'],
    ['pinv([1 + i, 2, 0; 0, i, 1]) * 4', '[[1 - i, 1 + i], [1, -i], [-i, 3]]'],
    ['pinv([i, 1]) * 2', '[-i, 1]'],
    ['pinv([i / 2^45, 0])', '[-35184372088832i, 0]'],
    ['pinv(i / 2^51)', '-2251799813685248i'],
  ])('takes complex entries: %s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('checks each step of a complex matrix past 32×32 instead of computing it exactly', () => {
    // [3 + i, 3; 3, 3 - i] has determinant 1; its pivot reciprocal (3 - i)/10 has no float pair.
    const padded = (rows: number) => `pinv(resize([3+i, 3; 3, 3-i], [${rows}, 2]))[1, 1]`;
    expect(evaluate(padded(32)).result).toBe('3 - i');
    expect(failure(padded(33)).reason).toBe('fraction_unsupported');
    expect(evaluate('pinv(resize([[2i]], [33, 1]))[1, 1] * 2').result).toBe('-i');
  });

  it('keeps sparse storage', () => {
    expect(evaluate('typeOf(pinv(sparse([1, 1; 1, 1])))').result).toBe('"SparseMatrix"');
    expect(evaluate('pinv(sparse([1, 1; 1, 1]))[2, 1]').result).toBe('1/4');
  });

  it('meets the four Penrose conditions on a rank-deficient matrix', () => {
    const a = '[2, 4, 1, 0; 1, 2, 0, 1; 3, 6, 1, 1; 0, 0, 1, -2]';
    const p = `pinv(${a})`;
    for (const condition of [
      `deepEqual(${a} * ${p} * ${a}, ${a})`,
      `deepEqual(${p} * ${a} * ${p}, ${p})`,
      `deepEqual(transpose(${a} * ${p}), ${a} * ${p})`,
      `deepEqual(transpose(${p} * ${a}), ${p} * ${a})`,
    ]) {
      expect(evaluate(condition).result).toBe('true');
    }
  });

  it.each([
    // (1 - i)/2: a complex result needs safe-integer parts.
    'pinv([1 + i, 0; 0, 1; 0, 0])',
    // A complex matrix keeps complex entries, as in inv: 1/2 is not whole, and -i/5 has no float.
    'pinv([i, 0; 0, 2; 0, 0])',
    'pinv([i, 2])',
    'pinv([1, 1; 1, pi; 0, 0])',
  ])('%s fails with fraction_unsupported', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it('uses numeric pinv for rounded-float and BigNumber fallbacks', () => {
    expect(evaluate('pinv(bignumber([1e80, 0; 0, 1]))').result).toBe('[[1e-80, 0], [0, 1]]');
    expect(evaluate('round(pinv(number([1e20, 0; 0, pi]))[2, 2] * number(1e6))').result).toBe(
      '318310',
    );
    expect(evaluate('round(pinv(number([pi, 1; 3, 7; 1, 1])) * number(100))').result).toBe(
      '[[35, -6, 7], [-16, 17, -1]]',
    );
    expect(evaluate('round(pinv(number([0, pi; 0, number(2)*pi])) * number(100))').result).toBe(
      '[[0, 0], [6, 13]]',
    );
    expect(evaluate('pinv(bignumber([1, 0; 0, 1; 0, 1]))').result).toBe(
      '[[1, 0, 0], [0, 0.5, 0.5]]',
    );
    expect(
      Number(
        evaluate('max(abs(pinv(bignumber([1, 2; 2, 4])) - bignumber([0.04, 0.08; 0.08, 0.16])))')
          .result,
      ),
    ).toBeLessThan(1e-60);
    expect(evaluate('pinv(bignumber([0, 1, 0; 0, 0, 1]))').result).toBe('[[0, 0], [1, 0], [0, 1]]');
    expect(
      Number(
        evaluate('max(abs(pinv(bignumber([0, 2; 0, 3])) - bignumber([0, 0; 2/13, 3/13])))').result,
      ),
    ).toBeLessThan(1e-60);
    expect(
      Number(
        evaluate(
          'max(abs(pinv(bignumber([1/3, 2/3; 2/3, 4/3])) - bignumber([0.12, 0.24; 0.24, 0.48])))',
        ).result,
      ),
    ).toBeLessThan(1e-60);
    expect(evaluate('pinv(bignumber(1e-50))').result).toBe('1e+50');
    expect(evaluate('round(pinv(number(1e-50)) / number(1e50))').result).toBe('1');
  });

  it('keeps rank-deficient projectors accurate under Fraction-mode numeric fallbacks (#84)', () => {
    expect(
      Number(
        evaluate(
          'max(abs(pinv(bignumber(identity(2)) - bignumber([1;13])*bignumber([[1,13]])/bignumber(170)) - bignumber([169/170, -13/170; -13/170, 1/170])))',
        ).result,
      ),
    ).toBeLessThan(1e-60);
    expect(
      evaluate(
        'round(pinv(number(identity(2)) - number([9;2])*number([[9,2]])/number(85)) * number(85))',
      ).result,
    ).toBe('[[4, -18], [-18, 81]]');
  });

  it('preserves small BigNumber coefficients at extreme exponents in Fraction fallback (#81)', () => {
    for (const [shape, row, col] of [
      ['[1e1000,1e1000;1e1000,1;0,0]', 1, 1],
      ['[0,0;1e1000,1e1000;1e1000,1]', 1, 2],
      ['[1e1000,1e1000,0;1e1000,1,0]', 1, 1],
      ['[1e1000,1e1000,0;1e1000,1,0;0,0,1]', 1, 1],
      ['[1e1000,1e1000;1e1000,1;1e1000,1]', 1, 1],
      ['[1e1000,1e1000;1e1000,1;2e1000,2]', 1, 1],
    ] as const) {
      expect(evaluate(`pinv(bignumber(${shape}))[${row},${col}]`).result).toBe('-1e-2000');
    }
    expect(
      evaluate(
        'pinv([bignumber("1e10000"),bignumber("1e10000");bignumber("1e10000"),bignumber(1);bignumber(0),bignumber(0)])[1,1]',
      ).result,
    ).toBe('-1e-20000');
  });

  it('returns the exact pseudoinverse of a singular matrix on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'pinv([1, 1; 1, 1])',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({
      result: '[[1/4, 1/4], [1/4, 1/4]]',
      resultType: 'DenseMatrix',
    });
    expect(textOf(response)).toContain('Result: [[1/4, 1/4], [1/4, 1/4]]');
  });
});
