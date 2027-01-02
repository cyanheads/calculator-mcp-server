/**
 * @fileoverview Tests for numeric Moore–Penrose pseudoinverse (`pinv`) under
 * numericType "number" and "BigNumber".
 * @module services/math/numeric-pinv.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { all, create } from 'mathjs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { calculateTool } from '@/mcp-server/tools/definitions/calculate.tool.js';
import { clearEvaluationDeadline } from '@/services/math/evaluation-deadline.js';
import { initMathService, MathService } from '@/services/math/math-service.js';
import { numericPinv } from '@/services/math/numeric-pinv.js';
import { evaluate, failure, type NumericType, textOf } from '../../helpers/evaluate.js';

beforeAll(() => {
  initMathService(getServerConfig());
});

afterEach(() => {
  clearEvaluationDeadline();
  vi.restoreAllMocks();
});

/**
 * Evaluate the four Moore–Penrose axiom residuals for matrix `aExpr` in `numericType`,
 * scaled by norms so extreme-scale matrices (1e±200, 1e±400) are checked meaningfully.
 */
function assertPenroseAxioms(
  aExpr: string,
  numericType: Exclude<NumericType, 'Fraction'>,
  tol: number,
): void {
  const rel = (expr: string) => Number(evaluate(expr, numericType).result);
  const aWrapped = `(${aExpr})`;
  const aNorm = rel(`max(abs(${aWrapped}))`);
  const pExpr = `pinv(${aWrapped})`;
  const pNorm = rel(`max(abs(${pExpr}))`);

  // 1. A * A+ * A ≈ A
  const r1 = rel(`max(abs(${aWrapped} * ${pExpr} * ${aWrapped} - ${aWrapped}))`) / (aNorm || 1);
  // 2. A+ * A * A+ ≈ A+
  const r2 = rel(`max(abs(${pExpr} * ${aWrapped} * ${pExpr} - ${pExpr}))`) / (pNorm || 1);
  // 3. (A * A+)^H ≈ A * A+
  const r3 = rel(`max(abs(ctranspose(${aWrapped} * ${pExpr}) - ${aWrapped} * ${pExpr}))`);
  // 4. (A+ * A)^H ≈ A+ * A
  const r4 = rel(`max(abs(ctranspose(${pExpr} * ${aWrapped}) - ${pExpr} * ${aWrapped}))`);

  expect(r1, `${numericType} axiom 1 for ${aExpr}`).toBeLessThanOrEqual(tol);
  expect(r2, `${numericType} axiom 2 for ${aExpr}`).toBeLessThanOrEqual(tol);
  expect(r3, `${numericType} axiom 3 for ${aExpr}`).toBeLessThanOrEqual(tol);
  expect(r4, `${numericType} axiom 4 for ${aExpr}`).toBeLessThanOrEqual(tol);
}

/** Check `max(abs(pinv(aExpr) - expectedExpr)) / max(abs(expectedExpr)) <= tol`. */
function assertPinvClose(
  aExpr: string,
  expectedExpr: string,
  numericType: Exclude<NumericType, 'Fraction'>,
  tol = 1e-12,
): void {
  const err = Number(evaluate(`max(abs(pinv(${aExpr}) - (${expectedExpr})))`, numericType).result);
  const scale = Number(evaluate(`max(abs(${expectedExpr}))`, numericType).result);
  expect(
    err / (scale || 1),
    `${numericType} pinv(${aExpr}) vs ${expectedExpr}`,
  ).toBeLessThanOrEqual(tol);
}

