/**
 * @fileoverview Tests for the linear algebra numericType "Fraction" eliminates over exact
 * complex rationals: `inv`, `pinv`, `det`, `lup`, and `lusolve`, and over plain numbers.
 * @module services/math/exact-elimination.test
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

describe('matrix decompositions under Fraction', () => {
  it.each([
    ['qr([3, 4; 4, 3])', 'Q: [[3/5, 4/5], [4/5, -3/5]]\nR: [[5/1, 24/5], [0, 7/5]]'],
    ['schur([1, 0; 0, 2])', '{"U": [[1/1, 0/1], [0/1, 1/1]], "T": [[1/1, 0/1], [0/1, 2/1]]}'],
  ])('%s takes its square roots exactly', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });
});

describe('matrix pivots under Fraction', () => {
  it.each([
    [
      'inv([1, 2, 3; 0, 1, 4; 5, 6, 0])',
      '[[-24/1, 18/1, 5/1], [20/1, -15/1, -4/1], [-5/1, 4/1, 1/1]]',
    ],
    [
      'inv([0, 1, 2; 1, 0, 3; 4, -3, 8])',
      '[[-9/2, 7/1, -3/2], [-2/1, 4/1, -1/1], [3/2, -2/1, 1/2]]',
    ],
    [
      'inv([1, 2, 3, 4; 0, 1, 2, 3; 0, 0, 1, 2; 1, 0, 0, 1])',
      '[[1/1, -2/1, 1/1, 0/1], [-1/1, 3/1, -3/1, 1/1], [2/1, -4/1, 3/1, -2/1], [-1/1, 2/1, -1/1, 1/1]]',
    ],
    ['det([1, 2, 3; 0, 1, 4; 5, 6, 0])', '1/1'],
    ['lusolve([1, 2, 3; 0, 1, 4; 5, 6, 0], [1; 2; 3])', '[[27/1], [-22/1], [6/1]]'],
    [
      'lup([1, 2, 3; 0, 1, 4; 5, 6, 0])',
      'L: [[1, 0, 0], [0/1, 1, 0], [1/5, 4/5, 1]]\nU: [[5/1, 6/1, 0/1], [0, 1/1, 4/1], [0, 0, -1/5]]\nP: 2,1,0',
    ],
    [
      'lup(sparse([1, 2, 3; 0, 1, 4; 5, 6, 0]))',
      'L: [[1, 0, 0], [0, 1, 0], [1/5, 4/5, 1]]\nU: [[5/1, 6/1, 0], [0, 1/1, 4/1], [0, 0, -1/5]]\nP: 2,1,0',
    ],
    // Complex entries whose magnitudes are rational, or no pivot comparison at all.
    [
      'inv([1, 1+i, 0, 0; 0, 1, i, 0; 0, 0, 1, 1-i; 0, 0, 0, 1])',
      '[[1, -1 - i, -1 + i, -2i], [0, 1, -i, 1 + i], [0, 0, 1, -1 + i], [0, 0, 0, 1]]',
    ],
    ['inv([i, 0, 0; 0, 1, 0; 0, 0, 1])', '[[-i, 0, 0], [0, 1, 0], [0, 0, 1]]'],
    ['det([1, 0, 0; 1+i, 1, 0; 0, 0, 1])', '1'],
    ['det([i, 1, 0, 0; 1, i, 1, 0; 0, 1, i, 1; 0, 0, 1, i])', '5'],
    ['expm([0, 0; 3+4i, 0])', '[[1, 0], [3 + 4i, 1]]'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('inverts a 3×3 complex matrix whose pivot magnitude is irrational, on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'inv([1, 0, 0; 1+i, 1, 0; 0, 0, 1])',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({
      result: '[[1, 0, 0], [-1 - i, 1, 0], [0, 0, 1]]',
      resultType: 'DenseMatrix',
    });
    expect(textOf(response)).toContain('Result: [[1, 0, 0], [-1 - i, 1, 0], [0, 0, 1]]');
  });

  it.each([
    // |1+i| = √2 against |1|: the pivot swaps rows.
    ['inv([1, 0, 0; 0, 1, 0; 1+i, 0, 1])', '[[1, 0, 0], [0, 1, 0], [-1 - i, 0, 1]]'],
    // Two complex candidates, |i| < |1+i|: the pivot swaps rows.
    ['inv([i, 1, 0; 1+i, 1, 0; 0, 0, 1])', '[[-1, 1, 0], [1 + i, -i, 0], [0, 0, 1]]'],
    [
      'inv([1, 0, 0, 0; i, 1, 0, 0; 0, 1+i, 1, 0; 2i, 0, 1-i, 1])',
      '[[1, 0, 0, 0], [-i, 1, 0, 0], [-1 + i, -1 - i, 1, 0], [-4i, 2, -1 + i, 1]]',
    ],
    ['pinv([1, 0, 0; 1+i, 1, 0; 0, 0, 1])', '[[1, 0, 0], [-1 - i, 1, 0], [0, 0, 1]]'],
    ['lusolve([1, 0, 0; 1+i, 1, 0; 0, 0, 1], [1; 2; 3])', '[[1], [1 - i], [3]]'],
    ['lusolve(sparse([1, 0, 0; 1+i, 1, 0; 0, 0, 1]), [1; 2; 3])', '[[1], [1 - i], [3/1]]'],
    /**
     * Only the larger pivot keeps every step exact: |4+4i| = √32 beats |3+4i| = 5,
     * and |2+2i| = √8 beats |1+2i| = √5. The smaller one would divide by 25 or 5.
     */
    ['lusolve([3+4i, 1; 4+4i, 1], [4+4i; 5+4i])', '[[1], [1]]'],
    ['lusolve([1+2i, 1; 2+2i, 1], [2+2i; 3+2i])', '[[1], [1]]'],
    // Equal irrational magnitudes: no swap.
    ['lup([1+i, 1; 1-i, 2])', 'L: [[1, 0], [-i, 1]]\nU: [[1 + i, 1/1], [0, 2 + i]]\nP: 0,1'],
    ['expm([0, 0; 1+i, 0])', '[[1, 0], [1 + i, 1]]'],
    [
      'eigs([1, 1+i; 0, 2])',
      '{"values": [1, 2], "eigenvectors": [{"value": 1, "vector": [-1, 0]}, {"value": 2, "vector": [1 + i, 1]}]}',
    ],
  ])('%s → %s, comparing irrational magnitudes', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('returns an inverse that multiplies back to the identity', () => {
    for (const matrix of ['[i, 1, 0; 1+i, 1, 0; 0, 0, 1]', '[1, 0, 0; 1+i, 1, 0; 0, 0, 1]']) {
      expect(evaluate(`inv(${matrix}) * ${matrix}`).result).toBe(
        '[[1, 0, 0], [0, 1, 0], [0, 0, 1]]',
      );
    }
  });

  it.each([
    // An entry of the inverse is (1 - 2i)/5, which a 64-bit float pair cannot hold.
    'inv([1+2i, 0, 0; 0, 1, 0; 0, 0, 1])',
    // An entry of the inverse is (1 - i)/2: a complex result needs safe-integer parts.
    'inv([0, 1, 0; 1+i, 0, 0; 0, 0, 1])',
    'i/3*3',
    'abs(1+i)',
  ])('%s still fails with fraction_unsupported', async (expression) => {
    const response = await runToolContract(calculateTool, { expression, numericType: 'Fraction' });
    expect(response.structuredContent).toMatchObject({
      error: { data: { reason: 'fraction_unsupported' } },
    });
    expect(textOf(response)).toContain('reason fraction_unsupported');
  });

  it('keeps the singular-matrix failures', () => {
    // A column of complex zeros is caught by math.js's own pivot check.
    expect(failure('inv([0i, 1, 0; 0, 1, 0; 0, 0, 1])')).toMatchObject({
      reason: 'evaluation_failed',
      message: expect.stringContaining('determinant is zero'),
    });
    expect(failure('inv([1, 2, 3; 2, 4, 6; 1, 1, 1])').reason).toBe('undefined_result');
  });
});

