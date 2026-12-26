/**
 * @fileoverview Tests for `norm` under numericType "Fraction", through the real
 * math.js instances.
 * @module services/math/exact-norm.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { all, create, type FactoryFunctionMap } from 'mathjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { calculateTool } from '@/mcp-server/tools/definitions/calculate.tool.js';
import { exactScalars } from '@/services/math/exact-scalar.js';
import { initMathService, MathService } from '@/services/math/math-service.js';
import { evaluate, failure, textOf } from '../../helpers/evaluate.js';

beforeAll(() => {
  initMathService(getServerConfig());
});

describe('norm under Fraction', () => {
  it.each([
    'floor(norm(1+i))',
    'floor(norm([1,1]))',
    'floor(norm([1,2,3],"fro"))',
    'floor(norm([1,1],number(2)))',
    'floor(norm([1,1],number(3)))',
    'floor(norm([1+i]))',
    'floor(norm([i,i]))',
    'norm([100000000i,i])',
    'floor(norm([i,i],"fro"))',
    'floor(norm([1+i],"inf"))',
    'floor(norm([i,0;0,i],"fro"))',
    'floor(norm([1+i,0;0,1+i]))',
    'norm([100000000+i,0;0,1])',
    'norm([100000000+i,0;0,1],number(2))',
    'norm([100000000+i,0,0;0,1,0;0,0,1])',
    // √(π² + 1), where π has no Fraction value: its squares are summed in floats.
    'floor(norm([pi,i]))',
  ])('refuses the irrational norm in %s', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it.each([
    ['norm([3i,4i])', '5'],
    ['norm([3,4])', '5/1'],
    ['norm([3,4],"fro")', '5/1'],
    ['norm([1,1;1,1],"fro")', '2/1'],
    ['norm([1+i,1+i])', '2'],
    ['norm([3i,4])', '5/1'],
    ['norm([3i,4i],"inf")', '4'],
    ['norm([3i,4i],"-inf")', '3'],
    ['norm([3i/2,2i],"-inf")*2', '3/1'],
    ['norm([3i/2,2i;0,0])*2', '5/1'],
    ['norm([3i,4i;0,0],"fro")', '5'],
    ['norm([i,0;0,i])', '1'],
    ['norm([3i,4i;4i,3i])', '7'],
    ['norm([3i,4i;4i,-3i])', '5'],
    ['norm([1+i,1+i;0,0])', '2'],
    ['norm([3i,4i],number(2))', '5'],
    ['norm([3,4;4,3])', '7'],
    ['norm([i,0,0;0,2i,0;0,0,3i])', '3'],
    ['norm([0,i,0;0,0,i;i,0,0])', '1'],
    // P·D·Q for reflections P and Q: the two largest singular values are 13/2 and one just below it.
    [
      'norm((identity(3)-2*ones(3,3)/3)*diag([13/2,13/2*(1-10^-20/2),26/5])*(identity(3)-2*[1,-2,-2;-2,4,4;-2,4,4]/9))',
      '13/2',
    ],
    [
      'norm((identity(3)-2*ones(3,3)/3)*diag([5,2,5*(1-10^-40)])*(identity(3)-2*[1,-2,-2;-2,4,4;-2,4,4]/9))',
      '5',
    ],
  ])('returns the rational norm %s', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it.each([
    ['norm(number(-3))', '3', 'number'],
    ['norm(bignumber(-3))', '3', 'BigNumber'],
    ['norm(true)', '1', 'number'],
    ['norm("-3")', '3', 'number'],
    ['norm(bigint(-3))', '3', 'number'],
    ['norm(3+4i)', '5', 'number'],
    ['norm([])', '0', 'number'],
    ['norm([0,0])', '0/1', 'Fraction'],
    ['norm([0,0],"inf")', '0', 'number'],
    ['norm([0,3],"-inf")', '0/1', 'Fraction'],
    ['norm([3i,4],"-inf")', '3', 'number'],
    ['norm([3i,4],"inf")', '4/1', 'Fraction'],
    ['norm([2 cm,3 cm],"-inf")', '2/1 cm', 'Unit'],
    ['norm([number(3),4])', '5/1', 'Fraction'],
    ['norm([number(0.1),1],number(1))', '11/10', 'Fraction'],
    ['norm(["3","4"])', '5', 'number'],
    ['norm([true,false])', '1', 'number'],
    ['norm([bigint(3),bigint(4)])', '5', 'number'],
    ['norm([3,4],bigint(2))', '5/1', 'Fraction'],
    ['norm([3,4],true)', '7/1', 'Fraction'],
    ['norm(bignumber([3,4]))', '5', 'BigNumber'],
    ['norm([bignumber(3),4i])', '5', 'number'],
    ['norm([bignumber(3),4i],number(1))', '7', 'BigNumber'],
    ['norm(ones(4))', '2', 'number'],
    ['norm(ones(2,2))', '2', 'number'],
    ['norm(ones(2,2),"inf")', '2', 'number'],
    ['norm([1,-2;3,4],"inf")', '7/1', 'Fraction'],
    // A row or column sum keeps the type it had when it first reached the maximum.
    ['norm([3i,4i;0,0],number(1))', '4', 'number'],
    ['norm([0,0;3i,4i],number(1))', '4/1', 'Fraction'],
    ['norm([3i,4;0,0],"fro")', '5', 'number'],
    ['norm(sparse([3,4;4,3]))', '7', 'number'],
    ['norm(sparse([3;4]),"fro")', '5/1', 'Fraction'],
    ['norm(bignumber([3,4;4,3]))', '7', 'BigNumber'],
    ['log2(norm([2,0;0,2]))', '1', 'number'],
    // A value that is not whole is a Fraction: as a number it would read as rounded.
    ['norm([1/2,0;0,1/3])', '1/2', 'Fraction'],
    ['norm([0.5,0;0,0.5])', '1/2', 'Fraction'],
    ['norm([i/2,0;0,i/2])', '1/2', 'Fraction'],
    ['norm([3i/4,0],"-inf")', '0/1', 'Fraction'],
    ['norm([3i/4],"inf")', '3/4', 'Fraction'],
    // A float with no Fraction value keeps math.js's float arithmetic.
    ['floor(norm([pi,pi]))', '4', 'number'],
    ['floor(norm([pi,i],number(1)))', '4', 'number'],
    ['floor(norm(number([3,4]),pi))', '4', 'number'],
    // So does a norm that a Complex computed from one goes into, and no other.
    ['round(norm([i*pi,1],"inf"))', '3', 'number'],
    ['round(norm([i*pi,0;0,1]))', '3', 'number'],
    ['norm([number(1.5)*i,number(2)*i])*number(2)', '5', 'number'],
    ['norm([i*pi,7/2],"inf")', '7/2', 'Fraction'],
    // The sum of the floats 0.1 and 0.2 lies between two floats.
    ['round(norm([i*number(0.1),i*number(0.2)],1)*number(10))', '3', 'number'],
    // Beside a Fraction, a simple fraction stays one: the float 3.5 is 7/2 itself.
    ['norm([number(3.5)*i,0])', '7/2', 'Fraction'],
    ['norm([number(4.5)*i,6],"fro")', '15/2', 'Fraction'],
    ['norm([number(3.5)*i,1;0,0],"inf")', '9/2', 'Fraction'],
    // Promoting safe-integer multiplication past 2^53 keeps 94906267^2 exact.
    ['norm([number(94906267)*number(94906267)])', '9007199515875289/1', 'Fraction'],
  ])('%s → %s (%s)', (expression, result, resultType) => {
    expect(evaluate(expression)).toEqual({ result, resultType });
  });

  it.each([
    ['norm(2 cm)', 'type_mismatch'],
    ['norm([2 cm,3 cm])', 'type_mismatch'],
    ['norm([null,1])', 'type_mismatch'],
    ['norm(["abc"])', 'type_mismatch'],
    ['norm([3,4],[1,2])', 'type_mismatch'],
    ['norm([3,4],"foo")', 'evaluation_failed'],
    ['norm([3,4],"2")', 'evaluation_failed'],
    ['norm([3,4],NaN)', 'evaluation_failed'],
    ['norm([3,4],bignumber(2))', 'evaluation_failed'],
    ['norm(-3,2)', 'evaluation_failed'],
    ['norm([1,2;3,4],"-inf")', 'evaluation_failed'],
    ['norm([1,2,3;4,5,6])', 'evaluation_failed'],
    ['norm([3;4])', 'evaluation_failed'],
    ['norm(zeros(0,0))', 'evaluation_failed'],
    ['norm(zeros(2,0),"inf")', 'evaluation_failed'],
    ['norm([bignumber(3),4])', 'fraction_unsupported'],
    ['norm([3,4],pi)', 'fraction_unsupported'],
    ['norm([i*pi])', 'fraction_unsupported'],
    ['norm([i*pi,1],1)', 'fraction_unsupported'],
    // The float nearest to 1/3 is 6004799503160661/2^54.
    ['norm([number(1/3)*i,0])', 'fraction_unsupported'],
    // The floats 0.7 and 0.3 add up to 1 − 2^-54, whose nearest float is 1.
    ['norm([i*number(0.7),i*number(0.3)],1)', 'fraction_unsupported'],
    // √1803 is the float nearest to 224263800/5281549, and number(94906267^2) is an already-rounded unsafe float.
    ['norm([sqrt(number(1803))])', 'fraction_unsupported'],
    ['norm([number(94906267^2)])', 'fraction_unsupported'],
    ['norm([3,4],number(10000000))', 'result_too_large'],
  ])('%s fails with %s', (expression, reason) => {
    expect(failure(expression).reason).toBe(reason);
  });
});

describe('norm of a vector with an order written as a number, under Fraction', () => {
  it.each([
    ['norm(-3)', '3/1'],
    ['norm(3/2)', '3/2'],
    ['norm([3,4], 1)', '7/1'],
    ['norm([3,4], 2)', '5/1'],
    ['norm([3,4,5], 3)', '6/1'],
    ['norm([3,4,5], number(3))', '6/1'],
    ['norm([1/2,1/2], 1)', '1/1'],
    ['norm([1/6,-2/9], 2)', '5/18'],
    ['norm([-3,0,4], 2)', '5/1'],
    ['norm([5], 7)', '5/1'],
    ['norm([], 1)', '0'],
    ['norm([0,0], 2)', '0/1'],
    // (√a + √b)² is rational whenever √(a/b) is.
    ['norm([4,9], 1/2)', '25/1'],
    ['norm([2], 1/2)', '2/1'],
    ['norm([2,8], 1/2)', '18/1'],
    ['norm([2,0,8], number(0.5))', '18/1'],
    ['norm([1/4,1/9], 1/2)', '25/36'],
    ['norm([2/3,8/3], 1/2)', '6/1'],
    ['norm([27,64], 2/3)', '125/1'],
    ['norm([9,16,25], 3/2)', '36/1'],
    ['norm([3,4], -1)', '12/7'],
    ['norm([3,4], -2)', '12/5'],
    ['norm([1/3,1/4,1/5], -3)', '1/6'],
    ['norm([4,9], -1/2)', '36/25'],
    ['norm([0,3], -1)', '0/1'],
    ['norm([0,3], number(-1))', '0/1'],
    ['norm([0,0], -2)', '0/1'],
    ['norm([true,false], -1)', '0'],
    ['norm([3,4], Infinity)', '4/1'],
    ['norm([1/3,-1/2], -Infinity)', '1/3'],
    // A power of 1 is 1 at any exponent, and a common factor comes out of the sum.
    ['norm([1,0], 10^30)', '1/1'],
    ['norm([0,-7/3], 10^30)', '7/3'],
    ['norm([10^40,0;0,1], 1)', `1${'0'.repeat(40)}/1`],
  ])('%s → %s', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it.each([
    ['norm([3i,4], 2)', '5/1'],
    ['norm([3+4i,1], 1)', '6/1'],
    ['norm([3+4i,5i], 1)', '10'],
    ['norm([3i,4i,5i], 3)', '6'],
    ['norm([1+i,1+i], 2)', '2'],
    ['norm([1+i,1+i,1+i,1-i], 4)', '2'],
    ['norm([4i,9], 1/2)', '25/1'],
    ['norm([2i,8i], 1/2)', '18'],
    ['norm([3i,4i], -1)', '12/7'],
    ['norm([0i,3], -1)', '0/1'],
    ['norm([i/2,i/2], 1)', '1'],
    ['norm([number(3),4i], 2)', '5'],
    ['norm([bignumber(3),4i], 2)', '5'],
    ['norm([12709+13500i,0i], 1)', '18541'],
    // An irrational magnitude below a rational one leaves the maximum rational.
    ['norm([1+i,2], Infinity)', '2/1'],
    ['norm([1+i,1], "-inf")', '1/1'],
    ['norm([0i,i], "-inf")', '0'],
  ])('%s → %s, with complex entries', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it.each([
    'norm([1,1], 2)',
    'norm([1,1], 3)',
    'floor(norm([3,4], 3))',
    'norm([3,4], 1/2)',
    'norm([2,3], 1/2)',
    'norm([3,4], 3/2)',
    'norm([3,4], -3)',
    'norm([1,1], 10^30)',
    'norm([1+i,1], 1)',
    'norm([1+i,1+i], 1)',
    'norm([1+i,1], 3)',
    'norm([1+i,1-i], 4)',
    'norm([1+i,1], "inf")',
    'norm([1+i,1+i], Infinity)',
    'norm([1+i,2], "-inf")',
    'floor(norm(ones(2)))',
  ])('refuses the irrational norm %s', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it('compares magnitudes and adds them without rounding', () => {
    expect(evaluate('norm([10^13*i,(10^13+1)*i], "inf")').result).toBe('10000000000001');
    expect(evaluate('norm([1/10^400,0;0,0])*10^400').result).toBe('1/1');
    expect(evaluate('norm([10^13*i;(10^13+1)*i], "inf")').result).toBe('10000000000001');
    // 2^52 + 5/4 has no float; its nearest reads as the integer 2^52 + 1.
    expect(evaluate('norm([2^52*i,i/4,i], 1)').result).toBe('18014398509481989/4');
  });

  it.each([
    ['norm([3,4], 0)', 'undefined_result'],
    ['norm([3,4], number(0))', 'undefined_result'],
    ['norm([1+i,1], 0)', 'undefined_result'],
    ['norm([], -1)', 'undefined_result'],
    ['norm([3,4], 10000000)', 'result_too_large'],
    ['norm([3,4], 10^400)', 'result_too_large'],
    ['norm([3,4], -10000000)', 'result_too_large'],
    ['norm([1,1], 1/10^7)', 'result_too_large'],
    ['norm([2 cm,3 cm], 2)', 'type_mismatch'],
    ['norm(["abc"], 1)', 'type_mismatch'],
    ['norm(-3, 2)', 'evaluation_failed'],
  ])('%s fails with %s', (expression, reason) => {
    expect(failure(expression).reason).toBe(reason);
  });

  it('reaches a numeric order through a callback, a function, an operator result, and scope', () => {
    expect(evaluate('map([3,-4], norm)').result).toBe('[3/1, 4/1]');
    expect(evaluate('map([1,2], f(p) = norm([4,3], p))').result).toBe('[7/1, 5/1]');
    expect(evaluate('norm([1,2] + [2,2], 4/2)').result).toBe('5/1');
    expect(evaluate('norm([3,4], p)', 'Fraction', { p: 2 }).result).toBe('5/1');
    expect(evaluate('norm([4,9], p)', 'Fraction', { p: 0.5 }).result).toBe('25/1');
    expect(evaluate('norm(x)', 'Fraction', { x: -0.1 }).result).toBe('1/10');
  });

  it('sums a long vector over one common denominator', () => {
    // Σ 1/k(k+1) telescopes to 1 − 1/3001.
    expect(evaluate('norm(1 ./ dotMultiply(range(1,3000), range(2,3001)), 1)').result).toBe(
      '3000/3001',
    );
  });
});

describe('norm of a matrix with an order written as a number, under Fraction', () => {
  it.each([
    ['norm([1,2;3,4], 1)', '6/1'],
    ['norm([1,2;3,4], number(1))', '6/1'],
    ['norm([1,2;3,4], Infinity)', '7/1'],
    ['norm([1/2,1/3;-1/3,1/4], 1)', '5/6'],
    ['norm([[3,4]], 1)', '4/1'],
    ['norm(sparse([1,2;3,4]), 1)', '6/1'],
    ['norm(sparse([0,3;0,4]), 1)', '7/1'],
    ['norm(zeros(2,2), 1)', '0'],
    ['norm([3+4i,1;0,2], 1)', '5'],
    ['norm([3+4i,1;0,2], Infinity)', '6/1'],
    ['norm([3,4;4,3], 2)', '7'],
    ['norm(sparse([3,4;4,3]), 2)', '7'],
    ['norm([3i,4i;4i,3i], 2)', '7'],
    // √2 is below the other column's sum, so the largest is rational.
    ['norm([1+i,1;0,1], 1)', '2/1'],
    ['norm([1+i,0;0,2], "inf")', '2/1'],
  ])('%s → %s', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it.each([
    ['norm([1+i,1;0,1], "inf")', 'fraction_unsupported'],
    ['norm([1+i,0;0,1], 1)', 'fraction_unsupported'],
    ['norm([1,1;0,1], 2)', 'fraction_unsupported'],
    ['norm([1,2;3,4], 3)', 'evaluation_failed'],
    ['norm([1,2;3,4], 1/2)', 'evaluation_failed'],
    ['norm([1,2;3,4], 0)', 'evaluation_failed'],
    ['norm([1,2;3,4], -1)', 'evaluation_failed'],
    ['norm([1,2;3,4], 10^400)', 'evaluation_failed'],
    ['norm([1,2;3,4], 1 + 1/10^30)', 'evaluation_failed'],
    ['norm([1,2,3;4,5,6], 2)', 'evaluation_failed'],
    ['norm(zeros(0,0), 1)', 'evaluation_failed'],
    ['norm(zeros(2,0), 3)', 'evaluation_failed'],
  ])('%s fails with %s', (expression, reason) => {
    expect(failure(expression).reason).toBe(reason);
  });
});

describe('spectral norm under Fraction', () => {
  it.each([
    'ceil(norm([100000000,0;1,0]))',
    'ceil(norm([100000000,0,0;1,0,0;0,0,0]))',
    'norm([100000000,0;1,0])',
    'ceil(norm([1,1;0,1]))',
    'ceil(norm(sparse([1,1;0,1])))',
    'ceil(norm([1,1;0,1]/7)*7)',
    'ceil(norm([1,2;3,4]))',
    'ceil(norm([1,2,3;4,5,6;7,8,9]))',
    'ceil(norm([1,1,0;0,1,1;0,0,1]))',
    'ceil(norm([5,0,0;0,1,1;0,0,20]))',
    // The entries are plain numbers, as resize and ones build them.
    'ceil(norm(resize(ones(1,2),[2,2])))',
    'norm([3i,4i,0;4i,4i,0;0,0,i])',
    'ceil(norm([1,i;1,1]))',
    // 10^20 + 5·10^-21: nearer to an integer than any float can show.
    'norm([10^20,0;1,0])',
    // √(25k² + 2) for k = 17·10^14: a float reads it as 5k, the length of the first column.
    'norm([51*10^14,68*10^14,-1;68*10^14,-51*10^14,1;0,0,0])',
  ])('refuses %s before anything can round it', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it.each([
    ['norm([3,4,0;4,3,0;0,0,1])', '7'],
    ['norm([2,1;1,2])', '3'],
    ['norm([1/3,0;0,1])', '1'],
    ['norm([0.5,0;0,0.5])*2', '1/1'],
    ['norm([1/3,0;0,1/7])', '1/3'],
    ['norm([1/3,0;0,1/7])*3', '1/1'],
    ['norm([[-5]])', '5'],
    ['norm([[1/3]])', '1/3'],
    ['norm(zeros(3,3))', '0'],
    ['norm([0,0;0,0])', '0'],
    ['norm([0i,0i;0i,0i])', '0'],
    ['norm(identity(4))', '1'],
    ['norm([true,false;false,true])', '1'],
    ['norm(["3",4;4,3])', '7'],
    // The largest value repeats: every column is orthogonal, with length 3.
    ['norm([1,2,2;2,1,-2;2,-2,1])', '3'],
    // Q₁·diag(d)·Q₂ᵀ for integer Q₁, Q₂ with orthogonal columns of length 3: norm 9·max|d|.
    ['norm([6,12,9;6,18,-6;18,3,-12])', '27'],
    ['norm([16,-8,-11;11,8,-16;8,23,8])', '27'],
    ['norm([0,6,3;3,6,0;6,0,-6])', '9'],
    ['norm([-18,36,-9;36,18,18;18,9,-36]/7)', '45/7'],
    // Q·diag(3,2,1,−2)·Qᵀ for a quaternion matrix Q with columns of length 5.
    ['norm([-17,26,-28,24;26,22,24,8;-28,24,37,14;24,8,14,58])', '75'],
    // Blocks: the larger one decides, whatever its place.
    ['norm([2,0,1,0;0,3,0,4;1,0,2,0;0,4,0,3])', '7'],
    ['norm([20,0,0;0,1,1;0,0,1])', '20'],
    ['norm(ones(12,12))', '12'],
    ['norm(ones(12,12)/5)', '12/5'],
    // Rank one, |u|·|v| with u = v = (1, 1/2, …, 1/6): Σ 1/k².
    ['norm(matrixFromFunction([6,6], f(i) = 1/((i[1]+1)*(i[2]+1))))', '5369/3600'],
  ])('%s → %s', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it.each([
    ['norm([3i,4i,0;4i,3i,0;0,0,i])', '7'],
    ['norm([3i,4i;4i,3i]*(3+4i))', '35'],
    ['norm([1,i;-i,1])', '2'],
    ['norm([1,i,0;-i,1,0;0,0,1+i])', '2'],
    // Hermitian, with trace 5 and determinant 4: eigenvalues 1 and 4.
    ['norm([2,1-i;1+i,3])', '4'],
    ['norm([number(3),4i;4i,bignumber(3)])', '5'],
    // The rows are orthogonal with length √(1+4+4) = 3.
    ['norm([i,2,2i;2i,1,-2i;2i,-2,i])', '3'],
  ])('%s → %s, with complex entries', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it('confirms a norm whose neighbours no float tells apart', () => {
    // a·I + J has norm a + 3 for a 3×3 all-ones J.
    expect(evaluate('norm(10^20*identity(3) + ones(3,3))').result).toBe('100000000000000000003/1');
    expect(evaluate('norm(10^50*ones(3,3) + identity(3))').result).toBe(`3${'0'.repeat(49)}1/1`);
    expect(evaluate('norm([10^20+1,10^20;10^20,10^20+1])').result).toBe('200000000000000000001/1');
    expect(evaluate('norm([1,10^-9;10^-9,1])').result).toBe('1000000001/1000000000');
    // Entries far below a float eigenvalue tolerance: 10^-7·[3,4;4,3].
    expect(evaluate('norm([3,4;4,3]/10^7)*10^7').result).toBe('7/1');
    expect(evaluate('norm([3,4;4,3]/10^400)*10^400').result).toBe('7/1');
  });

  it('returns a whole value past the safe integers as a Fraction', () => {
    expect(evaluate('norm([2^60,0;0,1])')).toEqual({
      result: '1152921504606846976/1',
      resultType: 'Fraction',
    });
    expect(evaluate('norm([2^53-1,0;0,1])')).toEqual({
      result: '9007199254740991',
      resultType: 'number',
    });
  });

  it.each([
    // J − cI − 2P for the all-ones J and the swap P of neighbours has eigenvalue
    // 60 − c − 2 on the all-ones vector, and −c ∓ 2 on the vectors orthogonal to it.
    [20, '38'],
    [50, '52'],
  ])('decides a 60×60 matrix with mixed signs, c = %i', (c, norm) => {
    const swap =
      'matrixFromFunction([60,60], f(i) = abs(i[1]-i[2]) == 1 and mod(max(i),2) == 1 ? 1 : 0)';
    expect(evaluate(`norm(ones(60,60) - ${c}*identity(60) - 2*${swap})`).result).toBe(norm);
  });

  it('refuses a 100×100 irrational norm within two seconds of CPU', () => {
    const { reason, cpuMs } = failure(
      'norm(matrixFromFunction([100,100], f(i) = mod(i[1]*i[2],7)))',
    );
    expect(reason).toBe('fraction_unsupported');
    expect(cpuMs).toBeLessThan(2000);
  });

  it('answers a 304×304 matrix of equal row sums within five seconds of CPU', () => {
    const service = new MathService({ ...getServerConfig(), evaluationTimeoutMs: 30_000 });
    const started = process.threadCpuUsage();
    expect(evaluate('norm(ones(304,304))', 'Fraction', undefined, service).result).toBe('304');
    const usage = process.threadCpuUsage(started);
    expect((usage.user + usage.system) / 1000).toBeLessThan(5000);
  }, 60_000);
});

describe('plain-number norm fallback under Fraction', () => {
  it.each([
    ['norm([number(1)-number(2^-53),number(2^-53)],number(1))', '1'],
    ['norm([number(1),number(2^-54)],"inf")', '1'],
    ['norm([pi,4],"inf")', '4/1'],
    ['norm([pi,0],"-inf")', '0/1'],
    ['norm([pi,number(4),4],"inf")', '4'],
    ['norm([pi,4,number(4)],"inf")', '4/1'],
    ['norm([number(2^54),number(2)],"-inf")', '2'],
    ['norm([number(1),number(0)],pi)', '1'],
    ['norm([number(1),number(0);number(0),number(2^-54)])', '1'],
    ['norm([number(1),number(0);number(0),number(2^-54)],"inf")', '1'],
    ['floor(norm([pi,pi]))', '4'],
    ['norm([number(0),pi],"-inf")', '0'],
    // Subtract before scaling. math.js floor/ceil themselves tolerate a one-ulp difference.
    ['(norm([number(1),number(1)+number(2^-52)],"inf")-number(1))*number(2^52)', '1'],
    ['(norm([number(1)+number(2^-52),number(1)],"inf")-number(1))*number(2^52)', '1'],
    ['(norm([number(1),number(1)-number(2^-53)],"-inf")-number(1))*number(2^52)*number(2)', '-1'],
    ['(norm([number(1)-number(2^-53),number(1)],"-inf")-number(1))*number(2^52)*number(2)', '-1'],
  ])('keeps the exact sum or first extremum of %s', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it.each([
    'norm([number(1)-number(2^-53),number(2^-26)])',
    'norm([number(0.7)+number(2^-52),number(0.3)-number(2^-52)],number(1))',
    'norm([number(1),number(2^-54)],number(1))',
    'norm([number(1);number(2^-54)],number(1))',
    'norm([number(1),number(2^-54);number(0),number(0)],"inf")',
    'norm([number(1),number(2^-54);number(0),number(0)],"fro")',
    'norm([number(1),number(2^-54);number(0),number(0)])',
    // 2^-54 alone is discarded as zero by sparse(), so raise both terms by 2^20.
    'norm(sparse([number(2^20),number(2^-34);number(0),number(0)]),"inf")',
    'norm([number(1),number(2^-54)],number(3))',
    'norm([number(1),number(2^-54)],pi)',
    'norm([number(1),number(2^-54)],number(1)+number(2^-52))',
  ])('refuses a rounded integer from %s before ceil', async (norm) => {
    const response = await runToolContract(calculateTool, {
      expression: `ceil(${norm})`,
      numericType: 'Fraction',
    });
    expect(response.structuredContent).toMatchObject({
      error: { data: { reason: 'fraction_unsupported', recovery: { hint: expect.any(String) } } },
    });
    expect(textOf(response)).toContain('reason fraction_unsupported');
  });
});

describe('norm through the calculate tool, under Fraction', () => {
  it('returns a numeric-order norm on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'norm([1/2,1/2;1/3,1/4], 1)',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ result: '5/6', resultType: 'Fraction' });
    expect(textOf(response)).toContain('Result: 5/6');
  });

  it('refuses an irrational spectral norm on both surfaces, with recovery text', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'ceil(norm([100000000,0;1,0]))',
      numericType: 'Fraction',
    });
    expect(response.isError).toBe(true);
    const { error } = response.structuredContent as {
      error: { data: { reason: string; recovery: { hint: string } } };
    };
    expect(error.data.reason).toBe('fraction_unsupported');
    expect(error.data.recovery.hint).not.toBe('');
    expect(textOf(response)).toContain('fraction_unsupported');
  });
});

describe('ofFloat and number-matrix decompositions under Fraction', () => {
  const math = create(all as FactoryFunctionMap, { number: 'Fraction' });
  const { ofFloat } = exactScalars(math);

  it('reads exact safe integers and simple fractions while rejecting irrationals and unsafe integers', () => {
    expect(ofFloat(0)?.toFraction()).toBe('0');
    expect(ofFloat(-0)?.toFraction()).toBe('0');
    expect(ofFloat(Number.MAX_SAFE_INTEGER)?.toFraction()).toBe('9007199254740991');
    expect(ofFloat(-Number.MAX_SAFE_INTEGER)?.toFraction()).toBe('-9007199254740991');
    expect(ofFloat(0.5)?.toFraction()).toBe('1/2');
    expect(ofFloat(-1 / 3)?.toFraction()).toBe('-1/3');
    expect(ofFloat(1e-4)?.toFraction()).toBe('1/10000');
    expect(ofFloat(Math.sqrt(1803))).toBeUndefined();
    expect(ofFloat(Math.PI)).toBeUndefined();
    expect(ofFloat(Math.E)).toBeUndefined();
    expect(ofFloat(2 ** 53)).toBeUndefined();
    expect(ofFloat(-(2 ** 53))).toBeUndefined();
    expect(ofFloat(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(ofFloat(Number.NaN)).toBeUndefined();
  });

  it('keeps diagonal sylvester on number() matrices exact', () => {
    expect(
      evaluate('sylvester(number([1,0;0,2]), number([3,0;0,4]), number([1,2;3,4]))').result,
    ).toBe('[[1/4, 2/5], [3/5, 2/3]]');
  });

  it('resolves simple fractions up to n*d <= 2^26 and rejects tiny floats quickly', () => {
    expect(ofFloat(2 ** -26)?.toFraction()).toBe('1/67108864');
    expect(ofFloat(-(2 ** -26))?.toFraction()).toBe('-1/67108864');
    expect(ofFloat(1000000.5)?.toFraction()).toBe('2000001/2');
    expect(ofFloat(-1000000.5)?.toFraction()).toBe('-2000001/2');
    expect(ofFloat(1e-7)?.toFraction()).toBe('1/10000000');

    const started = process.threadCpuUsage();
    for (const tiny of [1e-8, -1e-8, 1e-16, 1e-300, Number.MIN_VALUE]) {
      expect(ofFloat(tiny)).toBeUndefined();
    }
    const usage = process.threadCpuUsage(started);
    expect((usage.user + usage.system) / 1000).toBeLessThan(20);
  });

  it.each([
    ['round(lyap(number([1,2;3,4]), number([1,0;0,1])))', '[[1, -1], [-1, 0]]'],
    ['round(schur(number([1,2;3,4])).T)', '[[5, -1], [0, 0]]'],
    [
      'round(sylvester(number([1,2;3,4]), number([1,2;3,4]), number([1,0;0,1])))',
      '[[-1, 1], [1, 0]]',
    ],
  ])('%s completes well under 500 ms with expected result', (expression, expected) => {
    const started = process.threadCpuUsage();
    expect(evaluate(expression).result).toBe(expected);
    const usage = process.threadCpuUsage(started);
    expect((usage.user + usage.system) / 1000).toBeLessThan(500);
  });

  it('returns lyap on number() matrices on both tool surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'round(lyap(number([1,2;3,4]), number([1,0;0,1])))',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({
      result: '[[1, -1], [-1, 0]]',
      resultType: 'DenseMatrix',
    });
    expect(textOf(response)).toContain('Result: [[1, -1], [-1, 0]]');
  });
});