describe('pinv characterization (pre-existing working behavior)', () => {
  it.each<[string, NumericType, string, string]>([
    ['pinv(4)', 'number', '0.25', 'number'],
    ['pinv(0)', 'number', '0', 'number'],
    ['pinv(-0)', 'number', '0', 'number'],
    ['pinv(4)', 'BigNumber', '0.25', 'BigNumber'],
    ['pinv(0)', 'BigNumber', '0', 'BigNumber'],
    ['pinv(0i)', 'number', '0', 'Complex'],
    ['pinv(0i)', 'BigNumber', '0', 'Complex'],
    ['pinv(2i)', 'number', '-0.5i', 'Complex'],
    ['pinv(2i)', 'BigNumber', '-0.5i', 'Complex'],
    ['pinv(true)', 'number', '1', 'number'],
    ['pinv(false)', 'number', 'false', 'boolean'],
    ['pinv([])', 'number', '[]', 'DenseMatrix'],
    ['pinv(zeros(0, 2))', 'number', '[[], []]', 'DenseMatrix'],
    ['pinv([0])', 'number', '[0]', 'DenseMatrix'],
    ['pinv([0])', 'BigNumber', '[0]', 'DenseMatrix'],
    ['pinv([0, 0])', 'number', '[0, 0]', 'DenseMatrix'],
    ['pinv([0, 0])', 'BigNumber', '[0, 0]', 'DenseMatrix'],
    ['pinv([0, 0; 0, 0])', 'number', '[[0, 0], [0, 0]]', 'DenseMatrix'],
    ['pinv([0, 0; 0, 0])', 'BigNumber', '[[0, 0], [0, 0]]', 'DenseMatrix'],
    ['pinv([2])', 'number', '[0.5]', 'DenseMatrix'],
    ['pinv([2])', 'BigNumber', '[0.5]', 'DenseMatrix'],
    ['pinv([1, i])', 'number', '[0.5, -0.5i]', 'DenseMatrix'],
    ['pinv([1, i])', 'BigNumber', '[0.5, -0.5i]', 'DenseMatrix'],
  ])('%s (%s) → %s (%s)', (expression, numericType, expected, expectedType) => {
    const out = evaluate(expression, numericType);
    expect(out.result).toBe(expected);
    expect(out.resultType).toBe(expectedType);
  });

  it('preserves container and storage types', () => {
    for (const numericType of ['number', 'BigNumber'] as const) {
      expect(evaluate('typeOf(pinv([1, 2; 3, 4]))', numericType).result).toBe('"DenseMatrix"');
      expect(evaluate('typeOf(pinv([1, 2; 3, 4].toArray()))', numericType).result).toBe('"Array"');
      expect(evaluate('typeOf(pinv(sparse([1, 2; 3, 4])))', numericType).result).toBe(
        '"SparseMatrix"',
      );
      expect(evaluate('typeOf(pinv(sparse([0, 0; 0, 0])))', numericType).result).toBe(
        '"SparseMatrix"',
      );
    }
  });

  it('preserves full-rank and leading-pivot matrices in number and BigNumber', () => {
    assertPinvClose('[1, 2; 3, 4]', '[-2, 1; 1.5, -0.5]', 'number', 1e-14);
    assertPinvClose('[1, 2; 3, 4]', '[-2, 1; 1.5, -0.5]', 'BigNumber', 1e-60);
    assertPinvClose('[3, 1; 1, 2; 0, 1]', '[13/35, -4/35, -1/7; -1/7, 3/7, 2/7]', 'number', 1e-14);
    assertPinvClose(
      '[3, 1; 1, 2; 0, 1]',
      '[13/35, -4/35, -1/7; -1/7, 3/7, 2/7]',
      'BigNumber',
      1e-60,
    );
    assertPinvClose('[1, 2, 3]', '[1/14, 1/7, 3/14]', 'number', 1e-14);
    assertPinvClose('[1, 2, 3]', '[1/14, 1/7, 3/14]', 'BigNumber', 1e-60);
    assertPinvClose('[2, 0; 3, 0]', '[2/13, 3/13; 0, 0]', 'number', 1e-14);
    assertPinvClose('[1, 2; 2, 4]', '[1/25, 2/25; 2/25, 4/25]', 'number', 1e-14);
    assertPinvClose('[1, 2; 2, 4; 3, 6]', '[1/70, 2/70, 3/70; 2/70, 4/70, 6/70]', 'number', 1e-14);
    assertPinvClose(
      '[1 + i, 2, 0; 0, i, 1]',
      '[(1 - i)/4, (1 + i)/4; 1/4, -i/4; -i/4, 3/4]',
      'number',
      1e-14,
    );
  });

  it('preserves near-singular full-rank matrices without collapsing rank', () => {
    const numOut = evaluate('pinv([1, 1; 1, 1 + 1e-14])', 'number').result;
    expect(numOut).toContain('10007999171934');
    assertPenroseAxioms('[1, 1; 1, 1 + 1e-14]', 'number', 1e-12);

    expect(evaluate('pinv([1, 1; 1, 1 + 1e-14])', 'BigNumber').result).toBe(
      '[[100000000000001, -100000000000000], [-100000000000000, 100000000000000]]',
    );
    assertPenroseAxioms('[1e-14, 1; 1, 1]', 'number', 1e-12);
    assertPenroseAxioms('[1e-14, 1; 1, 1]', 'BigNumber', 1e-60);
  });

  it('preserves cross-scaled full-rank matrices, opposing-sign rank-2, and well-scaled tall inputs', () => {
    // Cross-scaled full-rank matrices where diagonal and off-diagonal products do not cancel.
    assertPinvClose('[1e16, 1; 1, 2e-16]', '[2e-16, -1; -1, 1e16]', 'number', 1e-14);
    assertPinvClose('[1e16, 1; 1, 2e-16]', '[2e-16, -1; -1, 1e16]', 'BigNumber', 1e-60);
    assertPinvClose(
      '[1e16, 1, 0; 1, 2e-16, 0; 0, 0, 1]',
      '[2e-16, -1, 0; -1, 1e16, 0; 0, 0, 1]',
      'number',
      1e-14,
    );
    // Coupled 3×3 cross-scaled full-rank (cannot decouple because (1,3)=1 links the blocks).
    assertPinvClose(
      '[1e16, 1, 1; 1, 2e-16, 0; 0, 0, 1]',
      '[2e-16, -1, -2e-16; -1, 1e16, 1; 0, 0, 1]',
      'number',
      1e-14,
    );
    expect(
      Number(
        evaluate('abs(pinv([1e16, 1, 1; 1, 2e-16, 0; 0, 0, 1])[1, 1] / 2e-16 - 1)', 'number')
          .result,
      ),
    ).toBeLessThan(1e-14);
    assertPinvClose('[1e20, 1; 1, 2e-20]', '[2e-20, -1; -1, 1e20]', 'number', 1e-14);
    assertPinvClose('[1e80, 1; 1, 2e-80]', '[2e-80, -1; -1, 1e80]', 'BigNumber', 1e-60);

    // Opposing-sign rank-2 cancellation in number mode stays exact via extended-precision retry.
    expect(evaluate('round(pinv([1e16,1e16;1e16,1;1e16,-1])[1,1] * 1e48)', 'number').result).toBe(
      '1',
    );
    // Near-collinear rank-2 in number mode falls back from Cauchy–Binet to extended precision.
    expect(
      Number(evaluate('abs(pinv([1e12, 1e12 + 1; 1, 1; 2, 2])[1, 1] - (-1))', 'number').result),
    ).toBeLessThan(1e-12);
    // Zero-padded near-singular 2×2 stays full rank after zero-row stripping.
    expect(evaluate('pinv([1, 1; 1, 1 + 1e-14; 0, 0])', 'number').result).toContain(
      '10007999171934',
    );

    // Well-scaled tall m × 2 matrix stays accurate (and linear-time).
    const tall =
      'concat(reshape(mod(1:500, 7) + 1, [500, 1]), reshape(mod(1:500, 11) + 1, [500, 1]), 2)';
    assertPenroseAxioms(tall, 'number', 1e-12);
  });

  it('preserves Fraction matrices passed explicitly in number mode', () => {
    expect(evaluate('pinv(fraction([1, 2; 3, 4]))', 'number').result).toBe(
      '[[-2/1, 1/1], [3/2, -1/2]]',
    );
    expect(evaluate('pinv(fraction([1, 0; 0, 1; 0, 1]))', 'number').result).toBe(
      '[[1/1, 0/1, 0/1], [0/1, 1/2, 1/2]]',
    );
  });

  it('rejects 3D arrays and invalid empty shapes', () => {
    const err3d = failure('pinv([[[1]]])', 'number');
    expect(err3d.reason).toBe('evaluation_failed');
    expect(err3d.message).toContain('Matrix must be two dimensional');

    const err3dBig = failure('pinv([[[1]]])', 'BigNumber');
    expect(err3dBig.reason).toBe('evaluation_failed');
    expect(err3dBig.message).toContain('Matrix must be two dimensional');

    const emptyCols = failure('pinv([[]])', 'number');
    expect(emptyCols.reason).toBe('evaluation_failed');

    expect(failure('pinv([Infinity, 0; 0, 1])', 'number').reason).toBe('undefined_result');
    expect(failure('pinv([NaN, 0; 0, 1])', 'number').reason).toBe('undefined_result');
  });
});

