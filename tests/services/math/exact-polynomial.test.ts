/**
 * @fileoverview Tests for `polynomialRoot` under numericType "Fraction", through the
 * real math.js instances.
 * @module services/math/exact-polynomial.test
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

describe('polynomialRoot under Fraction with whole roots', () => {
  it.each([
    ['polynomialRoot(-6, 3)', '[2]'],
    ['polynomialRoot(0, 1)', '[0]'],
    ['polynomialRoot(8, -6, 1)', '[4, 2]'],
    ['polynomialRoot(1, -2, 1)', '[1]'],
    ['polynomialRoot(0, 0, 1)', '[0]'],
    ['polynomialRoot(-4, 0, 1)', '[2, -2]'],
    ['polynomialRoot(1, 0, 1)', '[i, -i]'],
    ['polynomialRoot(5, -2, 1)', '[1 + 2i, 1 - 2i]'],
    ['polynomialRoot(-6, 11, -6, 1)', '[1, 3, 2]'],
    ['polynomialRoot(6, 11, 6, 1)', '[-3, -1, -2]'],
    ['polynomialRoot(0, 8, 8, 2)', '[0, -2]'],
    ['polynomialRoot(2, -3, 0, 1)', '[-2, 1]'],
    ['polynomialRoot(-1, 3, -3, 1)', '[1]'],
    ['polynomialRoot(-6, 3, 0, 0)', '[2]'],
    ['polynomialRoot(-10^15, 1)', '[1000000000000000]'],
    ['polynomialRoot(i, 1)', '[-i]'],
    ['polynomialRoot(6+3i, 3)', '[-2 - i]'],
    ['polynomialRoot(6+3i, 2+i)', '[-3]'],
    ['polynomialRoot(1+3i, -3-2i, 1)', '[2 + i, 1 + i]'],
    ['polynomialRoot(i/2, 1/2)', '[-i]'],
    ['polynomialRoot(number(8), number(-6), number(1))', '[4, 2]'],
    ['polynomialRoot(bignumber(8), -6, 1)', '[4, 2]'],
    ['polynomialRoot(bigint(8), -6, 1)', '[4, 2]'],
    ['polynomialRoot(true, 1)', '[-1]'],
    ['polynomialRoot("3", 1)', '[-3]'],
    // Real roots are numbers, which divide and compare; beside others, a real root is a Complex.
    ['map(polynomialRoot(8, -6, 1), typeOf)', '["number", "number"]'],
    ['polynomialRoot(8, -6, 1)/3', '[4/3, 2/3]'],
    ['max(polynomialRoot(8, -6, 1))', '4'],
    ['sort(polynomialRoot(2, -3, 0, 1))', '[-2, 1]'],
    ['max(polynomialRoot(-18-6i, 9+3i))', '2'],
    ['map(polynomialRoot(i, -1-i, 1), typeOf)', '["Complex", "Complex"]'],
    ['map(polynomialRoot(-6, 11, -6, 1), typeOf)', '["number", "number", "number"]'],
    ['map(polynomialRoot(number(-6), number(3)), typeOf)', '["number"]'],
    // A float with no Fraction value keeps math.js's float arithmetic.
    ['floor(polynomialRoot(-pi, number(1))[1])', '3'],
    ['floor(polynomialRoot(-pi, number(0), number(1))[1])', '1'],
    // A root that a Complex computed from one goes into is a rounded number.
    ['round(polynomialRoot(i*pi, i))', '[-3]'],
  ])('%s → %s', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it.each([
    ['polynomialRoot(3)', 'evaluation_failed'],
    ['polynomialRoot(0, 0)', 'evaluation_failed'],
    ['polynomialRoot(3, 0, 0, 0)', 'evaluation_failed'],
    ['polynomialRoot(1, 2, 3, 4, 5)', 'evaluation_failed'],
    ['polynomialRoot(0, 0, 0, 0, 1)', 'evaluation_failed'],
    ['polynomialRoot([8, -6, 1])', 'type_mismatch'],
    ['polynomialRoot(2 cm, 1)', 'type_mismatch'],
    ['polynomialRoot(null, 1)', 'type_mismatch'],
    ['polynomialRoot("3+4i", 1)', 'type_mismatch'],
    ['polynomialRoot(-2, 0, 1)', 'fraction_unsupported'],
    ['polynomialRoot(-8, 0, 0, 1)', 'fraction_unsupported'],
    ['polynomialRoot(i, 0, 1)', 'fraction_unsupported'],
    // The discriminant −4 − 4i has an irrational magnitude.
    ['polynomialRoot(1+i, 0, 1)', 'fraction_unsupported'],
    ['polynomialRoot(-i, 0, 0, 1)', 'fraction_unsupported'],
    ['polynomialRoot(pi, 1)', 'fraction_unsupported'],
    ['polynomialRoot(i*pi, i)', 'fraction_unsupported'],
    ['polynomialRoot(sqrt(number(1803)), 1)', 'fraction_unsupported'],
    ['polynomialRoot(bignumber("0.1"), 1)', 'fraction_unsupported'],
    // Float fallback rounds an irrational or non-integer root to a safe integer, simple fraction, or exact-looking Complex.
    ['polynomialRoot(-(number(1) + number(2^-52)), number(0), number(1))', 'fraction_unsupported'],
    ['polynomialRoot(number(1) + number(2^-52), number(-2), number(1))', 'fraction_unsupported'],
    ['polynomialRoot(-number(2^-52), number(0), number(1))', 'fraction_unsupported'],
    ['polynomialRoot(-number(10^16 + 1), number(0), number(1))', 'fraction_unsupported'],
    ['polynomialRoot(number(1) + number(2^-52), number(0), number(1))', 'fraction_unsupported'],
    [
      'polynomialRoot(-(number(0.25) + number(2^-54)), number(0), number(1)) + [0, 0]',
      'fraction_unsupported',
    ],
    [
      'polynomialRoot(-(number(0.25) + number(2^-54)), number(0), number(1)) * 2',
      'fraction_unsupported',
    ],
    [
      'polynomialRoot(-(number(1/9) - number(2^-56)), number(0), number(1)) * 3',
      'fraction_unsupported',
    ],
    [
      'polynomialRoot(-(number(1) + number(2^-52)), number(3) + number(2^-51)) * 3',
      'fraction_unsupported',
    ],
    [
      'polynomialRoot(-(number(0.125) + number(2^-55)), number(0), number(0), number(1)) * 2',
      'fraction_unsupported',
    ],
    [
      'polynomialRoot(number(0.5) + number(2^-53), number(-1), number(1)) * 2',
      'fraction_unsupported',
    ],
  ])('%s fails with %s', (expression, reason) => {
    expect(failure(expression).reason).toBe(reason);
  });
});

describe('polynomialRoot under Fraction with rational roots', () => {
  it.each([
    ['polynomialRoot(-1, 2)', '[1/2]'],
    ['polynomialRoot(1/3, 1)', '[-1/3]'],
    ['polynomialRoot(-1/3, 1/3)', '[1]'],
    ['polynomialRoot(-1, 2, 0)', '[1/2]'],
    ['polynomialRoot(-1, 2, 0, 0, 0)', '[1/2]'],
    ['polynomialRoot(0, 1/3, 0, 0, 0)', '[0]'],
    ['polynomialRoot(-1-2^-60, 1)', '[1152921504606846977/1152921504606846976]'],
    ['polynomialRoot(-10^20, 1)', '[100000000000000000000/1]'],
    ['polynomialRoot(-1+0i, 2)', '[1/2]'],
    ['polynomialRoot(number(-1), number(2))', '[1/2]'],
    ['polynomialRoot(number(0.1), 1)', '[-1/10]'],
    ['polynomialRoot(bignumber(-1), 2)', '[1/2]'],
    ['polynomialRoot(1/6, -5/6, 1)', '[1/2, 1/3]'],
    ['polynomialRoot(2, -5, 2)', '[2, 1/2]'],
    ['polynomialRoot(-1/4, 0, 1)', '[1/2, -1/2]'],
    ['polynomialRoot(4/9, -4/3, 1)', '[2/3]'],
    // A negative leading coefficient turns the order round.
    ['polynomialRoot(-1/6, 5/6, -1)', '[1/3, 1/2]'],
    // (x − 1/2)(x − 1/3)(x − 1/4)
    ['polynomialRoot(-1/24, 3/8, -13/12, 1)', '[1/4, 1/2, 1/3]'],
    ['polynomialRoot(1/24, -3/8, 13/12, -1)', '[1/2, 1/4, 1/3]'],
    ['polynomialRoot(-6, -5, 2, 1)', '[-3, 2, -1]'],
    // x³ − x/4, whose middle root is zero.
    ['polynomialRoot(0, -1/4, 0, 1)', '[-1/2, 1/2, 0]'],
    // (x − 1/2)(x − 1/3)², then (x − 1/3)³.
    ['polynomialRoot(-1/18, 4/9, -7/6, 1)', '[1/2, 1/3]'],
    ['polynomialRoot(-1/27, 1/3, -1, 1)', '[1/3]'],
  ])('%s → %s', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it.each([
    // The pair's order depends on which side of it the real root lies.
    ['polynomialRoot(1, 1, 1, 1)', '[-1, -i, i]'],
    ['polynomialRoot(-1/2, 1, -1/2, 1)', '[1/2, -i, i]'],
    ['polynomialRoot(-10, 1, -10, 1)', '[i, 10, -i]'],
    ['polynomialRoot(10, -1, 10, -1)', '[10, i, -i]'],
    ['polynomialRoot(1/4, 0, 1)*2', '[i, -i]'],
    ['polynomialRoot(5/4, -1, 1)*2', '[1 + 2i, 1 - 2i]'],
    ['polynomialRoot(i/2, 1)*2', '[-i]'],
    // Three distinct roots come in the order number mode gives them.
    ['polynomialRoot(2, -2+3i, -1-3i, 1)', '[i, 1, 2i]'],
    ['polynomialRoot(33-9i, -7, -3+i, 1)', '[-3, 3 - 2i, 3 + i]'],
    // (x − i)²(x − 1), and (x − i)³.
    ['polynomialRoot(1, -1+2i, -1-2i, 1)', '[1, i]'],
    ['polynomialRoot(i, -3, -3i, 1)', '[i]'],
    // -10^9·x·(x − 2i)·(x − 10^-9), two of whose roots math.js finds to one digit or less.
    ['sum(polynomialRoot(0, -2i, 1+2000000000i, -1000000000)*10^9)', '1 + 2000000000i'],
    ['polynomialRoot(0, -2i, 1+2000000000i, -1000000000)', '[0, 2i, 1/1000000000]'],
    // (x − i)(x − a)(x − a − 1) for a = 9·10^7, whose real roots floats barely tell apart.
    [
      'sum(polynomialRoot(-8100000090000000i, 8100000090000000+180000001i, -180000001-i, 1))',
      '180000001 + i',
    ],
    [
      'max(abs(polynomialRoot(-8100000090000000i, 8100000090000000+180000001i, -180000001-i, 1)))',
      '90000001',
    ],
  ])('%s → %s, with complex values', (expression, result) => {
    expect(evaluate(expression).result).toBe(result);
  });

  it('returns every root of a complex cubic when floats merge two or all three', () => {
    // 2^40·(x + 2)(x + 2 − 2^-40)(x − 4 − i).
    const two =
      'polynomialRoot(-17592186044408-4398046511102i, -13194139533310-4398046511103i, -1-1099511627776i, 2^40)';
    expect(evaluate(two).result).toBe('[4 + i, -2199023255551/1099511627776, -2]');
    // 2^50·(x − 1)(x − 1 − 2^-25)(x − 1 − 2^-25·i).
    const three =
      'polynomialRoot(-1125899940397056-33554433i, 3377699787636736+67108865i, -3377699754082304-33554432i, 2^50)';
    expect(evaluate(`size(${three})`).result).toBe('[3]');
    const scaledRoots = evaluate(`(${three} - 1) * 2^25`).result.replaceAll('/1', '');
    expect(scaledRoots.slice(1, -1).split(', ').sort()).toEqual(['0', '1', 'i']);
    // Roots 1 + 2i, 1 + 2^-24 + 2i, and 1 + 2^-24 + (2 + 2^-24)i: math.js divides by zero.
    const none =
      'polynomialRoot(3096224911589377+562949869535229i, -2533274790395903+3377699888300033i, -844424963686400-1688849877041152i, 2^48)';
    expect(evaluate(`size(${none})`).result).toBe('[3]');
    expect(evaluate(`(sum(${none}) - 3 - 6i) * 2^24`).result).toBe('2 + i');
  });

  it('separates roots no float tells apart', () => {
    expect(evaluate('polynomialRoot(-(10^10+1)*10^10, 2*10^10+1, -1)').result).toBe(
      '[10000000000, 10000000001]',
    );
    // (x − a)(x − a − 1)(x − a − 2) for a = 10^20.
    expect(
      evaluate('polynomialRoot(-10^20*(10^20+1)*(10^20+2), 3*10^40+6*10^20+2, -3*10^20-3, 1)')
        .result,
    ).toBe('[100000000000000000000/1, 100000000000000000002/1, 100000000000000000001/1]');
    // (x − 1)(x − 10^40)(x + 10^-40): roots of very different sizes.
    expect(evaluate('polynomialRoot(1, 10^40-10^-40-1, 10^-40-1-10^40, 1) * 10^40').result).toBe(
      `[-1/1, 1${'0'.repeat(80)}/1, 1${'0'.repeat(40)}/1]`,
    );
  });

  it.each([
    'polynomialRoot(1, 1, -1)',
    'floor(polynomialRoot(-2, 0, 1)[1])',
    'floor(polynomialRoot(number(-9007199136250226), number(0), number(1))[1])',
    'polynomialRoot(3, 0, 1)',
    'polynomialRoot(1, 0, 9)',
    'polynomialRoot(i, 3)',
    'polynomialRoot(2, i, 0, 1)',
    'polynomialRoot(-2, 0, 0, 1)',
    'polynomialRoot(-1, 0, 0, 1)',
    // One rational root beside an irrational pair, at each end and in the middle.
    'polynomialRoot(2, -2, -1, 1)',
    'polynomialRoot(0, -2, 0, 1)',
    'polynomialRoot(-6, -2, 3, 1)',
    // (x − 1)³ = 10^-40: every float reads the root as 1.
    'polynomialRoot(-1-10^-40, 3, -3, 1)',
    'polynomialRoot(-6, 3, 10^-20)',
  ])('refuses an irrational root in %s', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it.each([
    ['polynomialRoot(1/3, 0)', 'evaluation_failed'],
    ['polynomialRoot(1/3, 0, 0, 0, 1/7)', 'evaluation_failed'],
  ])('%s fails with %s', (expression, reason) => {
    expect(failure(expression).reason).toBe(reason);
  });

  it('keeps whole roots beside a Fraction usable with it, and takes scope values', () => {
    expect(evaluate('sum(polynomialRoot(2, -5, 2))').result).toBe('5/2');
    expect(evaluate('max(polynomialRoot(2, -5, 2))').result).toBe('2');
    expect(evaluate('map([1, 3], f(c) = polynomialRoot(-c, 2)[1])').result).toBe('[1/2, 3/2]');
    expect(evaluate('polynomialRoot(c, 4)', 'Fraction', { c: -0.5 }).result).toBe('[1/8]');
  });

  it('returns rational roots on both surfaces, and refuses irrational ones there', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'polynomialRoot(1/6, -5/6, 1)',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ result: '[1/2, 1/3]', resultType: 'Array' });
    expect(textOf(response)).toContain('Result: [1/2, 1/3]');

    const failed = await runToolContract(calculateTool, {
      expression: 'polynomialRoot(-2, 0, 1)',
      numericType: 'Fraction',
    });
    expect(failed.isError).toBe(true);
    expect(failed.structuredContent).toMatchObject({
      error: { data: { reason: 'fraction_unsupported' } },
    });
    expect(textOf(failed)).toContain('reason fraction_unsupported');
  });
});