/**
 * Elimination over a complex matrix carries its intermediates as exact complex
 * rationals, so only an entry of the result can make it fail. Each inverse here
 * has Gaussian-integer entries, while an intermediate — a pivot reciprocal such as
 * 1/(3 - i) = (3 + i)/10, or 10^16 + 1 past 2^53 — has no 64-bit float pair.
 */
describe('exact complex elimination under Fraction', () => {
  /**
   * A 4×4 and an 8×8 Gaussian-integer matrix whose determinant is a unit, with that
   * determinant, their inverse, and the first column of the identity to solve for.
   */
  const unimodular = [
    [
      '[1, 0, 2i, 0; 1 - 2i, 1, 2, 2 + 1i; 0, 0, 0, 1; 0, 0, -1, 0]',
      '1',
      '[1, 0, 0, 2i; -1 + 2i, 1, -2 - 1i, -2 - 2i; 0, 0, 0, -1; 0, 0, 1, 0]',
      '[1; 0; 0; 0]',
    ],
    [
      '[0, 1, 0, 1, 0, 1, 0, 0; 4, 0, 0, 0, 0, 8 - 16i, -1i, 8 + 4i; 0, 0, 1, 0, 0, 1 + 1i, 0, 0; 0, 0, 0, 0, 0, 1, 0, 0; 1, 0, 0, 0, 0, 2 - 4i, 0, 2 + 1i; 0, 0, 0, 0, 1, 0, 0, 0; 0, 0, 0, 0, 0, 1 - 4i, 0, 1; 0, 1, 0, 0, 0, 0, 0, 0]',
      'i',
      '[0, 0, 0, 4 - 3i, 1, 0, -2 - 1i, 0; 0, 0, 0, 0, 0, 0, 0, 1; 0, 0, 1, -1 - 1i, 0, 0, 0, 0; 1, 0, 0, -1, 0, 0, 0, -1; 0, 0, 0, 0, 0, 1, 0, 0; 0, 0, 0, 1, 0, 0, 0, 0; 0, 1i, 0, 0, -4i, 0, 0, 0; 0, 0, 0, -1 + 4i, 0, 0, 1, 0]',
      '[1; 0; 0; 0; 0; 0; 0; 0]',
    ],
  ] as const;

  it('inverts a unit lower-triangular matrix whose pivot reciprocal is not dyadic, on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'inv([1, 0, 0; 0, 1, 0; 0, 3-i, 1])',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({
      result: '[[1, 0, 0], [0, 1, 0], [0, -3 + i, 1]]',
      resultType: 'DenseMatrix',
    });
    expect(textOf(response)).toContain('Result: [[1, 0, 0], [0, 1, 0], [0, -3 + i, 1]]');
  });

  it.each(unimodular)('inverts %s exactly', (matrix, determinant, inverse, e1) => {
    expect(evaluate(`deepEqual(inv(${matrix}), ${inverse})`).result).toBe('true');
    expect(evaluate(`deepEqual(pinv(${matrix}), ${inverse})`).result).toBe('true');
    expect(evaluate(`deepEqual(lusolve(${matrix}, ${e1}), column(${inverse}, 1))`).result).toBe(
      'true',
    );
    expect(evaluate(`det(${matrix})`).result).toBe(determinant);
  });

  it.each([
    // |67108863 + 67108865i|² = 2^53 + 2 just beats |67108864 + 67108864i|² = 2^53.
    ['lusolve([67108864 + 67108864i, 1; 67108863 + 67108865i, 0], [1; 0])', '[[0], [1]]'],
    ['lusolve([1, 0, 0; 0, 1, 0; 0, 3-i, 1], [1; 2; 3])', '[[1], [2], [-3 + 2i]]'],
    // (10^8 + i)(10^8 - i) = 10^16 + 1, past 2^53, before the 10^16 cancels.
    ['det([10^8+i, 10^8+0i; 10^8+0i, 10^8-i])', '1'],
    [
      'inv([10^8+i, 10^8+0i; 10^8+0i, 10^8-i])',
      '[[100000000 - i, -100000000], [-100000000, 100000000 + i]]',
    ],
    // A pivot of (3+4i)/3, whose magnitude 5/3 no float holds, is compared with 1.
    ['lusolve([3, -3-4i, 0; 1, 0, 1; 0, 1, 0], [-4i; 2; 1])', '[[1], [1], [1]]'],
    // A BigNumber beside held values: (3 - i)·(3·1 - 1·1) - 1.
    ['det([3-i, 1, 0; 1, bignumber(3), 1; 0, 1, 1])', '5 - 2i'],
    // A³ = 0, so exp(A) = I + A + A²/2; the Padé pivots and coefficients are not dyadic.
    ['expm([0, 0, 0; 1+i, 0, 0; 2, 1-i, 0])', '[[1, 0, 0], [1 + i, 1, 0], [3, 1 - i, 1]]'],
    // A²[3][1] = 2 · 1 sums only real entries, and still meets a Padé coefficient exactly.
    [
      'expm([0, 0, 0, 0; 0, 0, 0, 0; i, 1, 0, 0; 0, 0, 2, 0])',
      '[[1, 0, 0, 0], [0, 1, 0, 0], [i, 1, 1, 0], [i, 1, 2, 1]]',
    ],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    // Exact elimination finishes; an entry of the result is non-dyadic: (1 - 2i)/5, (3 + i)/10.
    'inv([1+2i, 0, 0; 0, 1, 0; 0, 0, 1])',
    'lup([1, 0, 0; 0, 1, 0; 0, 3-i, 1])',
    'lusolve([3-i, 0; 0, 1], [1; 1])',
  ])('%s fails with fraction_unsupported on the result entry', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it('checks each step of an elimination past 32×32 instead of holding it exactly', () => {
    // The pivot reciprocal 1/(3 - i) = (3 + i)/10 is held at 32×32 and fails at 33×33.
    expect(evaluate('inv(subset(identity(32), index(3, 2), 3-i))[3, 2]').result).toBe('-3 + i');
    expect(failure('inv(subset(identity(33), index(3, 2), 3-i))').reason).toBe(
      'fraction_unsupported',
    );
    // An irrational pivot magnitude still compares: |1+i| = √2 against |1|.
    expect(evaluate('inv(subset(identity(40), index(3, 2), 1+i))[3, 2]').result).toBe('-1 - i');
    // Held, this one runs 16 million exact steps; checked, it fails at its second pivot, -(2 + i)/5.
    const large = failure('inv(identity(200) + i*ones(200, 200))');
    expect(large.reason).toBe('fraction_unsupported');
    expect(large.cpuMs).toBeLessThan(500);
  });

  it('reports a singular complex matrix as singular', () => {
    // Row 2 is i · row 1, which elimination cancels to exact zeros.
    expect(failure('inv([1, i, 0; i, -1, 0; 0, 0, 1])')).toMatchObject({
      reason: 'evaluation_failed',
      message: expect.stringContaining('determinant is zero'),
    });
    expect(failure('lusolve([1, i; i, -1], [1; 2])')).toMatchObject({
      reason: 'evaluation_failed',
      message: expect.stringContaining('singular'),
    });
    expect(evaluate('det([1, i, 0; i, -1, 0; 0, 0, 1])').result).toBe('0');
    expect(failure('inv([1, i; i, -1])').reason).toBe('undefined_result');
  });
});