describe('pinv with different row and column scales', () => {
  it.each([
    '[S,S;S,1;0,0]',
    '[S,S,0;S,1,0]',
    '[S,S;S,1;S,1]',
    '[S,S,S;S,1,1]',
    '[S,S,0;S,1,0;0,0,1]',
    '[S,S,0;S,1,0;0,0,0]',
    '[S,S,S;S,1,1;S,1,1]',
    'sparse([S,S;S,1;0,0])',
    '[S,S;S,1;0,0].toArray()',
  ])('retains the small cofactor in %s', async (shape) => {
    /**
     * With target [1,0,…], the first coordinate stays 1/(S−S²), even when
     * the other coefficient splits between two identical columns.
     */
    for (const numericType of ['number', 'BigNumber'] as const) {
      const scale = numericType === 'number' ? '1e16' : '1e80';
      const expression = `pinv(${shape.replaceAll('S', scale)})[1,1]`;
      const response = await runToolContract(calculateTool, {
        expression,
        numericType,
        precision: 12,
      });
      const result = numericType === 'number' ? '-1e-32' : '-1e-160';
      expect(response.structuredContent).toMatchObject({ result, resultType: numericType });
      expect(textOf(response)).toContain(`Result: ${result}`);
    }
  });

  it.each(['number', 'BigNumber'] as const)(
    'preserves complex cancellation under %s',
    async (numericType) => {
      const expression = 'pinv([1e16*i,1e16;1e16,-i;0,0])[1,1]';
      const response = await runToolContract(calculateTool, {
        expression,
        numericType,
        precision: 12,
      });
      expect(response.structuredContent).toMatchObject({ result: '1e-32i', resultType: 'Complex' });
      expect(textOf(response)).toContain('Result: 1e-32i');
    },
  );

  it('keeps significant digits after cancellation and leaves precision unchanged', () => {
    for (const scale of ['1000', '1001', '1e12', '1e80', '1e240', '1e632']) {
      const expr = `pinv([${scale},${scale};${scale},1;${scale},1])[1,1] * (${scale} - ${scale}^2)`;
      expect(Number(evaluate(`abs(1 - (${expr}))`, 'BigNumber').result)).toBeLessThan(1e-60);
    }
    expect(evaluate('config().precision', 'BigNumber').result).toBe('64');
    expect(evaluate('pinv([1e1000,1e1000;1e1000,1])[1,1]', 'BigNumber').result).toBe('-1e-2000');
    expect(evaluate('pinv(bignumber([1e80,1e80;1e80,1;0,0]))[1,1]', 'Fraction').result).toBe(
      '-1e-160',
    );
  });

  it.each<[string, NumericType, string, string]>([
    [
      'pinv([1,1700000000;1,1700000060]) * [10;16]',
      'number',
      '[[-169999990], [0.1]]',
      'DenseMatrix',
    ],
    ['pinv([1e8,1e8+1;1,1])', 'number', '[[-1, 100000001], [1, -100000000]]', 'DenseMatrix'],
    ['pinv([1,1;1,1e-20])', 'number', '[[-1e-20, 1], [1, -1]]', 'DenseMatrix'],
    ['pinv([1e16,0;0,1].toArray())', 'number', '[[1e-16, 0], [0, 1]]', 'Array'],
    ['pinv([1e80,0;0,1])', 'BigNumber', '[[1e-80, 0], [0, 1]]', 'DenseMatrix'],
    ['pinv([1e200i,0;0,1e-200])', 'number', '[[-1e-200i, 0], [0, 1e+200]]', 'DenseMatrix'],
  ])('%s keeps both directions under %s', async (expression, numericType, result, resultType) => {
    const response = await runToolContract(calculateTool, {
      expression,
      numericType,
      precision: 12,
    });
    expect(response.structuredContent).toMatchObject({ result, resultType });
    expect(textOf(response)).toContain(`Result: ${result}`);
  });

  it.each([
    ['[1e200,0;0,1e-200;0,2e-200]', '[1e200,1,1;1,1e-199,1e-199]', '[1,0,0;0,2,4]'],
    ['[0,0,1e200;1e-200,2e-200,0]', '[1,1e-199;1,1e-199;1e200,1]', '[0,2;0,4;1,0]'],
    ['[1e16,0,0;0,1,1;0,1,1]', '[1e16,1,1;1,4,4;1,4,4]', '[1,0,0;0,1,1;0,1,1]'],
    [
      '[1e20,2e20,1;2e20,4e20,0;0,0,1]',
      '[45e20,45e20,45e20;45e20,45e20,45e20;45,45,45]',
      '[1,4,-1;2,8,-2;20,-10,25]',
    ],
    ['[1e20,1e20;1,2;1,2]', '[1e20,2,2;1e20,2,2]', '[2,-1,-1;-1,1,1]'],
    ['[0,1i,1i;1e80i,0,0]', '[1,1e80;2,1;2,1]', '[0,-i;-i,0;-i,0]'],
  ])('checks every entry of %s relative to its own scale', (a, scale, expected) => {
    for (const mode of ['number', 'BigNumber'] as const) {
      const error = `max(abs(pinv(${a}) .* ${scale} - ${expected}))`;
      expect(Number(evaluate(error, mode).result)).toBeLessThan(1e-12);
    }
  });

  it('keeps sparse entries smaller than the math.js equality tolerance', () => {
    for (const mode of ['number', 'BigNumber'] as const) {
      const expr = 'pinv(sparse([1e80,0;0,1]))';
      expect(evaluate(expr, mode).resultType).toBe('SparseMatrix');
      expect(evaluate(`${expr}[1,1]`, mode).result).toBe('1e-80');
      expect(evaluate(`${expr}[2,2]`, mode).result).toBe('1');
    }
  });

  it.each([
    ['[1e308,1e308;1e308,-1e308]', '[1e308,1e308;1e308,1e308]', '[0.5,0.5;0.5,-0.5]'],
    ['[1e308,1e308;1e308,1e308]', '[1e308,1e308;1e308,1e308]', '[0.25,0.25;0.25,0.25]'],
    ['[1e308,0;0,1e-308]', '[1e308,1;1,1e-308]', '[1,0;0,1]'],
    ['[1e200,1e200;1e-200,-1e-200]', '[1e200,1e-200;1e200,1e-200]', '[0.5,0.5;0.5,-0.5]'],
    ['[1e308,1e-308;1e308,-1e-308]', '[1e308,1e308;1e-308,1e-308]', '[0.5,0.5;0.5,-0.5]'],
    ['[1e308,1e308i;1e308,-1e308i]', '[1e308,1e308;1e308,1e308]', '[0.5,0.5;-0.5i,0.5i]'],
  ])('keeps intermediate products and ratios in range for %s', (a, scale, expected) => {
    const error = `max(abs(pinv(${a}) .* ${scale} - ${expected}))`;
    expect(Number(evaluate(error, 'number').result)).toBeLessThan(1e-13);
  });

  it('preserves the original least-squares weights and minimum norm', () => {
    assertPinvClose('[100, 0; 0, 1; 0, 2]', '[0.01, 0, 0; 0, 0.2, 0.4]', 'number');
    assertPinvClose('[1, 2; 2, 4; 100, 200]', '[1, 2, 100; 2, 4, 200] / 50025', 'number');
  });
});

