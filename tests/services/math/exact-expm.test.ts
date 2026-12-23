/**
 * @fileoverview Tests for `expm` under numericType "Fraction": the exact exponential of
 * a nilpotent matrix, and the refusal of any other.
 * @module services/math/exact-expm.test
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

/** An n×n matrix with `value` on its first superdiagonal, whose n-th power is the first zero one. */
const shift = (n: number, value: string) =>
  `map(zeros(${n},${n}), f(x, i) = i[2] == i[1] + 1 ? ${value} : x)`;

describe('expm of a nilpotent matrix under Fraction (#69)', () => {
  it.each([
    ['expm([0,0;0,0])', '[[1/1, 0/1], [0/1, 1/1]]'],
    ['expm([0,1;0,0])', '[[1/1, 1/1], [0/1, 1/1]]'],
    // A²[1][3] = 1 · 3, halved, plus A[1][3] = 2.
    ['expm([0,1,2;0,0,3;0,0,0])', '[[1/1, 1/1, 7/2], [0/1, 1/1, 3/1], [0/1, 0/1, 1/1]]'],
    [
      'expm([0,1,0,0;0,0,1,0;0,0,0,1;0,0,0,0])',
      '[[1/1, 1/1, 1/2, 1/6], [0/1, 1/1, 1/1, 1/2], [0/1, 0/1, 1/1, 1/1], [0/1, 0/1, 0/1, 1/1]]',
    ],
    // A⁴ ≠ 0: the first row is 1/k!.
    [`expm(${shift(5, '1')})[1, 1:5]`, '[1/1, 1/1, 1/2, 1/6, 1/24]'],
    // Not triangular, with a zero trace: A² = 0, and A³ = 0 with A² ≠ 0.
    ['expm([1,-1;1,-1])', '[[2/1, -1/1], [1/1, 0/1]]'],
    ['expm([-1,1,0;0,0,1;1,-1,1])', '[[1/2, 1/2, 1/2], [1/2, 1/2, 3/2], [1/1, -1/1, 2/1]]'],
    ['expm([0,1/3;0,0])', '[[1/1, 1/3], [0/1, 1/1]]'],
    ['expm([0,1/2,1/3;0,0,1/5;0,0,0])[1,3]', '23/60'],
    // 67108837 is the first prime a matrix is reduced modulo, to tell whether it is nilpotent.
    [
      'expm([1,-1;1,-1]/67108837)',
      '[[67108838/67108837, -1/67108837], [1/67108837, 67108836/67108837]]',
    ],
    ['expm([[0]])', '[[1/1]]'],
    ['expm([0,1;0,0].toArray())', '[[1/1, 1/1], [0/1, 1/1]]'],
    ['expm([[0,1],[0,0]])', '[[1/1, 1/1], [0/1, 1/1]]'],
    ['map([1,2], f(x) = expm([0,x;0,0])[1,2])', '[1/1, 2/1]'],
    // Complex entries.
    ['expm([0,i;0,0])', '[[1, i], [0, 1]]'],
    [
      'expm([0,0,0,0;2i,0,0,0;0,2i,0,0;0,0,3i,0])',
      '[[1, 0, 0, 0], [2i, 1, 0, 0], [-2, 2i, 1, 0], [-2i, -3, 3i, 1]]',
    ],
    ['expm([0,1+0i;0,0])', '[[1, 1], [0, 1]]'],
    ['expm([1,i;i,-1])', '[[2, i], [i, 0]]'],
    ['expm([0,i/2;0,0])*2', '[[2, i], [0, 2]]'],
    // (1+i)/2 · (1-i) / 2 = 1/2 is real, so it is a Fraction.
    ['expm([0,(1+i)/2,0;0,0,1-i;0,0,0])[1,3]', '1/2'],
    // Plain numbers stay numbers where the entry is an integer.
    ['expm(zeros(2,2))', '[[1, 0], [0, 1]]'],
    [`expm(${shift(3, 'number(1)')})`, '[[1, 1, 1/2], [0, 1, 1], [0, 0, 1]]'],
    ['expm(number([1,-1;1,-1]))', '[[2, -1], [1, 0]]'],
    ['expm([false,true;false,false])', '[[1, 1], [0, 1]]'],
    ['round(expm(number([0,2;0,0])*pi))', '[[1, 6], [0, 1]]'],
    ['2*expm(number([0,1/2;0,0]))', '[[2/1, 1/1], [0/1, 2/1]]'],
    ['expm(bignumber([0,1,0;0,0,1;0,0,0]))', '[[1, 1, 0.5], [0, 1, 1], [0, 0, 1]]'],
    ['sum(expm(bignumber([0,1,0;0,0,1;0,0,0])))', '5.5'],
    // 1/6 has no finite decimal: 4 + 3 + 2·(1/2) + 1/6.
    ['sum(expm(bignumber([0,1,0,0;0,0,1,0;0,0,0,1;0,0,0,0])))', '49/6'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('keeps a sparse matrix sparse', () => {
    const { result, resultType } = evaluate('expm(sparse([0,1/2;0,0]))');
    expect(resultType).toBe('SparseMatrix');
    expect(result.split('\n').map((line) => line.trim())).toEqual([
      'Sparse Matrix [2 x 2] density: 0.75',
      '',
      '(0, 0) ==> 1/1',
      '(0, 1) ==> 1/2',
      '(1, 1) ==> 1/1',
    ]);
  });

  it('multiplies back to the identity with the exponential of -A', () => {
    // A = P·N·P⁻¹ for the 5×5 shift N and unit lower-triangular P: dense and nilpotent.
    const p = '[1,0,0,0,0;2,1,0,0,0;0,3,1,0,0;1,0,1,1,0;0,1,0,2,1]';
    const a = `${p}*[0,1,0,0,0;0,0,1/2,0,0;0,0,0,1/3,0;0,0,0,0,2;0,0,0,0,0]*inv(${p})`;
    expect(evaluate(`deepEqual(expm(${a})*expm(-${a}), identity(5))`).result).toBe('true');
    expect(evaluate(`deepEqual((${a})^4, zeros(5,5))`).result).toBe('false');
  });

  it('answers past 32×32', () => {
    expect(evaluate('expm(zeros(40,40))[40,40]').result).toBe('1');
    expect(evaluate('expm(subset(zeros(40,40), index(1,2), 1/3))[1,2]').result).toBe('1/3');
    expect(evaluate('expm(subset(zeros(40,40), index(2,1), 1+i))[2,1]').result).toBe('1 + i');
    // The first row of the exponential of a 41×41 shift ends in 1/40!.
    expect(evaluate(`expm(${shift(41, '1')})[1,41] * 40!`).result).toBe('1/1');
  });

  it('returns exact entries on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'expm([0,1,2;0,0,3;0,0,0])',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    const result = '[[1/1, 1/1, 7/2], [0/1, 1/1, 3/1], [0/1, 0/1, 1/1]]';
    expect(response.structuredContent).toMatchObject({ result, resultType: 'DenseMatrix' });
    expect(textOf(response)).toContain(`Result: ${result}`);
  });
});

describe('expm of any other matrix under Fraction (#69)', () => {
  it.each([
    'expm([1,0;0,1])',
    'round(expm([1,0;0,1]))',
    'round(expm(identity(2)))',
    // One nonzero diagonal entry beside a nilpotent block.
    'expm([0,1,0;0,0,0;0,0,1/2])',
    // Trace 0 with eigenvalues ±1, and determinant 0 with trace 0 but eigenvalues 0, ±1.
    'expm([0,1;1,0])',
    'expm([0,1,0;1,0,0;0,0,0])',
    'expm([[i]])',
    'expm([1,i;i,1])',
    'expm([0,1,0,0;0,0,1,0;0,0,0,1;1/1000,0,0,0])',
    'expm(sparse([1,0;0,0]))',
    'expm([1,-1;1,-1+2^-60])',
    // A⁴ needs i/24, which no pair of 64-bit floats holds.
    'expm([0,i,0,0,0;0,0,1,0,0;0,0,0,1,0;0,0,0,0,1;0,0,0,0,0])',
  ])('%s fails with fraction_unsupported', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it.each([
    ['expm([0,1,2;3,4,5])', 'Matrix must be square (size: [2, 3])'],
    ['expm([0,i,2;3,4,5])', 'Matrix must be square (size: [2, 3])'],
    ['expm([1,2])', 'Matrix must be square (size: [2])'],
    ['expm(zeros(2,2,2))', 'Matrix must be square (size: [2, 2, 2])'],
  ])('%s fails as not square', (expression, message) => {
    expect(failure(expression)).toMatchObject({
      reason: 'evaluation_failed',
      message: expect.stringContaining(message),
    });
  });

  it('refuses a large matrix that is not nilpotent before exact work', () => {
    const { reason, cpuMs } = failure('expm(ones(100, 100) / 7)');
    expect(reason).toBe('fraction_unsupported');
    expect(cpuMs).toBeLessThan(500);
  });

  it('refuses with the declared recovery hint on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'expm([1,0;0,1])',
      numericType: 'Fraction',
    });
    expect(response.isError).toBe(true);
    const hint = calculateTool.errors?.find((e) => e.reason === 'fraction_unsupported')?.recovery;
    expect(response.structuredContent).toMatchObject({
      error: { data: { reason: 'fraction_unsupported', recovery: { hint } } },
    });
    expect(textOf(response)).toContain(hint);
  });
});
