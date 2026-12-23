/**
 * @fileoverview Tests for `eigs` and `eigenvalues` under numericType "Fraction": exact
 * eigenvalues with multiplicity, and eigenvectors that satisfy A·v = λ·v exactly.
 * @module services/math/exact-eigs.test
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

describe('eigs under Fraction: results with exact vectors', () => {
  it.each([
    [
      'eigs([2,0;0,3])',
      '{"values": [2, 3], "eigenvectors": [{"value": 2, "vector": [1, 0]}, {"value": 3, "vector": [0, 1]}]}',
    ],
    // Defective: one eigenvector for a double eigenvalue.
    ['eigs([1,1;0,1])', '{"values": [1, 1], "eigenvectors": [{"value": 1, "vector": [1, 0]}]}'],
    ['eigs([5,1;0,5])', '{"values": [5, 5], "eigenvectors": [{"value": 5, "vector": [1, 0]}]}'],
    [
      'eigs([0,1;-1,0])',
      '{"values": [i, -i], "eigenvectors": [{"value": i, "vector": [-1, -i]}, {"value": -i, "vector": [-1, i]}]}',
    ],
    [
      'eigs([1, 1+i; 0, 2])',
      '{"values": [1, 2], "eigenvectors": [{"value": 1, "vector": [-1, 0]}, {"value": 2, "vector": [1 + i, 1]}]}',
    ],
    ['eigs([[7]])', '{"values": [7], "eigenvectors": [{"value": 7, "vector": [1]}]}'],
    [
      'eigs(identity(2))',
      '{"values": [1, 1], "eigenvectors": [{"value": 1, "vector": [1, 0]}, {"value": 1, "vector": [0, 1]}]}',
    ],
    [
      'eigs(sparse([2,0;0,3]))',
      '{"values": [2, 3], "eigenvectors": [{"value": 2, "vector": [1, 0]}, {"value": 3, "vector": [0, 1]}]}',
    ],
    [
      'eigs([2,0;0,3].toArray())',
      '{"values": [2, 3], "eigenvectors": [{"value": 2, "vector": [1, 0]}, {"value": 3, "vector": [0, 1]}]}',
    ],
    [
      'eigs(bignumber([2,0;0,3]))',
      '{"values": [2, 3], "eigenvectors": [{"value": 2, "vector": [1, 0]}, {"value": 3, "vector": [0, 1]}]}',
    ],
    ['eigs([2,0;0,3], {eigenvectors: false})', '{"values": [2, 3]}'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    ['eigs([2,1;1,2]).values', '[1, 3]'],
    ['eigenvalues([2,1;1,2])', '[1, 3]'],
    ['eigs([2, i; -i, 2]).values', '[1, 3]'],
    ['eigenvalues([1,-1;1,1])', '[1 + i, 1 - i]'],
    ['round(eigenvalues([1/2,0;0,1/3])*6)', '[2/1, 3/1]'],
    // Ascending by magnitude; an equal magnitude keeps math.js's order.
    ['eigenvalues([-2,0;0,2])', '[-2, 2]'],
    ['eigenvalues([-2,1;0,2])', '[2, -2]'],
    ['eigenvalues([2,1;0,-2])', '[-2, 2]'],
    ['map([1,2], f(x) = sum(eigenvalues([x,0;0,1])))', '[2, 3]'],
    ['typeOf(eigenvalues([2,0;0,3])[1])', '"number"'],
    ['typeOf(eigenvalues([1, 1+i; 0, 2])[1])', '"Complex"'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    ['eigs([2,0,1;0,3,1])', 'evaluation_failed', 'Matrix must be square (size: [2, 3])'],
    ['eigs([1,2])', 'evaluation_failed', 'Matrix must be square (size: [2])'],
    ['eigs(5)', 'type_mismatch', 'eigs'],
    ['eigs(["a",1;1,1])', 'type_mismatch', 'Cannot convert "a" to a number'],
    ['eigs([2,0;0,3]).vectors', 'evaluation_failed', 'replaced with eigs(M).eigenvectors'],
  ])('%s fails with %s', (expression, reason, message) => {
    expect(failure(expression)).toMatchObject({
      reason,
      message: expect.stringContaining(message),
    });
  });
});

describe('exact eigenvalues under Fraction (#63)', () => {
  it.each([
    // The roots of (1 - λ)² = 2^-100, which 64-bit floats both round to 1.
    [
      'eigenvalues([1, 2^-50; 2^-50, 1])',
      '[1125899906842623/1125899906842624, 1125899906842625/1125899906842624]',
    ],
    ['eigenvalues([5, 1; 0, 5 + 2^-40 * i])[1]', '5'],
    ['(eigenvalues([5, 1; 0, 5 + 2^-40 * i])[2] - 5) * 2^40', 'i'],
    ['eigenvalues([1/2,0;0,1/3])', '[1/3, 1/2]'],
    // λ² - (5/6)λ + 1/6 = (λ - 1/2)(λ - 1/3), as a companion matrix and as a dense one over 42.
    ['eigenvalues([0,1;-1/6,5/6])', '[1/3, 1/2]'],
    ['eigenvalues([11/21,-1/21;2/21,13/42])', '[1/3, 1/2]'],
    ['eigenvalues([4,1;2,3]) * 3', '[6/1, 15/1]'],
    ['eigenvalues([0,1,0;-1,0,0;0,0,2])', '[i, -i, 2]'],
    ['eigenvalues([1/2,1/2;-1/2,1/2]) * 2', '[1 + i, 1 - i]'],
    ['eigenvalues([1/3, i; 0, 1])', '[1/3, 1]'],
    ['eigenvalues([3+4i, 0; 0, 6])', '[3 + 4i, 6]'],
    // Defective: 2 + N with N² = 0, and 2 + N with N³ = 0 and N² ≠ 0.
    ['eigenvalues([3,-1;1,1])', '[2, 2]'],
    ['eigenvalues([1,1,0;0,2,1;1,-1,3])', '[2, 2, 2]'],
    ['eigenvalues(ones(4,4)/4)', '[0, 0, 0, 1]'],
    ['eigenvalues(ones(40,40))[40]', '40'],
    ['max(abs(eigenvalues(ones(40,40))[1:39]))', '0'],
    ['eigenvalues([10^400,0;0,1])[2] == 10^400', 'true'],
    ['eigenvalues([2^53+1,0;0,1])', '[1, 9007199254740993/1]'],
    // (a + 1)·I + a·P for the swap P has the eigenvalues 1 and 2a + 1, here for an a past 2^60.
    ['eigenvalues([10^30+1,10^30;10^30,10^30+1])', '[1, 2000000000000000000000000000001/1]'],
    // 17 and 67108837 are the first small and the first large prime a spectrum is reduced modulo.
    ['eigenvalues([0,1;-2/17^2,3/17])', '[1/17, 2/17]'],
    ['eigenvalues([0,1;-2/67108837^2,3/67108837])', '[1/67108837, 2/67108837]'],
    ['size(eigs([1/67108837,1;0,1/67108837]).eigenvectors)', '[1]'],
    // Entries of other numeric types.
    ['eigenvalues(ones(2,2) + identity(2))', '[1, 3]'],
    ['eigenvalues([number(4),1;2,3])', '[2, 5]'],
    ['eigenvalues(bignumber([4,1;2,3]))', '[2, 5]'],
    ['typeOf(eigenvalues(bignumber([4,1;2,3]))[1])', '"BigNumber"'],
    ['eigenvalues([bignumber("0.5"),0;0,3])', '[0.5, 3]'],
    ['eigenvalues([bignumber(2),1/3;0,1/3])', '[1/3, 2]'],
    // A value with no finite decimal makes the others Fractions or whole numbers, which combine with it.
    ['sum(eigenvalues([bignumber(2),1/3;0,1/3]))', '7/3'],
    ['max(eigenvalues([bignumber("0.5"),1/3;0,1/3]))', '1/2'],
    ['sort(eigenvalues([bignumber("0.5"),0;0,-2/3]))', '[-2/3, 1/2]'],
    ['sum(eigenvalues([bignumber("0.5"),0;0,3]))', '3.5'],
    // The vector [1, 0] of the eigenvalue 1/3, beside it.
    ['sum(eigs([1/3,0;0,bignumber(2)]).eigenvectors[1].vector) + 1/3', '4/3'],
    ['round(eigenvalues([pi,0;0,1]))', '[1, 3]'],
    // The sum of the floats 0.1 and 0.2 lies between two floats.
    ['round(eigenvalues(number([0.1,0.2;0.2,0.1]))*number(10))', '[-1, 3]'],
    ['eigs([4,1;2,3], 1e-6).values', '[2, 5]'],
    ['eigs([4,1;2,3], number(1e-6)).values', '[2, 5]'],
    ['eigs([4,1;2,3], {eigenvectors: false, precision: 1e-3})', '{"values": [2, 5]}'],
    ['eigs([4,1;2,3].toArray()).values', '[2, 5]'],
    ['eigenvalues(sparse([4,1;2,3]))', '[2, 5]'],
    ['map([1,2], f(x) = eigenvalues([4,x;2/x,3])[2])', '[5, 5]'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('reads scope values as exact entries', () => {
    expect(evaluate('eigenvalues([a,0.1;0.1,a])', 'Fraction', { a: 0.3 }).result).toBe(
      '[1/5, 2/5]',
    );
  });

  it.each([
    'eigenvalues([1,2;3,4])',
    'round(eigenvalues([1,2;3,4]))',
    'round(eigenvalues(bignumber([1,2;3,4])))',
    // One block is rational, the other is not.
    'eigenvalues([1,0,0;0,1,2;0,3,4])[1]',
    // λ³ = 2 and λ² + λ + 1 = 0: a real and a complex irrational pair.
    'round(eigenvalues([0,0,2;1,0,0;0,1,0]))',
    'round(eigs([0,-1;1,-1]).values)',
    'eigenvalues([pi,0;0,1])',
    // The floats 0.7 and 0.3 add up to 1 − 2^-54, whose nearest float is 1.
    'eigenvalues(number([0.7,0.3;0.3,0.7]))[2]',
    // As an integer this entry would not fit in memory.
    'eigenvalues([bignumber("1e9000000000000000"),0;0,1])[1]',
  ])('%s fails with fraction_unsupported', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it('fails as undefined on an entry that is not finite', () => {
    expect(failure('eigenvalues([Infinity,0;0,1])').reason).toBe('undefined_result');
    expect(failure('eigenvalues([bignumber(Infinity),0;0,1])').reason).toBe('undefined_result');
  });

  it('returns exact eigenvalues on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'eigenvalues([1/2,0;0,1/3])',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ result: '[1/3, 1/2]' });
    expect(textOf(response)).toContain('Result: [1/3, 1/2]');
  });
});

describe('exact eigenvectors under Fraction (#63)', () => {
  // The unit eigenvectors of [2,1;1,2] are (1, ∓1)/√2.
  it.each([
    'eigs([2,1;1,2])',
    'eigs([2,1;1,2]).eigenvectors',
    'eigs([2,1;1,2]).eigenvectors[1]',
    'eigs([2,1;1,2]).eigenvectors[1].vector',
    'round(eigs([2,1;1,2]).eigenvectors[1].vector)',
    '[eigs([2,1;1,2])][1].eigenvectors[1].vector',
    'clone(eigs([2,1;1,2])).eigenvectors',
    '{a: eigs([2,1;1,2])}',
    'format(eigs([2,1;1,2]))',
    'map(eigs([2,1;1,2]).eigenvectors, f(e) = round(e.vector[1]))',
    // Approximate eigenvectors [1, 0] and [0, 1], where the exact ones are (1, ±1).
    'eigs([1, 2^-50; 2^-50, 1])',
    // (0, 1) is not an eigenvector for 1 + 2^-50; (1, 1) is.
    'eigs([1, 2^-50; 0, 1 + 2^-50])',
  ])('%s fails with fraction_unsupported', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it.each([
    // The vector that holds exactly stays readable beside the two that do not.
    ['eigs([2,1,0;1,2,0;0,0,5]).eigenvectors[3]', '{"value": 5, "vector": [0, 0, 1]}'],
    ['eigs([2,1,0;1,2,0;0,0,5]).eigenvectors[3].vector', '[0, 0, 1]'],
    ['size(eigs([2,1,0;1,2,0;0,0,5]).eigenvectors)', '[3]'],
    ['eigs([2,1;1,2]).eigenvectors[2].value', '3'],
    // Each eigenvalue is listed once per independent eigenvector.
    ['size(eigs([1, 2^-50; 2^-50, 1]).eigenvectors)', '[2]'],
    ['eigs([1, 2^-50; 2^-50, 1]).eigenvectors[2].value * 2^50 - 2^50', '1/1'],
    [
      'eigs([1/2,0;0,1/3])',
      '{"values": [1/3, 1/2], "eigenvectors": [{"value": 1/3, "vector": [0, 1]}, {"value": 1/2, "vector": [1, 0]}]}',
    ],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('keeps the exact eigenvalues where the float iteration finds no eigenvectors', () => {
    // math.js solves a system there that its rounded eigenvalue makes singular.
    const a = '-9/8';
    const b = '206289/7919';
    const eigs = `eigs([${a},0,0,0,0,0; 0,${b},0,0,0,0; 0,0,${a},0,0,0; 0,0,0,${a},-1721583/31676,0; 0,0,0,0,${b},0; 0,0,0,0,1721583/63352,${a}])`;
    expect(evaluate(`${eigs}.values`).result).toBe(`[${[a, a, a, a, b, b].join(', ')}]`);
    expect(evaluate(`size(${eigs}.eigenvectors)`).result).toBe('[6]');
    expect(failure(`${eigs}.eigenvectors[1].vector`).reason).toBe('fraction_unsupported');
  });

  it('refuses a result with an irrational eigenvector on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'eigs([2,1;1,2])',
      numericType: 'Fraction',
    });
    expect(response.isError).toBe(true);
    const hint = calculateTool.errors?.find((e) => e.reason === 'fraction_unsupported')?.recovery;
    expect(response.structuredContent).toMatchObject({
      error: { data: { reason: 'fraction_unsupported', recovery: { hint } } },
    });
    expect(textOf(response)).toContain(hint);
    expect(textOf(response)).toContain('reason fraction_unsupported');
  });
});