describe('pinv fixes for #70 (non-leading pivots, singular square, noisy rank, scales)', () => {
  it.each<[string, string]>([
    ['[0, 2; 0, 3]', '[0, 0; 2/13, 3/13]'],
    ['[0, 1, 0; 0, 0, 1]', '[0, 0; 1, 0; 0, 1]'],
    ['[1, 2, 3; 2, 4, 7]', '[7/5, -3/5; 14/5, -6/5; -2, 1]'],
    ['[0, 1; 0, 2; 0, 3]', '[0, 0, 0; 1/14, 2/14, 3/14]'],
    ['[0, 1, 2; 0, 2, 4]', '[0, 0; 1/25, 2/25; 2/25, 4/25]'],
    ['[[0, 2, 0]]', '[0; 0.5; 0]'],
    ['[0; 2; 0]', '[[0, 0.5, 0]]'],
    ['[0, 0, 1; 0, 0, 2]', '[0, 0; 0, 0; 1/5, 2/5]'],
  ])('computes non-leading-pivot %s under number and BigNumber', (matrix, expected) => {
    assertPinvClose(matrix, expected, 'number', 1e-13);
    assertPinvClose(matrix, expected, 'BigNumber', 1e-60);
    assertPenroseAxioms(matrix, 'number', 1e-13);
    assertPenroseAxioms(matrix, 'BigNumber', 1e-60);
  });

  it.each<[string, string]>([
    ['[2, 0; 3, 0]', '[2/13, 3/13; 0, 0]'],
    ['[1, 2; 2, 4]', '[1/25, 2/25; 2/25, 4/25]'],
    ['[1, 1; 1, 1]', '[1/4, 1/4; 1/4, 1/4]'],
    ['[0, 0; 1, 0]', '[0, 1; 0, 0]'],
    ['[1, 2, 3; 2, 4, 7; 3, 6, 10]', '[17/15, -13/15, 4/15; 34/15, -26/15, 8/15; -5/3, 4/3, -1/3]'],
  ])('computes singular square %s under BigNumber and number', (matrix, expected) => {
    assertPinvClose(matrix, expected, 'number', 1e-13);
    assertPinvClose(matrix, expected, 'BigNumber', 1e-60);
    assertPenroseAxioms(matrix, 'number', 1e-13);
    assertPenroseAxioms(matrix, 'BigNumber', 1e-60);
  });

  it.each<[string, string]>([
    ['[1, i; i, -1]', '[1/4, -i/4; -i/4, -1/4]'],
    ['[i, 0; i, 0]', '[-i/2, -i/2; 0, 0]'],
    ['[1, i; 1, i]', '[1/4, 1/4; -i/4, -i/4]'],
    ['[0, 2i; 0, 3i]', '[0i, 0i; -2i/13, -3i/13]'],
    ['[0, i, 0; 0, 0, i]', '[0i, 0i; -i, 0i; 0i, -i]'],
    ['[1, i, 2; 2, 2i, 5]', '[5/2 + 0i, -1 + 0i; -5i/2, i; -2 + 0i, 1 + 0i]'],
  ])('computes singular and non-leading-pivot complex %s', (matrix, expected) => {
    for (const numericType of ['number', 'BigNumber'] as const) {
      assertPinvClose(matrix, expected, numericType, 1e-13);
      assertPenroseAxioms(matrix, numericType, 1e-13);
    }
  });

  it('detects numerical rank on noisy rank-deficient matrices', () => {
    // 3x3 arithmetic progression (exact rank 2)
    const progExpected = '[-23/36, -1/6, 11/36; -1/18, 0, 1/18; 19/36, 1/6, -7/36]';
    assertPinvClose('[1, 2, 3; 4, 5, 6; 7, 8, 9]', progExpected, 'number', 1e-13);
    assertPinvClose('[1, 2, 3; 4, 5, 6; 7, 8, 9]', progExpected, 'BigNumber', 1e-60);
    assertPenroseAxioms('[1, 2, 3; 4, 5, 6; 7, 8, 9]', 'number', 1e-13);
    assertPenroseAxioms('[1, 2, 3; 4, 5, 6; 7, 8, 9]', 'BigNumber', 1e-60);

    // Decimal floats with binary representation error (exact rank 2)
    const decExpected = '[-115/18, -5/3, 55/18; -5/9, 0, 5/9; 95/18, 5/3, -35/18]';
    assertPinvClose('[0.1, 0.2, 0.3; 0.4, 0.5, 0.6; 0.7, 0.8, 0.9]', decExpected, 'number', 1e-13);
    assertPinvClose(
      '[0.1, 0.2, 0.3; 0.4, 0.5, 0.6; 0.7, 0.8, 0.9]',
      decExpected,
      'BigNumber',
      1e-60,
    );
    assertPenroseAxioms('[0.1, 0.2, 0.3; 0.4, 0.5, 0.6; 0.7, 0.8, 0.9]', 'number', 1e-13);

    // Repeating decimal in BigNumber (exact rank 1, 64-digit rounding noise)
    assertPinvClose('[1/3, 2/3; 2/3, 4/3]', '[3/25, 6/25; 6/25, 12/25]', 'BigNumber', 1e-60);
    assertPinvClose('[1/3, 2/3; 2/3, 4/3]', '[3/25, 6/25; 6/25, 12/25]', 'number', 1e-13);
    assertPenroseAxioms('[1/3, 2/3; 2/3, 4/3]', 'BigNumber', 1e-60);

    // Outer product of irrational floats (exact rank 1)
    assertPenroseAxioms(
      '[pi, 2*pi, 3*pi; sqrt(2), 2*sqrt(2), 3*sqrt(2); e, 2*e, 3*e]',
      'number',
      1e-13,
    );

    // Perturbation below float tolerance collapses to rank 1 in number, stays full rank in BigNumber
    assertPenroseAxioms('[1, 1, 1; 1, 1, 1 + 1e-15; 1, 1, 1]', 'number', 1e-13);
    assertPenroseAxioms('[1, 1; 1, 1 + 1e-50]', 'BigNumber', 1e-10);
  });

  it('handles extreme small and large scales without zero-collapse or overflow', () => {
    // Tiny nonzero scalars
    expect(evaluate('pinv(1e-16)', 'number').result).toBe('10000000000000000');
    expect(evaluate('pinv(1e-16)', 'BigNumber').result).toBe('10000000000000000');
    expect(evaluate('pinv(1e-50)', 'number').result).toBe('1e+50');
    expect(evaluate('pinv(1e-50)', 'BigNumber').result).toBe('1e+50');
    expect(evaluate('pinv(1e-16i)', 'number').result).toBe('-10000000000000000i');
    expect(evaluate('pinv(1e-16i)', 'BigNumber').result).toBe('-10000000000000000i');
    expect(evaluate('pinv(1e-400)', 'BigNumber').result).toBe('1e+400');

    // Small matrices & vectors
    assertPinvClose('[1e-13, 0; 0, 1e-13]', '[1e13, 0; 0, 1e13]', 'number', 1e-14);
    assertPinvClose('[1e-13, 0; 0, 1e-13]', '[1e13, 0; 0, 1e13]', 'BigNumber', 1e-60);
    assertPinvClose('[1e-13, 0; 0, 0]', '[1e13, 0; 0, 0]', 'number', 1e-14);
    assertPinvClose('[1e-13, 0; 0, 0]', '[1e13, 0; 0, 0]', 'BigNumber', 1e-60);
    assertPinvClose('[1e-13]', '[1e13]', 'number', 1e-14);
    assertPinvClose('[1e-13]', '[1e13]', 'BigNumber', 1e-60);
    assertPinvClose('[[1e-13]]', '[[1e13]]', 'number', 1e-14);
    assertPinvClose('[1e-100, 0; 0, 1e-100]', '[1e100, 0; 0, 1e100]', 'number', 1e-14);
    assertPinvClose('[1e-100, 0; 0, 1e-100]', '[1e100, 0; 0, 1e100]', 'BigNumber', 1e-60);
    assertPinvClose('[0, 2e-100; 0, 3e-100]', '[0, 0; 2e100/13, 3e100/13]', 'number', 1e-13);
    assertPinvClose('[0, 2e-100; 0, 3e-100]', '[0, 0; 2e100/13, 3e100/13]', 'BigNumber', 1e-60);
    assertPinvClose('[1e-200, 0]', '[1e200, 0]', 'number', 1e-14);
    assertPinvClose('[1e-400, 0; 0, 1e-400]', '[1e400, 0; 0, 1e400]', 'BigNumber', 1e-60);

    // Large matrices & vectors (past ~1e154 where unscaled C^H C overflows float64)
    assertPinvClose('[1e200, 0; 0, 0]', '[1e-200, 0; 0, 0]', 'number', 1e-14);
    assertPinvClose('[1e200, 0; 0, 0]', '[1e-200, 0; 0, 0]', 'BigNumber', 1e-60);
    assertPinvClose('[1e200, 0; 0, 1e200]', '[1e-200, 0; 0, 1e-200]', 'number', 1e-14);
    assertPinvClose('[1e200, 0; 0, 1e200]', '[1e-200, 0; 0, 1e-200]', 'BigNumber', 1e-60);
    assertPinvClose('[1e200, 0; 0, 1e200; 0, 0]', '[1e-200, 0, 0; 0, 1e-200, 0]', 'number', 1e-14);
    assertPinvClose('[1e200, 0]', '[1e-200, 0]', 'number', 1e-14);
    assertPinvClose('[0, 2e200; 0, 3e200]', '[0, 0; 2e-200/13, 3e-200/13]', 'number', 1e-13);
    assertPinvClose('[0, 2e400; 0, 3e400]', '[0, 0; 2e-400/13, 3e-400/13]', 'BigNumber', 1e-60);

    // Complex extreme scales
    assertPinvClose('[1e-100i, 0; 0, 0]', '[-1e100i, 0; 0, 0]', 'number', 1e-14);
    assertPinvClose('[0, 2e200i; 0, 3e200i]', '[0, 0; -2e-200i/13, -3e-200i/13]', 'number', 1e-13);
  });

  it('handles combinations: sparse + complex + non-leading pivot + extreme scale, Array, and Fraction in number mode', () => {
    for (const numericType of ['number', 'BigNumber'] as const) {
      expect(evaluate('typeOf(pinv(sparse([0, 2; 0, 3])))', numericType).result).toBe(
        '"SparseMatrix"',
      );
      expect(evaluate('typeOf(pinv(sparse([0, 2e-13i; 0, 3e-13i])))', numericType).result).toBe(
        '"SparseMatrix"',
      );
      assertPinvClose(
        'sparse([0, 2e-13i; 0, 3e-13i])',
        '[0i, 0i; -2e13i/13, -3e13i/13]',
        numericType,
        1e-13,
      );
      expect(evaluate('typeOf(pinv([0, 2; 0, 3].toArray()))', numericType).result).toBe('"Array"');
      assertPinvClose('[0, 2; 0, 3].toArray()', '[0, 0; 2/13, 3/13]', numericType, 1e-13);
    }

    // Explicit fraction() matrix with non-leading pivot in number mode
    expect(evaluate('pinv(fraction([0, 2; 0, 3]))', 'number').result).toBe(
      '[[0/1, 0/1], [2/13, 3/13]]',
    );
  });

  it('converts mixed Fraction, BigNumber, and number matrices without corrupting entries', () => {
    // Mixed Fraction + non-integer number, numeric string, and bigint (1D and 2D)
    expect(evaluate('pinv([fraction(1, 2), 0.5; 0, 1])', 'number').result).toBe(
      '[[2/1, -1/1], [0/1, 1/1]]',
    );
    expect(evaluate('pinv([fraction(1, 2), 0.5])', 'number').result).toBe('[1/1, 1/1]');
    expect(evaluate('pinv([fraction(1, 2), 1/3; 0, 1])', 'number').result).toBe(
      '[[2/1, -2/3], [0/1, 1/1]]',
    );
    expect(evaluate('pinv([fraction(1, 2), 1/3])', 'number').result).toBe('[18/13, 12/13]');
    expect(
      evaluate('pinv([fraction(1, 2), "2"; fraction(0, 1), fraction(1, 1)])', 'number').result,
    ).toBe('[[2/1, -4/1], [0/1, 1/1]]');
    expect(
      evaluate('pinv([fraction(1, 2), bigint(2); fraction(0, 1), fraction(1, 1)])', 'number')
        .result,
    ).toBe('[[2/1, -4/1], [0/1, 1/1]]');
    expect(evaluate('pinv([fraction(0, 1), "0"])', 'number').result).toBe('[0/1, 0/1]');

    // Mixed BigNumber + bigint, numeric string, and number (1D and 2D)
    expect(
      evaluate('pinv([bignumber(1), bigint(2); bignumber(0), bignumber(1)])', 'number').result,
    ).toBe('[[1, -2], [0, 1]]');
    expect(evaluate('pinv([bignumber(1), bigint(2)])', 'number').result).toBe('[0.2, 0.4]');
    expect(evaluate('pinv([bignumber(1), "2"; bignumber(0), bignumber(1)])', 'number').result).toBe(
      '[[1, -2], [0, 1]]',
    );
    expect(evaluate('pinv([bignumber(0), "0"])', 'number').result).toBe('[0, 0]');

    // Numeric strings and safe bigints in plain number 2D matrices
    expect(evaluate('pinv([1, "2"; 0, 1])', 'number').result).toBe('[[1, -2], [0, 1]]');
    expect(evaluate('pinv(["1", "2"; "0", "1"])', 'number').result).toBe('[[1, -2], [0, 1]]');
    expect(evaluate('pinv([1, bigint(2); 0, 1])', 'number').result).toBe('[[1, -2], [0, 1]]');

    // Invalid mixed types preserve type_mismatch / undefined_result / fraction_unsupported contracts
    expect(failure('pinv([fraction(1, 2), pi; 0, 1])', 'number').reason).toBe('type_mismatch');
    expect(failure('pinv([1, 1; 1, pi; 0, 0])', 'Fraction').reason).toBe('fraction_unsupported');
    expect(
      failure('pinv([fraction(1, 2), "bad"; fraction(0, 1), fraction(1, 1)])', 'number').reason,
    ).toBe('type_mismatch');
    expect(
      failure('pinv([fraction(1, 2), bignumber(2); fraction(0, 1), fraction(1, 1)])', 'number')
        .reason,
    ).toBe('type_mismatch');
    expect(
      failure('pinv([fraction(1, 2), 1 m; fraction(0, 1), fraction(1, 1)])', 'number').reason,
    ).toBe('type_mismatch');
    expect(
      failure('pinv([bignumber(1), fraction(1, 2); bignumber(0), bignumber(1)])', 'number').reason,
    ).toBe('type_mismatch');
    expect(failure('pinv([bignumber(1), 1/3; bignumber(0), bignumber(1)])', 'number').reason).toBe(
      'type_mismatch',
    );
    expect(
      failure('pinv([bignumber(1), "bad"; bignumber(0), bignumber(1)])', 'number').reason,
    ).toBe('type_mismatch');
    expect(failure('pinv([bignumber(1), 1 m; bignumber(0), bignumber(1)])', 'number').reason).toBe(
      'type_mismatch',
    );
    expect(failure('pinv([1, 1 m; 0, 1])', 'number').reason).toBe('type_mismatch');
    expect(failure('pinv([1, "bad"; 0, 1])', 'number').reason).toBe('type_mismatch');
    expect(failure('pinv([1, "Infinity"; 0, 1])', 'number').reason).toBe('undefined_result');
    expect(
      failure('pinv([bignumber(1), "Infinity"; bignumber(0), bignumber(1)])', 'number').reason,
    ).toBe('undefined_result');
  });

  it('returns accurate results on both structuredContent and content via calculate tool', async () => {
    const numberRes = await runToolContract(calculateTool, {
      expression: 'pinv([0, 1, 0; 0, 0, 1])',
      numericType: 'number',
    });
    expect(numberRes.isError).not.toBe(true);
    expect(numberRes.structuredContent).toMatchObject({
      result: '[[0, 0], [1, 0], [0, 1]]',
      resultType: 'DenseMatrix',
    });
    expect(textOf(numberRes)).toContain('Result: [[0, 0], [1, 0], [0, 1]]');

    const bigRes = await runToolContract(calculateTool, {
      expression: 'pinv([1, 2; 2, 4])',
      numericType: 'BigNumber',
      precision: 16,
    });
    expect(bigRes.isError).not.toBe(true);
    expect(bigRes.structuredContent).toMatchObject({
      result: '[[0.04, 0.08], [0.08, 0.16]]',
      resultType: 'DenseMatrix',
    });
    expect(textOf(bigRes)).toContain('Result: [[0.04, 0.08], [0.08, 0.16]]');

    const errRes = await runToolContract(calculateTool, {
      expression: 'pinv([[[1]]])',
      numericType: 'number',
    });
    expect(errRes.isError).toBe(true);
    expect(errRes.structuredContent).toMatchObject({
      error: {
        data: { reason: 'evaluation_failed' },
      },
    });
    expect(textOf(errRes)).toContain('Matrix must be two dimensional');
  });
});