describe('elimination of plain numbers under Fraction', () => {
  it.each([
    // x² - (x - 2)(x + 2) = 4, whose products pass 2^53.
    ['det([number(94906267),number(94906265);number(94906269),94906267])', '4/1'],
    ['det(number([134217729,134217728;134217730,134217729]))', '1'],
    [
      'det(number([9788,-1094,-6517,-7070;3570,6631,8993,1136;1742,-4018,-1634,5527;2626,3601,-9194,-1336]))',
      '7739608416134504',
    ],
    [
      'det([number(134217729),number(134217728),0;number(134217730),number(134217729),0;0,0,i])',
      'i',
    ],
    // The determinant (2^60 - 1) - 2^60 is -1, not 0.
    [
      'inv(number([1073741825,1073741824;1073741824,1073741823]))',
      '[[-1073741823, 1073741824], [1073741824, -1073741825]]',
    ],
    [
      'lusolve(number([1073741825,1073741824;1073741824,1073741823]), number([1;0]))',
      '[[-1073741823], [1073741824]]',
    ],
    ['pinv(number([554091,342982999;827,511914;0,0]))[2,1]', '-827'],
    ['pinv(number([1,200000001;0,1;0,0]))', '[[1, -200000001, 0], [0, 1, 0]]'],
    ['pinv(number([0,0;1,0]))', '[[0, 1], [0, 0]]'],
    // Thirds cancel exactly on the way to whole results.
    ['lusolve(number([3,1;1,3]), number([4;4]))', '[[1], [1]]'],
    ['lusolve(sparse(number([3,1;1,3])), number([4;4]))', '[[1], [1]]'],
    // The decomposition holds 1/3 and 8/3.
    ['lusolve(lup(number([3,1;1,3])), number([4;4]))', '[[1/1], [1/1]]'],
    ['det(ones(12,12)+identity(12))', '13'],
    ['det(ones(40,40)+identity(40))', '41'],
    ['inv(subset(identity(40), index(1,1), number(3)))[2,2]', '1'],
    // Past 32×32 too: the entry is 33/34, and 3400000000000102 = 34 · 100000000000003.
    ['inv(ones(33,33)+identity(33))[1,1]', '33/34'],
    ['inv(ones(33,33)+identity(33))[1,1]*number(3400000000000102)', '3300000000000099/1'],
    ['lusolve(ones(40,40)+identity(40), ones(40,1))[1,1]', '1/41'],
    ['inv(identity(2))', '[[1, 0], [0, 1]]'],
    // A result that is not whole is a Fraction, exact where a number would round.
    ['inv(ones(2,2)+identity(2))', '[[2/3, -1/3], [-1/3, 2/3]]'],
    ['inv(number([3,1;1,7]))*number(100)', '[[35/1, -5/1], [-5/1, 15/1]]'],
    ['det(inv(ones(3,3)+identity(3)))', '1/4'],
    ['lusolve(number([3,0;-1048576,3]), number([40000000000;0]))[2,1]', '41943040000000000/9'],
    ['inv(number([1,0,0;-120000001,3,0;0,-120000001,1]))[3,1]', '14400000240000001/3'],
    ['pinv(number([1,0,0;-120000001,3,0;0,-120000001,1]))[3,1]', '14400000240000001/3'],
    ['lup(number([3,9007199254740991;2,0])).U[2,2]', '-18014398509481982/3'],
    ['lup(sparse(number([3,9007199254740991;2,0]))).U[2,2]', '-18014398509481982/3'],
    // A rounded entry keeps math.js's own arithmetic.
    ['round(inv(number([pi,1;3,7]))*number(100))', '[[37, -5], [-16, 17]]'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('refuses to combine a result that is not whole with a rounded number', () => {
    expect(failure('round(inv(ones(2,2)+identity(2))*pi)').reason).toBe('fraction_unsupported');
  });

  it('reports a singular matrix of plain numbers as singular', () => {
    for (const expression of ['inv(ones(3,3))', 'inv(number([3,1,2;1,1,1;4,2,3]))']) {
      expect(failure(expression)).toMatchObject({
        reason: 'evaluation_failed',
        message: expect.stringContaining('determinant is zero'),
      });
    }
    // A scalar is divided into 1.
    expect(failure('inv(number(0))').reason).toBe('undefined_result');
  });

  it('returns the exact determinant on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'det(number([134217729,134217728;134217730,134217729]))',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ result: '1', resultType: 'number' });
    expect(textOf(response)).toContain('Result: 1');
  });
});