describe('pinv fixes for #84 (rank-deficient decimals, projectors, covariances)', () => {
  const dependent = '[6.1,2.5,8.6;0.3,3.4,3.7;0.2,9.3,9.5;2,7.2,9.2]';

  it('matches exact Fraction on dependent decimal columns across shapes and storage types', async () => {
    const expectedVec = '[-5822690/53966267; 14065000/53966267; 8242310/53966267]';
    const err = Number(
      evaluate(`max(abs(pinv(${dependent}) * [1;2;3;4] - ${expectedVec}))`, 'number').result,
    );
    expect(err).toBeLessThan(1e-12);
    assertPenroseAxioms(dependent, 'number', 1e-12);

    // Wide (transposed), sparse, Array, and complex scaled forms
    assertPenroseAxioms(`transpose(${dependent})`, 'number', 1e-12);
    expect(
      Number(evaluate(`max(abs(pinv(transpose(${dependent}))))`, 'number').result),
    ).toBeLessThan(1);
    expect(evaluate(`typeOf(pinv(sparse(${dependent})))`, 'number').result).toBe('"SparseMatrix"');
    expect(Number(evaluate(`max(abs(pinv(sparse(${dependent}))))`, 'number').result)).toBeLessThan(
      1,
    );
    expect(evaluate(`typeOf(pinv(${dependent}.toArray()))`, 'number').result).toBe('"Array"');
    expect(
      Number(
        evaluate(`max(abs(pinv(${dependent}.toArray()) * [1;2;3;4] - ${expectedVec}))`, 'number')
          .result,
      ),
    ).toBeLessThan(1e-12);
    assertPenroseAxioms(
      `[6.1i,2.5i,8.6i;0.3i,3.4i,3.7i;0.2i,9.3i,9.5i;2i,7.2i,9.2i]`,
      'number',
      1e-12,
    );

    const response = await runToolContract(calculateTool, {
      expression: `pinv(${dependent}) * [1;2;3;4]`,
      numericType: 'number',
      precision: 6,
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({
      result: '[[-0.107895], [0.260626], [0.152731]]',
      resultType: 'DenseMatrix',
    });
    expect(textOf(response)).toContain('Result: [[-0.107895], [0.260626], [0.152731]]');
  });

  it('keeps real, BigNumber, Complex, and zero-padded projectors rank-deficient', async () => {
    // 2×2 real projector and its zero-padded tall/wide forms
    assertPinvClose(
      'identity(2) - [9;2]*[[9,2]]/85',
      '[4/85, -18/85; -18/85, 81/85]',
      'number',
      1e-13,
    );
    assertPinvClose(
      '[1-81/85,-18/85;-18/85,1-4/85;0,0]',
      '[4/85, -18/85, 0; -18/85, 81/85, 0]',
      'number',
      1e-13,
    );
    assertPinvClose(
      '[1-81/85,-18/85,0;-18/85,1-4/85,0]',
      '[4/85, -18/85; -18/85, 81/85; 0, 0]',
      'number',
      1e-13,
    );

    // 3×3 real projector
    assertPinvClose(
      'identity(3) - [1;1;10]*[[1,1,10]]/102',
      '[101/102, -1/102, -5/51; -1/102, 101/102, -5/51; -5/51, -5/51, 1/51]',
      'number',
      1e-13,
    );

    // 2×2 BigNumber projectors
    assertPinvClose(
      'identity(2) - [1;13]*[[1,13]]/170',
      '[169/170, -13/170; -13/170, 1/170]',
      'BigNumber',
      1e-60,
    );
    assertPinvClose(
      'identity(2) - [1;14]*[[1,14]]/197',
      '[196/197, -14/197; -14/197, 1/197]',
      'BigNumber',
      1e-60,
    );

    // 2×2 Complex projectors
    assertPinvClose(
      'identity(2) - [1+i;8]*[[1-i,8]]/66',
      'identity(2) - [1+i;8]*[[1-i,8]]/66',
      'number',
      1e-13,
    );
    assertPinvClose(
      'identity(2) - [9+i;2]*[[9-i,2]]/86',
      'identity(2) - [9+i;2]*[[9-i,2]]/86',
      'number',
      1e-13,
    );
    assertPinvClose(
      'identity(2) - [1+i;12]*[[1-i,12]]/146',
      'identity(2) - [1+i;12]*[[1-i,12]]/146',
      'number',
      1e-13,
    );

    const numProj = await runToolContract(calculateTool, {
      expression: 'pinv(identity(2) - [9;2]*[[9,2]]/85)',
      numericType: 'number',
      precision: 6,
    });
    expect(numProj.structuredContent).toMatchObject({
      result: '[[0.0470588, -0.211765], [-0.211765, 0.952941]]',
      resultType: 'DenseMatrix',
    });
    expect(textOf(numProj)).toContain('Result: [[0.0470588, -0.211765], [-0.211765, 0.952941]]');

    const bigProj = await runToolContract(calculateTool, {
      expression: 'pinv(identity(2) - [1;13]*[[1,13]]/170)',
      numericType: 'BigNumber',
      precision: 6,
    });
    expect(bigProj.structuredContent).toMatchObject({
      result: '[[0.994118, -0.0764706], [-0.0764706, 0.00588235]]',
      resultType: 'DenseMatrix',
    });
    expect(textOf(bigProj)).toContain('Result: [[0.994118, -0.0764706], [-0.0764706, 0.00588235]]');
  });

  it('keeps centered covariance matrices X_c^T X_c rank-deficient', () => {
    const x = '[-4,-3.6,-4.3;7.5,5.7,-4.1;3.2,-2.6,-8.6]';
    const cov = `transpose(${x} - ones(3,3)*${x}/3) * (${x} - ones(3,3)*${x}/3)`;
    const expected =
      '[6487372407950/441755234943867, -2312297531650/441755234943867, -6822941191150/441755234943867; -2312297531650/441755234943867, 6060329868950/441755234943867, 7236592586150/441755234943867; -6822941191150/441755234943867, 7236592586150/441755234943867, 11584641240200/441755234943867]';
    assertPinvClose(cov, expected, 'number', 1e-12);
    assertPenroseAxioms(cov, 'number', 1e-12);
  });
});

describe('pinv fixes for #81 (extreme-exponent BigNumber decoupling and rank-2 Cauchy–Binet)', () => {
  it.each([
    ['[S,S;S,1;0,0]', 1, 1],
    ['[0,0;S,S;S,1]', 1, 2],
    ['[S,S;0,0;S,1]', 1, 1],
    ['[S,S,0;S,1,0]', 1, 1],
    ['[0,S,S;0,S,1]', 2, 1],
    ['[S,0,S;S,0,1]', 1, 1],
    ['[S,S,0;S,1,0;0,0,0]', 1, 1],
    ['transpose([S,S;S,1;0,0])', 1, 1],
    ['sparse([S,S;S,1;0,0])', 1, 1],
    ['[S,S;S,1;0,0].toArray()', 1, 1],
  ])(
    'preserves 64-digit accuracy for zero-padded %s at S = 1e1000 and 1e10000',
    (shape, row, col) => {
      for (const [scale, expected] of [
        ['1e1000', '-1e-2000'],
        ['1e10000', '-1e-20000'],
      ] as const) {
        const expr = `pinv(${shape.replaceAll('S', scale)})[${row},${col}]`;
        expect(evaluate(expr, 'BigNumber').result).toBe(expected);
        expect(
          Number(evaluate(`abs(1 - (${expr}) * (-${scale}^2))`, 'BigNumber').result),
        ).toBeLessThan(1e-60);
      }
      expect(evaluate('config().precision', 'BigNumber').result).toBe('64');
    },
  );

  it('decouples block-diagonal embeddings at S = 1e1000 without raising precision', async () => {
    expect(evaluate('pinv([1e1000,1e1000,0;1e1000,1,0;0,0,1])[1,1]', 'BigNumber').result).toBe(
      '-1e-2000',
    );
    expect(evaluate('pinv([1e1000,1e1000,0;1e1000,1,0;0,0,1])[3,3]', 'BigNumber').result).toBe('1');
    expect(
      evaluate('pinv([1e1000,1e1000,0;1e1000,1,0;0,0,1e-1000])[1,1]', 'BigNumber').result,
    ).toBe('-1e-2000');
    expect(
      evaluate('pinv([1e1000,1e1000,0;1e1000,1,0;0,0,1e-1000])[3,3]', 'BigNumber').result,
    ).toBe('1e+1000');
    // Permuted block order and two nontrivial blocks
    expect(evaluate('pinv([1,0,0;0,1e1000,1e1000;0,1e1000,1])[2,2]', 'BigNumber').result).toBe(
      '-1e-2000',
    );
    expect(
      evaluate('pinv([1e1000,1e1000,0,0;1e1000,1,0,0;0,0,1,2;0,0,3,4])[1,1]', 'BigNumber').result,
    ).toBe('-1e-2000');
    expect(
      evaluate('pinv([1e1000,1e1000,0,0;1e1000,1,0,0;0,0,1,2;0,0,3,4])[3,3]', 'BigNumber').result,
    ).toBe('-2');
    expect(evaluate('config().precision', 'BigNumber').result).toBe('64');

    const response = await runToolContract(calculateTool, {
      expression: 'pinv([1e1000,1e1000;1e1000,1;0,0])[1,1]',
      numericType: 'BigNumber',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({
      result: '-1e-2000',
      resultType: 'BigNumber',
    });
    expect(textOf(response)).toContain('Result: -1e-2000');
  });

  it.each<[string, string, string]>([
    ['[S,S;S,1;S,1]', '-1e-2000', '-1e-20000'],
    ['[S,S,S;S,1,1]', '-1e-2000', '-1e-20000'],
    ['[S,S,S;S,1,1;S,1,1]', '-1e-2000', '-1e-20000'],
    ['[S,S;S,1;2*S,2]', '-1e-2000', '-1e-20000'],
    ['[S,S,2*S;S,1,2]', '-1e-2000', '-1e-20000'],
    ['[S,S;S,1;2*S,2*S]', '-2e-2001', '-2e-20001'],
    ['[S,S,S;S,1,1;S,2,2]', '-1.5e-2000', '-1.5e-20000'],
    ['[S,S,13*S;S,1,13;S,7,91]', '-4e-2000', '-4e-20000'],
  ])('recovers small rank-2 entry of %s at S = 1e1000 and 1e10000', (shape, exp1000, exp10000) => {
    for (const [scale, expected] of [
      ['1e1000', exp1000],
      ['1e10000', exp10000],
    ] as const) {
      const expr = `pinv(${shape.replaceAll('S', scale)})[1,1]`;
      expect(evaluate(expr, 'BigNumber').result).toBe(expected);
      expect(
        Number(evaluate(`abs(1 - (${expr}) / (${expected}))`, 'BigNumber').result),
      ).toBeLessThan(1e-60);
    }
    expect(evaluate('config().precision', 'BigNumber').result).toBe('64');
  });

  it('recovers scaled-row/column rank-2 entries in number and Complex modes at S = 1e16', async () => {
    for (const expr of [
      'pinv([1e16,1e16;1e16,1;2e16,2])[1,1]',
      'pinv([1e16,1e16,2e16;1e16,1,2])[1,1]',
    ]) {
      const response = await runToolContract(calculateTool, {
        expression: expr,
        numericType: 'number',
        precision: 12,
      });
      expect(response.structuredContent).toMatchObject({ result: '-1e-32', resultType: 'number' });
      expect(textOf(response)).toContain('Result: -1e-32');
    }
    const complexRes = await runToolContract(calculateTool, {
      expression: 'pinv([1e16*i,1e16;1e16,-i;2e16,-2i])[1,1]',
      numericType: 'number',
      precision: 12,
    });
    expect(complexRes.structuredContent).toMatchObject({
      result: '1e-32i',
      resultType: 'Complex',
    });
    expect(textOf(complexRes)).toContain('Result: 1e-32i');
  });

  it('enforces the evaluation deadline inside Cauchy–Binet loops', () => {
    const shortService = new MathService({
      maxExpressionLength: 4_000,
      evaluationTimeoutMs: 5_000,
      maxResultLength: 100_000,
    });
    let calls = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => {
      calls += 1;
      // Past pinv2DBlocks + pinv2DField (~69 checks) so timeout trips inside pinvMby2Field (20 checks).
      return calls < 75 ? 1_000 : 10_000;
    });
    expect(
      failure(
        'pinv(concat([[1e1000, 1e1000]], concat(ones(19, 1) * 1e1000, ones(19, 1), 2), 1))[1,1]',
        'BigNumber',
        shortService,
      ).reason,
    ).toBe('evaluation_timeout');
    expect(calls).toBe(75);
  });
});

describe('pinv Householder QR-noise precision retry (coupled rank-3)', () => {
  it('retries and recovers small entries drowned by L or U^H Householder QR noise', async () => {
    // Tall 4×3 coupled rank-3 (L goes through Householder QR)
    const numTall = await runToolContract(calculateTool, {
      expression: 'pinv([1e16,1e16,0;1e16,1,1;2e16,2,2;0,1,1e16])[1,1]',
      numericType: 'number',
      precision: 12,
    });
    expect(numTall.structuredContent).toMatchObject({ result: '-1e-32', resultType: 'number' });
    expect(textOf(numTall)).toContain('Result: -1e-32');

    const bigTall = await runToolContract(calculateTool, {
      expression: 'pinv([1e80,1e80,0;1e80,1,1;2e80,2,2;0,1,1e80])[1,1]',
      numericType: 'BigNumber',
      precision: 12,
    });
    expect(bigTall.structuredContent).toMatchObject({
      result: '-1e-160',
      resultType: 'BigNumber',
    });
    expect(textOf(bigTall)).toContain('Result: -1e-160');

    // Wide 3×4 coupled rank-3 (U^H goes through Householder QR)
    expect(
      Number(
        evaluate(
          'abs(1 - pinv(transpose([1e16,1e16,0;1e16,1,1;2e16,2,2;0,1,1e16]))[1,1] / -1e-32)',
          'number',
        ).result,
      ),
    ).toBeLessThan(1e-12);
    expect(
      Number(
        evaluate(
          'abs(1 - pinv(transpose([1e80,1e80,0;1e80,1,1;2e80,2,2;0,1,1e80]))[1,1] / -1e-160)',
          'BigNumber',
        ).result,
      ),
    ).toBeLessThan(1e-60);

    // Complex coupled rank-3
    const cpxTall = await runToolContract(calculateTool, {
      expression: 'pinv([1e16*i,1e16,0;1e16,-i,1;2e16,-2i,2;0,1,1e16])[1,1]',
      numericType: 'number',
      precision: 12,
    });
    expect(cpxTall.structuredContent).toMatchObject({ result: '1e-32i', resultType: 'Complex' });
    expect(textOf(cpxTall)).toContain('Result: 1e-32i');
  });

  it.each([
    ['number', 5000, 1e-12],
    ['BigNumber', 1200, 1e-60],
  ] as const)(
    'does not trigger wide-precision retry on well-scaled tall OLS matrices (%s, n=%i)',
    (numericType, n, tol) => {
      if (!all) throw new Error('mathjs factories unavailable');
      const math = create(all, { number: numericType });
      math.import([numericPinv()], { override: true });
      const bigNumberCtor = (
        math as unknown as {
          BigNumber: { clone: (config: { precision: number }) => unknown };
        }
      ).BigNumber;
      const cloneSpy = vi.spyOn(bigNumberCtor, 'clone');

      // Exact closed forms: -6 / (n(n+1)) and -(8n + 14) / (n(n+1)); n > 1000 arms the retry path.
      const cases = [
        {
          expr: `pinv(transpose([1:${n}, ones(${n})]))[1,1]`,
          expected: `-6 / (${n} * ${n + 1})`,
        },
        {
          expr: `pinv(transpose([1:${n}, (1:${n}) + 0.5]))[1,1]`,
          expected: `-${8 * n + 14} / (${n} * ${n + 1})`,
        },
      ] as const;

      for (const { expr, expected } of cases) {
        cloneSpy.mockClear();
        const got = math.evaluate(expr);
        expect(cloneSpy, `${numericType} spurious retry on ${expr}`).not.toHaveBeenCalled();

        const directErr = Number(math.evaluate(`abs(got / (${expected}) - 1)`, { got }));
        expect(directErr, `${numericType} direct accuracy on ${expr}`).toBeLessThan(tol);
      }

      // Service-level wiring check on the first tall OLS case.
      const first = cases[0];
      const relErr = Number(
        evaluate(`abs((${first.expr}) / (${first.expected}) - 1)`, numericType).result,
      );
      expect(relErr, `${numericType} service accuracy on ${first.expr}`).toBeLessThan(tol);

      // Control: genuine QR-noise drowning still triggers the wide-precision retry.
      cloneSpy.mockClear();
      const scale = numericType === 'number' ? '1e16' : '1e80';
      math.evaluate(`pinv([${scale},${scale},0;${scale},1,1;2*${scale},2,2;0,1,${scale}])[1,1]`);
      expect(cloneSpy, `${numericType} expected retry on coupled rank-3`).toHaveBeenCalledTimes(1);
    },
  );
});

describe('pinv balanced-scale rank floor (full-rank preservation & skewed projectors)', () => {
  it('preserves cross-scaled and near-singular full-rank matrices without collapsing rank', () => {
    // Cross-scaled 2×2 BigNumber: det = 1e-35, exact inverse = [1e5 + 1e-30, -1e35; -1e35, 1e65] (29+ digits).
    const bn2 = '[1e30, 1; 1, 1e-30 + 1e-65]';
    expect(Number(evaluate(`abs(pinv(${bn2})[1, 1] / 1e5 - 1)`, 'BigNumber').result)).toBeLessThan(
      1e-28,
    );
    expect(
      Number(evaluate(`abs(pinv(${bn2})[1, 2] / (-1e35) - 1)`, 'BigNumber').result),
    ).toBeLessThan(1e-28);
    expect(Number(evaluate(`abs(pinv(${bn2})[2, 2] / 1e65 - 1)`, 'BigNumber').result)).toBeLessThan(
      1e-28,
    );

    // Cross-scaled 3×3 BigNumber: det = -1e-30 + 1e-35 - 1e-65, A^-1[3,3] = 1e-35 / det ≈ -1/99999.
    const bn3 = '[1e30, 1, 1; 1, 1e-30 + 1e-65, 0; 1, 0, 1]';
    expect(
      Number(evaluate(`abs(pinv(${bn3})[3, 3] / (-1 / 99999) - 1)`, 'BigNumber').result),
    ).toBeLessThan(1e-28);
    expect(
      Number(evaluate(`abs(pinv(${bn3})[1, 1] / (-100000 / 99999) - 1)`, 'BigNumber').result),
    ).toBeLessThan(1e-28);
    expect(
      Number(
        evaluate(`abs(pinv(${bn3})[2, 2] / (-1e60 * 100000 / 99999) - 1)`, 'BigNumber').result,
      ),
    ).toBeLessThan(1e-28);

    // Cross-scaled 2×2 number: det = 1e-10, inverse = [1e4, -1e10; -1e10, 1e16] (6+ digits).
    const num2 = '[1e6, 1; 1, 1e-6 + 1e-16]';
    expect(Number(evaluate(`abs(pinv(${num2})[1, 1] / 1e4 - 1)`, 'number').result)).toBeLessThan(
      1e-5,
    );
    expect(
      Number(evaluate(`abs(pinv(${num2})[1, 2] / (-1e10) - 1)`, 'number').result),
    ).toBeLessThan(1e-5);
    expect(Number(evaluate(`abs(pinv(${num2})[2, 2] / 1e16 - 1)`, 'number').result)).toBeLessThan(
      1e-5,
    );

    // Balanced row/col maxes with small local Schur scale: inverse has [2,2]=4e10, [2,3]=-2e10, [3,3]=1e10 (6+ digits).
    const num3 = '[1e8, 1e8, 2e8; 1e8, 1, 2; 2e8, 2, 4 + 1e-10]';
    expect(Number(evaluate(`abs(pinv(${num3})[3, 3] / 1e10 - 1)`, 'number').result)).toBeLessThan(
      1e-5,
    );
    expect(
      Number(evaluate(`abs(pinv(${num3})[2, 3] / (-2e10) - 1)`, 'number').result),
    ).toBeLessThan(1e-5);
    expect(Number(evaluate(`abs(pinv(${num3})[2, 2] / 4e10 - 1)`, 'number').result)).toBeLessThan(
      1e-5,
    );

    // Near-singular 2×2 matrices with perturbations 2e-15..7e-15 stay full rank.
    for (const eps of ['2e-15', '5e-15', '7e-15'] as const) {
      const mat = `[1, 1; 1, 1 + ${eps}]`;
      const exactDiag = `1 / ((1 + ${eps}) - 1)`;
      expect(
        Number(evaluate(`abs(pinv(${mat})[2, 2] / (${exactDiag}) - 1)`, 'number').result),
      ).toBeLessThan(1e-12);
      assertPenroseAxioms(mat, 'number', 1e-12);
    }

    // Unbalanced row/col full-rank matrices stay full rank.
    assertPinvClose(
      '[5e6, 1; 5e6 + 0.01, 1; 5e6 + 0.02, 1]',
      '[-50, 0, 50; 250000000 + 5/6, 1/3, -250000000 - 1/6]',
      'number',
      1e-7,
    );
    expect(
      Number(evaluate('abs(pinv([1e5, 1e5 + 1e-6; 1, 1])[1, 1] / (-1e6) - 1)', 'number').result),
    ).toBeLessThan(1e-4);
    expect(
      Number(evaluate('abs(pinv([1e5, 1e5 + 1e-6; 1, 1])[2, 2] / (-1e11) - 1)', 'number').result),
    ).toBeLessThan(1e-4);
  });

  it('keeps skewed real, Complex, 3×3, and BigNumber projectors rank-deficient', () => {
    // 2×2 real skewed projectors (k = 150, 1000)
    const p150 = 'identity(2) - [150; 1] * [[150, 1]] / 22501';
    assertPinvClose(p150, p150, 'number', 1e-12);
    assertPenroseAxioms(p150, 'number', 1e-12);

    const p1000 = 'identity(2) - [1000; 1] * [[1000, 1]] / 1000001';
    assertPinvClose(p1000, p1000, 'number', 1e-12);
    assertPenroseAxioms(p1000, 'number', 1e-12);

    // Zero-padded, Array, Sparse, and Fraction-mode fallback forms of skewed projector
    assertPinvClose(
      'concat(identity(2) - [1000; 1] * [[1000, 1]] / 1000001, zeros(1, 2), 1)',
      'concat(identity(2) - [1000; 1] * [[1000, 1]] / 1000001, zeros(2, 1), 2)',
      'number',
      1e-12,
    );
    assertPinvClose(`(${p1000}).toArray()`, p1000, 'number', 1e-12);
    assertPinvClose(`sparse(${p1000})`, p1000, 'number', 1e-12);
    expect(
      evaluate(
        'round(pinv(number(identity(2)) - number([1000; 1]) * number([[1000, 1]]) / number(1000001)) * number(1000001))',
        'Fraction',
      ).result,
    ).toBe('[[1, -1000], [-1000, 1000000]]');

    // 2×2 Complex skewed projector
    const pCpx = 'identity(2) - [1+i; 1000] * [[1-i, 1000]] / 1000002';
    assertPinvClose(pCpx, pCpx, 'number', 1e-12);
    assertPenroseAxioms(pCpx, 'number', 1e-12);

    // 3×3 real skewed projector
    const p3 = 'identity(3) - [1; 1000; 1000000] * [[1, 1000, 1000000]] / 1000001000001';
    assertPinvClose(p3, p3, 'number', 1e-12);
    assertPenroseAxioms(p3, 'number', 1e-12);

    // 2×2 BigNumber skewed projectors (powers of 10 and non-terminating denominators)
    for (const k of ['1e10', '1e10 + 7', '1e15', '1e15 + 7'] as const) {
      const pBig = `identity(2) - [${k}; 1] * [[${k}, 1]] / ((${k})^2 + 1)`;
      assertPinvClose(pBig, pBig, 'BigNumber', 1e-60);
      assertPenroseAxioms(pBig, 'BigNumber', 1e-60);
    }
    const pBigFrac =
      'bignumber(identity(2)) - bignumber([1000000000000007; 1]) * bignumber([[1000000000000007, 1]]) / bignumber("1000000000000014000000000000050")';
    expect(
      Number(evaluate(`max(abs(pinv(${pBigFrac}) - (${pBigFrac})))`, 'Fraction').result),
    ).toBeLessThan(1e-60);
  });
});
