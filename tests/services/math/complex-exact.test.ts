/**
 * @fileoverview Tests for exact Complex arithmetic and text conversion under
 * numericType "Fraction", through the real math.js instances.
 * @module services/math/complex-exact.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { all, create, type FactoryFunctionMap } from 'mathjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { calculateTool } from '@/mcp-server/tools/definitions/calculate.tool.js';
import { installComplexArithmetic } from '@/services/math/complex-exact.js';
import { complexRationals } from '@/services/math/complex-rational.js';
import { initMathService } from '@/services/math/math-service.js';
import { evaluate, failure, textOf } from '../../helpers/evaluate.js';
import { expectLinear } from '../../helpers/expect-linear.js';

beforeAll(() => {
  initMathService(getServerConfig());
});

describe('complex intermediates under Fraction', () => {
  it('keeps invalid complex syntax distinct from rounded input', () => {
    expect(failure('add("bad",i)').reason).toBe('type_mismatch');
    expect(failure('complex("1.1.3i")').reason).toBe('evaluation_failed');
  });

  it.each([
    '(10^16+1)*i - 10^16*i',
    '(10^16 + 1 + 0i) - 10^16',
    'floor(abs(1+i))',
    '(1+i)^(10^20 + 0i)',
    'floor((1+i).abs())',
    '(9007199254740990+i).abs()',
    'floor((1+i).arg())',
    'floor(map([1+i],abs))',
    'floor(abs(sparse([1+i,0])))',
    're((1+i).div(3+0i).mul(3+0i))',
    'floor(sin(i))',
    'floor(map([i],sin))',
    'floor(arg(i))',
    'floor(exp(i))',
    'im(complex("1.00000000000000001+i"))',
    'complex("9007199254740991+2-9007199254740991")',
    'im(complex("10_000_000_000_000_001+i"))',
    'im(add("10000000000000001+i",i))',
    'im(add("1.00000000000000001+i",i))',
    'im(add("9007199254740991+2-9007199254740991+i",i))',
    'im(subtract(i,"1.00000000000000001+i"))',
    'im(multiply(i,"1.00000000000000001+i"))',
    'im(divide(i,"1.00000000000000001+i"))',
    'im(complex("9007199254740991+2-9007199254740991+i"))',
    'floor(sqrt(2+0i))',
    'floor(abs(9007199254740990+i))',
    'floor(abs(1+i)^2)',
    'floor(abs(1/3*i))',
    'floor(abs((10^16+1)/10^16*i))',
    'floor((1+i)/3)',
    'floor([1+i]/3)',
    'floor(divide(1+i,3))',
    'floor((1+i) ./ 3)',
    'i/3*3',
    'subtract(multiply(i,10^16+1),multiply(i,10^16))',
    'im(complex(10^16+1))',
    'im(complex({re:10^16+1, im:0}))',
    'im(complex("10000000000000001+2i"))',
    'im(complex([1,2;3,10^16+1]))',
    'im([[1,2],[3,10^16+1]] .* i)',
    'floor(abs([[1,2],[3,1+i]]))',
    'map([1,2],f(x)=floor(abs(x+i)))',
    're(sum([9007199254740991+i,1,-1]))',
    're((9007199254740991+i)+1-1)',
    're((1+i)/3*3)',
    'dot([10^8+i, 10^8+0i], [10^8+i, -10^8+0i])',
    // Its first entry is 1 + (a+i)·a − b(b+2) = 2 + a·i for a = b+1; in 64-bit floats the squares lose the 2.
    'divide([1+0i, 94906267+i, 94906266+0i], [1,0,0; -94906267,1,0; 94906268,0,1])',
  ])('rejects %s before a parent hides rounding', async (expression) => {
    const response = await runToolContract(calculateTool, { expression, numericType: 'Fraction' });
    const hint = 'Retry with numericType "number" or "BigNumber"';
    expect(response.structuredContent).toMatchObject({
      error: {
        data: { reason: 'fraction_unsupported', recovery: { hint: expect.stringContaining(hint) } },
      },
    });
    expect(textOf(response)).toContain('reason fraction_unsupported');
    expect(textOf(response)).toContain(hint);
  });

  it.each([
    ['(1+i)^2', '2i'],
    ['abs(3+4i)', '5'],
    ['i/2*2', 'i'],
    ['floor((1+i)/2)', '0'],
    ['floor([1+i]/2)', '[0]'],
    ['(3+4i).abs()', '5'],
    ['complex(3,4)', '3 + 4i'],
    ['complex("1.5+2i")*2', '3 + 4i'],
    ['add("2+3i",i)', '2 + 4i'],
    ['complex("1i+2e2")', '200 + i'],
    ['complex("2+.5i")*2', '4 + i'],
    ['complex("i2+3-2")', '1 + 2i'],
    ['complex("9007199254740991+i")-9007199254740990', '1 + i'],
    ['complex("2+i3-i2")', '2 + i'],
    ['complex({r:5,phi:0})', '5'],
    ['complex({abs:5,arg:0})', '5'],
    ['complex({re:3, im:4})', '3 + 4i'],
    ['complex("1+3i")', '1 + 3i'],
    ['(2+4i)/(1+2i)', '2'],
    ['(9007199254740991+i)-9007199254740990', '1 + i'],
    ['divide(i/2, [2])*4', '[i]'],
    ['divide([i/2, 1], [2, 1; 1, 1])*2', '[-2 + i, 4 - i]'],
  ])('keeps %s exact on both surfaces', async (expression, result) => {
    const response = await runToolContract(calculateTool, { expression, numericType: 'Fraction' });
    expect(response.structuredContent).toMatchObject({ result });
    expect(textOf(response)).toContain(result);
  });
});

describe('the real quantities of a complex value', () => {
  it.each([
    ['abs(i/2)', '1/2'],
    ['abs((3+4i)/2)', '5/2'],
    ['norm((3+4i)/2)', '5/2'],
    ['abs([i/2, 3+4i])', '[1/2, 5]'],
    ['abs(sparse([i/2, 0]))[1, 1]', '1/2'],
    ['re((1+3i)/2)', '1/2'],
    ['im((1+3i)/2)', '3/2'],
    ['im([i/2, 3])', '[1/2, 0/1]'],
    ['re(i/2)', '0'],
    ['abs(i/2) + 1/3', '5/6'],
    ['max(abs(i/2), 1/3)', '1/2'],
    ['re(3+4i) + im(3+4i)', '7'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each(['round(abs(i/2)*pi)', 'round(im(i/2)*pi)', 'log2(abs(i/2))'])(
    '%s fails: half is a Fraction there, as a literal 1/2 is',
    (expression) => {
      expect(failure(expression).reason).toBe('fraction_unsupported');
      expect(failure(expression.replace(/(?:abs|im)\(i\/2\)/, '1/2')).reason).toBe(
        'fraction_unsupported',
      );
    },
  );

  it('returns a magnitude that is not whole on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'abs((3+4i)/2)',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({ result: '5/2', resultType: 'Fraction' });
    expect(textOf(response)).toContain('Result: 5/2');
  });
});

describe('a complex value computed from a rounded float', () => {
  // π as a float is 884279719003555/2^48, which no result may give as an exact value.
  it.each([
    'im(i*pi)',
    're(pi+i)',
    'abs(i*pi)',
    'norm(i*pi)',
    'im(i*number(0.1))',
    'im(conj(i*pi))',
    're(i*pi*i)',
    'im(mean([i*pi,1]))',
    'im(multiply(i,pi))',
    're((i*number(0.5))^2)',
    'im(det([i*pi,0;0,1]))',
    're(det([number(0.5),i;0,1]))',
    'im(eigenvalues([i*pi,0;0,1])[2])',
    'im(expm([0,i*pi;0,0])[1,2])',
    'im(polynomialRoot(i*pi,1)[1])',
    'abs(i*pi m)',
  ])('%s fails', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it.each([
    ['round(i*pi)', '3i'],
    ['round(abs(i*pi))', '3'],
    ['round(im(multiply(i,pi)))', '3'],
    ['abs(i*pi)/number(pi)', '1'],
    ['round(im(i*pi)*number(pi))', '10'],
    ['i*number(0.5)*2', 'i'],
    ['square(i*number(0.5))*4', '-1'],
    ['abs(number(1.5)+2i)*2', '5/1'],
    ['det([i*number(0.5),0;0,1])*2', 'i'],
    ['inv([i*number(0.5),0;0,1])', '[[-2i, 0], [0, 1]]'],
    ['pinv([i*number(0.5);0])', '[[-2i, 0]]'],
    ['round(expm([0,i*pi;0,0]))', '[[1, 3i], [0, 1]]'],
  ])('%s → %s, as a rounded value or once it is whole', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });
});

describe('copies of an exact complex value', () => {
  it.each([
    ['conj(i/2)*2', '-i'],
    ['conj((3-2i)/4)*4', '3 + 2i'],
    ['unaryMinus(i/2)*2', '-i'],
    ['unaryPlus(i/2)*2', 'i'],
    ['clone(i/2)*2', 'i'],
    ['complex(i/2)*2', 'i'],
    ['(i/2).conjugate()*2', '-i'],
    ['(i/2).neg()*2', '-i'],
    ['(i/2).clone()*2', 'i'],
    ['(i/2).neg().conjugate().clone()*2', 'i'],
    ['transpose([i/2, 1])*2', '[i, 2/1]'],
    ['ctranspose([i/2, 1])*2', '[-i, 2/1]'],
    ['transpose(sparse([i/2, 1; 0, 1]))[1, 1]*2', 'i'],
    ['concat([i/2], [1])*2', '[i, 2/1]'],
    ['map([i/2, 1], conj)*2', '[-i, 2/1]'],
    ['map([i/2], f(z) = conj(unaryMinus(z)))*2', '[i]'],
    ['unaryMinus([i/2, 1])*2', '[-i, -2/1]'],
    ['matrix([i/2, 1])*2', '[i, 2/1]'],
    ['resize([i/2], [2])*2', '[i, 0/1]'],
    ['squeeze([[i/2]])*2', 'i'],
    ['column([i/2, 1; 0, 1], 1)*2', '[[i], [0/1]]'],
    ['sort([i/2, i/4], compareNatural)*4', '[i, 2i]'],
    ['det([[i/2]])*2', 'i'],
    ['transpose(conj(unaryMinus([i/2, 1; 0, 1 + i/2])))*2', '[[i, 0/1], [-2/1, -2 + i]]'],
    ['unaryMinus((i/2) m)*2', '(-i) m'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    'conj(i/3)*3',
    'clone(i/3)*3',
    'transpose([i/3, 1])*3',
    'conj(sin(i))',
    'floor(conj((1+i).div(3+0i)))',
    'floor((1+i).div(3+0i).neg())',
    'floor((1+i).div(3+0i).clone().conjugate())',
    'map([1+i], f(z) = floor(z.div(3+0i).clone()))',
  ])('%s stays refused: a copy is only as exact as its original', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it('returns a copy on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: 'transpose([i/2, 1])*2',
      numericType: 'Fraction',
    });
    expect(response.structuredContent).toMatchObject({ result: '[i, 2/1]' });
    expect(textOf(response)).toContain('[i, 2/1]');
  });

  it('carries a value held exactly, and wraps the shared class once', () => {
    const instance = () => {
      const math = create(all as FactoryFunctionMap, { number: 'Fraction' });
      installComplexArithmetic(math, math.import.bind(math));
      return math;
    };
    const math = instance();
    const { Complex: ComplexType } = math as unknown as {
      Complex: { prototype: Record<string, () => unknown> };
    };
    const { clone, neg, conjugate } = ComplexType.prototype;
    instance();
    expect(ComplexType.prototype.clone).toBe(clone);
    expect(ComplexType.prototype.neg).toBe(neg);
    expect(ComplexType.prototype.conjugate).toBe(conjugate);

    const exact = complexRationals(math);
    const third = math.fraction(1, 3);
    type Copyable = Record<
      'clone' | 'neg' | 'conjugate',
      () => Parameters<typeof exact.rational>[0]
    >;
    // 1/3 + 2/3i has no float pair, so only the held parts state its value.
    const z = exact.hold({ re: third, im: third.mul(2) }) as unknown as Copyable;
    const parts = (copy: Parameters<typeof exact.rational>[0]) => {
      const { re, im } = exact.rational(copy);
      return [re.toFraction(), im.toFraction()];
    };
    expect(parts(z.clone())).toEqual(['1/3', '2/3']);
    expect(parts(z.neg())).toEqual(['-1/3', '-2/3']);
    expect(parts(z.conjugate())).toEqual(['1/3', '-2/3']);
  });

  it('leaves the values of the other numeric types as they are', () => {
    expect(evaluate('conj(0.1+0.2i)', 'number').result).toBe('0.1 - 0.2i');
    expect(evaluate('unaryMinus(1/3*i)', 'BigNumber').result).toBe('-0.3333333333333333i');
  });
});

describe('equality of exact complex values', () => {
  it.each([
    ['10^13+i == 10^13+1+i', 'false'],
    ['10^13+i != 10^13+1+i', 'true'],
    ['i/2^51 == 0', 'false'],
    ['i/2 == 2i/4', 'true'],
    ['0i == -0i', 'true'],
    ['deepEqual([10^13+i], [10^13+1+i])', 'false'],
    // A sparse matrix stores every entry that is not zero.
    ['sparse([i/2^51, 0; 0, 1])[1, 1] * 2^51', 'i'],
    ['transpose(sparse([i/2^51, 0; 0, 1]))[1, 1] * 2^51', 'i'],
    ['det(sparse([i/2^51, 0; 0, 2^51*i]))', '-1'],
    ['inv(sparse([2^51*i, 0; 0, 1]))[1, 1] * 2^51', '-i'],
    ['pinv(sparse([2^51*i, 0; 0, 0]))[1, 1] * 2^51', '-i'],
    ['expm(sparse([0, i/2^51; 0, 0]))[1, 2] * 2^51', 'i'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it('keeps the tolerance of the other numeric types', () => {
    expect(evaluate('10^13+i == 10^13+1+i', 'number').result).toBe('true');
    expect(evaluate('10^13+i == 10^13+1+i', 'BigNumber').result).toBe('true');
  });
});

describe('integer powers of an exact complex value', () => {
  it.each([
    ['(i/2)^2*4', '-1'],
    ['(i/2)^-1', '-2i'],
    ['(1+i)^-1*2', '1 - i'],
    ['((1+i)/2)^2*2', 'i'],
    ['((1+i)/2)^-3', '-2 - 2i'],
    ['((3+2i)/4)^3*64', '-9 + 46i'],
    ['(1+i)^-7*16', '1 + i'],
    ['(2+0i)^-3*8', '1'],
    ['(-1/4+0i)^-2', '16'],
    ['(i/2)^0', '1'],
    ['(i/2)^1*2', 'i'],
    ['(1+i)^105', '4503599627370496 + 4503599627370496i'],
    ['pow(i/2, 2)*4', '-1'],
    ['(i/2)^(2+0i)*4', '-1'],
    ['(i/2)^bignumber(-1)', '-2i'],
    ['(i/2)^number(2)*4', '-1'],
    // A real base beside a Complex exponent converts to Complex exactly.
    ['(1/2)^(2+0i)*4', '1'],
    ['square(i/2)*4', '-1'],
    ['cube(i/2)*8', '-i'],
    ['dotPow([i/2], 2)*4', '[-1]'],
    ['[i/2, 1+i] .^ [2, -1] * 4', '[-1, 2 - 2i]'],
    ['(sparse([i/2, 0; 0, 1+i]) .^ 2)[1, 1]*4', '-1'],
    ['map([i/2, 1+i], f(z) = z^-1)*2', '[-4i, 1 - i]'],
    ['conj((i/2)^-1)^2*4', '-16'],
    // 2^-1000·(i^1000) is a 64-bit float, and so is every step of its quotient.
    ['(i/2)^1000/(i/2)^999*2', 'i'],
    ['(i/2)^1074/(i/2)^1074', '1'],
    // Bases whose powers cycle, at any exponent.
    ['i^(10^400 + 1)', 'i'],
    ['(-i)^(-10^400 - 1)', 'i'],
    ['(0+0i)^3', '0'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    '(i/3)^2*9',
    // 3^-1 and 1/(3+i) have no binary fraction, though the product back is whole.
    '(3+0i)^-1*3',
    '(3+i)^-1*(3+i)',
    '(1+2i)^-2*25',
    // Exactly i/2, but a complex result must have safe-integer parts.
    '(1/2 + 1/2 i)^2',
    // Smaller than the least 64-bit float, 2^-1074.
    '(i/2)^1075',
    'floor((i/2)^(10^20))',
    'floor((2+0i)^(-10^400))',
    '(i/2)^(1/3)',
    '(i/2)^i',
  ])('%s fails with fraction_unsupported', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  // (17+4i)/16 is barely past 1 in magnitude, so it takes hundreds of steps to overflow.
  it.each([
    '((5+4i)/4)^(10^20)',
    '((17+4i)/16)^(10^20 + 1/2)',
    '((1+i)/2)^(-10^400)',
    '(i/2)^(-10^20)',
  ])('%s overflows without being multiplied out', (expression) => {
    const { reason, cpuMs } = failure(expression);
    expect(reason).toBe('undefined_result');
    expect(cpuMs).toBeLessThan(500);
  });
});

describe('roots of an exact complex value', () => {
  it.each([
    ['sqrt(-1/4 + 0i)*2', 'i'],
    ['sqrt(i/2)*2', '1 + i'],
    ['sqrt(-i/2)*2', '1 - i'],
    ['sqrt((5+12i)/16)*4', '3 + 2i'],
    ['(-1/4 + 0i)^(1/2)*2', 'i'],
    ['(-1/4 + 0i)^(-1/2)', '-2i'],
    ['(i/2)^(3/2)*4', '-1 + i'],
    ['(4+0i)^(1/2 + 0i)', '2'],
    ['cbrt((2+11i)/8)*2', '2 + i'],
    ['nthRoots(-1/4 + 0i, 2)*2', '[i, -i]'],
    ['nthRoots((1+0i)/16, 4)*2', '[1, i, -1, -i]'],
    ['map([i/2, -1/4 + 0i], sqrt)*2', '[1 + i, i]'],
    ['cbrt(8+0i, false)', '2'],
    ['cbrt(0i, true)', '[0, 0, 0]'],
    ['sqrt(0i)', '0'],
    ['nthRoots(0i, 3)', '[0]'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    'sqrt((1+i)/2)',
    'floor(sqrt(1/2 + 0i))',
    '(1/8 + 0i)^(1/2)*4',
    // Its 64-bit root is 1/2 exactly; the value is not a square.
    'sqrt((9007199254740991/9007199254740992 + 0i)/4)*2',
    '(i/2)^(1/10^30)',
    // Two of the three cube roots of 8 have an irrational part.
    'floor(cbrt(8+0i, true))',
  ])('%s, with no exact float pair, fails with fraction_unsupported', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });
});

describe('integer powers of a matrix under Fraction', () => {
  it.each([
    ['[1,2;3,4]^2', '[[7/1, 10/1], [15/1, 22/1]]'],
    ['[1,2;3,4]^3', '[[37/1, 54/1], [81/1, 118/1]]'],
    ['[1,2;3,4]^1', '[[1/1, 2/1], [3/1, 4/1]]'],
    ['[1,2;3,4]^0', '[[1, 0], [0, 1]]'],
    ['[1,2;3,4]^-1', '[[-2/1, 1/1], [3/2, -1/2]]'],
    ['[1,2;3,4]^-2*4', '[[22/1, -10/1], [-15/1, 7/1]]'],
    ['[1/2,1/3;1/4,1/5]^3', '[[9/40, 71/450], [71/600, 83/1000]]'],
    ['pow([1,2;3,4], 2)', '[[7/1, 10/1], [15/1, 22/1]]'],
    ['pow([[4]], 3)', '[[64/1]]'],
    ['sparse([1,2;3,4])^2', '[[7/1, 10/1], [15/1, 22/1]]'],
    ['map([2], f(k) = trace([1,2;3,4]^k))', '[29/1]'],
    ['[1,2;3,4]^number(2)', '[[7/1, 10/1], [15/1, 22/1]]'],
    ['[1,2;3,4]^bignumber(2)', '[[7/1, 10/1], [15/1, 22/1]]'],
    ['[1,2;3,4]^true', '[[1/1, 2/1], [3/1, 4/1]]'],
    // Fibonacci numbers 99 to 101.
    [
      '[1,1;1,0]^100',
      '[[573147844013817084101/1, 354224848179261915075/1], [354224848179261915075/1, 218922995834555169026/1]]',
    ],
    ['[i/2, 0; 0, 1]^2*4', '[[-1, 0], [0, 4/1]]'],
    ['[i/2, 1; 0, 1]^3*8', '[[-i, 6 + 4i], [0, 8]]'],
    ['[1+i, 2; 0, i]^3', '[[-2 + 2i, -4 + 6i], [0, -i]]'],
    ['[1+i, 2; 0, i]^-1*2', '[[1 - i, 2 + 2i], [0, -2i]]'],
    // Squared once more, 94906267 + i passes the safe integers.
    ['[94906267+i, 0; 0, 1]^1', '[[94906267 + i, 0/1], [0/1, 1/1]]'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    ['[1,1;0,1]^(10^9)', '1000000000'],
    ['[1,1;0,1]^(-10^9)', '-1000000000'],
    // Past 2^31, where a 32-bit shift would drop the exponent's high bits.
    ['[1,1;0,1]^(2^31)', '2147483648'],
    ['[1,1;0,1]^(10^20 + 1)', '100000000000000000001'],
    ['[1,1;0,1]^number(10^10)', '10000000000'],
    ['[1,1;0,1]^bignumber(10^20)', '100000000000000000000'],
    ['[1,1;0,1]^bignumber("1e400")', `1${'0'.repeat(400)}`],
    ['[1,1;0,1]^(10^400)', `1${'0'.repeat(400)}`],
  ])('%s counts every step of its exponent', (expression, corner) => {
    expect(evaluate(expression).result).toBe(`[[1/1, ${corner}/1], [0/1, 1/1]]`);
  });

  it('keeps the powers of a complex unit exact at any exponent', () => {
    expect(evaluate('[i, 0; 0, -1]^(10^20 + 1)').result).toBe('[[i, 0], [0, -1]]');
    expect(evaluate('[1, i; 0, 1]^(10^9)').result).toBe('[[1, 1000000000i], [0, 1]]');
  });

  it.each(['[2,0;0,2]^(10^9)', '[1,2;3,4]^(10^9)', '[1/2,0;0,1/3]^(10^400)'])(
    '%s fails on the digit limit before it is multiplied out',
    (expression) => {
      const { reason, message, cpuMs } = failure(expression);
      expect(reason).toBe('result_too_large');
      expect(message).toContain('pow()');
      expect(cpuMs).toBeLessThan(2500);
    },
  );

  it('counts only entries that meet a non-zero factor against the digit limit', () => {
    // Each 600,001-digit entry meets only zeros, so the square is zero.
    expect(evaluate('[0, 10^600000; 0, 0]^2').result).toBe('[[0/1, 0/1], [0/1, 0/1]]');
  });

  it.each([
    ['[1,2;3,4]^(1/2)', 'evaluation_failed', 'b must be an integer (value is 1/2)'],
    // A 64-bit float of this exponent is a whole number.
    ['[1,1;0,1]^(10^20 + 1/2)', 'evaluation_failed', 'b must be an integer'],
    ['[1,1;0,1]^bignumber("100000000000000000000.5")', 'evaluation_failed', 'b must be an integer'],
    ['[1,2;3,4]^number(1/2)', 'evaluation_failed', 'b must be an integer (value is 0.5)'],
    ['[1,2;3,4]^bignumber(0.5)', 'evaluation_failed', 'b must be an integer (value is 0.5)'],
    ['[1,2,3;4,5,6]^2', 'evaluation_failed', 'A must be square (size is 2x3)'],
    ['[1,2]^2', 'evaluation_failed', 'A must be 2 dimensional'],
    ['[1,2;2,4]^-1', 'evaluation_failed', 'when A is not invertible'],
    ['[1,2,3;4,5,6;7,8,9]^-2', 'evaluation_failed', 'when A is not invertible'],
    ['[i,i;i,i]^-1', 'undefined_result', ''],
    ['[1,2;3,4]^(2+0i)', 'type_mismatch', ''],
    ['[i/3, 0; 0, 1]^2', 'fraction_unsupported', ''],
    ['[3+i, 0; 0, 1]^-1*10', 'fraction_unsupported', ''],
    ['[1+i, 0; 0, 1]^(10^9)', 'fraction_unsupported', ''],
  ])('%s fails with %s', (expression, reason, message) => {
    const caught = failure(expression);
    expect(caught.reason).toBe(reason);
    expect(caught.message).toContain(message);
  });

  it('returns a new matrix for the first power', () => {
    const { result } = evaluate('{a: A = [1,2;3,4], b: B = A^1, c: B[1,1] = 9, d: A}');
    expect(result).toContain('"b": [[9/1, 2/1], [3/1, 4/1]]');
    expect(result).toContain('"d": [[1/1, 2/1], [3/1, 4/1]]');
  });

  it('answers on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: '[i/2, 0; 0, 1]^2*4',
      numericType: 'Fraction',
    });
    expect(response.structuredContent).toMatchObject({ result: '[[-1, 0], [0, 4/1]]' });
    expect(textOf(response)).toContain('[[-1, 0], [0, 4/1]]');
  });
});

describe('powers and roots of a unit under Fraction', () => {
  it.each([
    ['(2 m)^2', '4/1 m^2'],
    ['m^2', 'm^2'],
    ['3 m^2', '3/1 m^2'],
    ['(2 m)^-1', '1/2 m^-1'],
    ['(2 m)^0', '1/1'],
    ['(1/3 m)^3', '1/27 m^3'],
    ['[2 m, 3 m] .^ 2', '[4/1 m^2, 9/1 m^2]'],
    ['map([2 m], f(x) = x^2)', '[4/1 m^2]'],
    ['(2 m)^number(2)', '4/1 m^2'],
    ['(2 m).pow(2)', '4/1 m^2'],
    ['square(2 m)', '4/1 m^2'],
    ['cube(2 m)', '8/1 m^3'],
    ['5 kg m^2/s^2 to J', '5/1 J'],
    ['(3 m)^2 to cm^2', '90000/1 cm^2'],
    ['(4 m^2)^(1/2)', '2/1 m'],
    ['(8 m^3)^(1/3)', '2/1 m'],
    ['(m^49)^(1/49)', 'm'],
    ['sqrt(4 m^2)', '2/1 m'],
    // Half a metre exponent is a float exactly.
    ['sqrt(4 m^3)', '2/1 m^1.5'],
    ['cbrt(-8 m^3)', '-2/1 m'],
    ['((i/2) m)^2*4', '(-1) m^2'],
    ['square((i/2) m)*4', '(-1) m^2'],
    ['sqrt((i/2) m^2)/(1 m)*2', '1 + i'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    // The 64-bit root of 9007199136250226 reads as 94906265, whose square is one less.
    'sqrt(9007199136250226 m^2)',
    '(9007199136250226 m^2)^(1/2)',
    '(9007199136250226 m^2).pow(1/2)',
    'sqrt(2 m^2)',
    // A third of a metre exponent has no exact float.
    '(8 m)^(1/3)',
    'm^(10^400)',
  ])('%s fails with fraction_unsupported', (expression) => {
    expect(failure(expression).reason).toBe('fraction_unsupported');
  });

  it('keeps the failures of a scalar power for the value', () => {
    expect(failure('(2 m)^(10^9)').reason).toBe('result_too_large');
    expect(failure('(0 m)^-1').reason).toBe('undefined_result');
    expect(failure('(2 m)^i').reason).toBe('type_mismatch');
  });

  it('leaves the argument of a cube root as it was', () => {
    expect(evaluate('{a: x = -8 m^3, b: cbrt(x), c: x}').result).toBe(
      '{"a": -8/1 m^3, "b": -2/1 m, "c": -8/1 m^3}',
    );
  });

  it('answers on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: '9.81 m/s^2 * 2 s',
      numericType: 'Fraction',
    });
    expect(response.structuredContent).toMatchObject({ result: '981/50 m / s' });
    expect(textOf(response)).toContain('981/50 m / s');
  });
});

describe('complex text in Fraction mode', () => {
  const math = create(all as FactoryFunctionMap, { number: 'Fraction' });
  beforeAll(() => installComplexArithmetic(math, math.import.bind(math)));

  it.each([
    ['real and imaginary parts', (n: number) => `${'0'.repeat(n)}1+i`],
    ['a terminal newline', (n: number) => `i${'0'.repeat(n)}1\n`],
    ['embedded line breaks', (n: number) => `${' \r\n'.repeat(Math.ceil(n / 3))}i`],
  ] as const)(
    'scans %s in linear time',
    (_, input) => {
      expect(math.complex(input(8)).im).toBe(1);
      expectLinear(input, (text) => math.complex(text));
    },
    0,
  );
});

describe('plain-number arithmetic and float conversions under Fraction', () => {
  it.each([
    ['number(0.5) * 2', '1/1', 'Fraction'],
    ['number(3.5) + 1/2', '4/1', 'Fraction'],
    ['number(0.1) + 0.2', '3/10', 'Fraction'],
    ['number(1/3) * 3', '1/1', 'Fraction'],
    ['round(pi * number(2))', '6', 'number'],
    ['round(number(1.5) * number(2))', '3', 'number'],
    ['ones(2,2) + identity(2)', '[[2, 1], [1, 2]]', 'DenseMatrix'],
    ['log2(number(2) * number(4))', '3', 'number'],
    ['number(1)/number(49)*number(49) == number(1)', 'true', 'boolean'],
    ['number(2^60) > 2^60 - 1', 'true', 'boolean'],
    ['fraction(sqrt(number(1803)))', '224263800/5281549', 'Fraction'],
    ['number(94906265) * number(94906265)', '9007199136250225', 'number'],
    ['number(2)^number(52)', '4503599627370496', 'number'],
  ] as const)('keeps %s → %s (%s)', (expression, result, resultType) => {
    expect(evaluate(expression)).toEqual({ result, resultType });
  });

  it.each([
    // Safe-integer overflow promotes scalar arithmetic to Fraction.
    ['mod(number(134217729) * number(134217729), 10)', '1/1'],
    ['number(134217729) * number(134217729)', '18014398777917441/1'],
    ['number(9007199254740991) + number(2) - number(9007199254740991)', '2/1'],
    ['mod(number(9007199254740991) + number(2), 10)', '3/1'],
    ['mod(number(-9007199254740991) - number(2), 10)', '7/1'],
    ['number(-9007199254740991) - number(2)', '-9007199254740993/1'],
    ['mod(square(number(134217729)), 10)', '1/1'],
    ['mod(cube(number(2097153)), 10)', '7/1'],
    ['cube(number(-2097153))', '-9223385231000600577/1'],
    ['mod(number(3)^number(39), 10)', '7/1'],
    ['number(2)^number(60)', '1152921504606846976/1'],
    ['number(-2)^number(53)', '-9007199254740992/1'],
    ['(unit(number(9007199254740991), "m") + unit(number(2), "m")) to m', '9007199254740993/1 m'],
    ['(unit(number(-9007199254740991), "m") - unit(number(2), "m")) to m', '-9007199254740993/1 m'],
    // Matrix multiply (dense, sparse, vector) and dot product promote cleanly across typed.find.
    ['number([134217729, 134217728]) * number([134217729; -134217730])', '[1/1]'],
    ['dot(number([134217729, 134217728]), number([134217729, -134217730]))', '1/1'],
    [
      '(number([134217729, 134217728; 1, 0]) * sparse(number([134217729; -134217730])))[1, 1]',
      '1/1',
    ],
    [
      '(sparse(number([134217729, 134217728; 1, 0])) * number([134217729; -134217730]))[1, 1]',
      '1/1',
    ],
    [
      '(sparse(number([[134217729, 134217728]])) * sparse(number([134217729; -134217730])))[1, 1]',
      '1/1',
    ],
    // Cancellation to exact zero in sparse multiply hits typed.find(isZero, ['number']) with a Fraction
    // and drops the zero entry (reading back as sparse zero 0), while a non-zero difference stays stored.
    ['(number([[134217729, -134217729]]) * sparse(number([134217729; 134217729])))[1, 1]', '0'],
    [
      '(number([[134217729, -134217729]]) * sparse(number([134217729; 134217728])))[1, 1]',
      '134217729/1',
    ],
    // Dense/sparse/collection operations built on promoted scalars.
    ['dotMultiply(number([134217729, 2]), number([134217729, 3]))', '[18014398777917441/1, 6]'],
    ['dotPow(number([134217729, 2]), number(2))', '[18014398777917441/1, 4]'],
    ['sum(number([9007199254740991, 2]))', '9007199254740993/1'],
    ['sum([number(9007199254740991), 2])', '9007199254740993/1'],
    ['prod(number([134217729, 134217729]))', '18014398777917441/1'],
    ['prod([number(134217729), 134217729])', '18014398777917441/1'],
    ['cumsum(number([9007199254740991, 2]))', '[9007199254740991, 9007199254740993/1]'],
    ['cross(number([134217729, 134217728, 0]), number([134217730, 134217729, 0]))', '[0, 0, 1/1]'],
    ['kron(number([134217729]), number([134217729]))', '[18014398777917441/1]'],
    ['kron([number(134217729)], [134217729])', '[18014398777917441/1]'],
    ['trace(number([9007199254740991, 0; 0, 2]))', '9007199254740993/1'],
    ['mean(number([9007199254740991, 9007199254740991, 9007199254740989]))', '27021597764222971/3'],
    ['mean([number(9007199254740991), 9007199254740991, 9007199254740989])', '27021597764222971/3'],
    ['median(number([9007199254740991, 9007199254740991]))', '9007199254740991/1'],
    ['variance(number([9007199254740991, 9007199254740991, 9007199254740989]))', '4/3'],
    ['variance(number([0, 134217729]))', '18014398777917441/2'],
    ['variance(number([1, 134217730]))', '18014398777917441/2'],
    ['variance(number([0, 134217729]), "uncorrected")', '18014398777917441/4'],
    ['variance(number([0, 134217729]), "biased")', '6004799592639147/2'],
    [
      'variance(number([0, 134217729; 0, 134217729]), 2)',
      '[18014398777917441/2, 18014398777917441/2]',
    ],
    ['variance(number([0, 1, 134217729]))', '18014398643699713/3'],
    ['variance(number([0, 3]))', '9/2'],
    ['variance(number([0, 2]))', '2'],
    ['std(number([9007199254740991, 9007199254740989]), "uncorrected")', '1/1'],
    ['std(number([0, 134217729]), "uncorrected")', '134217729/2'],
    [
      'mad(number([-9007199254740990, -9007199254740990, 0, 1, 9007199254740990, 9007199254740990]))',
      '18014398509481979/2',
    ],
    ['diff(number([-9007199254740991, 2]))', '[9007199254740993/1]'],
    [
      'lsolve(number([1, 0; 134217729, 1]), number([134217729; 0]))',
      '[[134217729], [-18014398777917441/1]]',
    ],
    ['lsolve(number([4, 0; 134217729, 1]), number([134217729; 0]))[2, 1]', '-18014398777917441/4'],
    [
      'usolve(number([1, 134217729; 0, 1]), number([0; 134217729]))',
      '[[-18014398777917441/1], [134217729]]',
    ],
    ['usolve(number([1, 134217729; 0, 4]), number([0; 134217729]))[1, 1]', '-18014398777917441/4'],
    ['dot([number(134217729), 134217728], [number(134217729), -134217730])', '1/1'],
    // Explicit number-typed matrices whose entries promote to Fraction still chain cleanly.
    [
      '(matrix([134217729], "dense", "number") .* matrix([134217729], "dense", "number")) == [18014398777917441]',
      '[true]',
    ],
  ])('promotes %s → %s without rounding', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    ['number(2^50+0.5) * number(2)', '2251799813685249'],
    ['number(-8) * number(2^49+0.125)', '-4503599627370497'],
    ['number(2^50+0.25) + number(2^50+0.75)', '2251799813685249'],
    ['number(2^50+0.25) - number(-2^50-0.75)', '2251799813685249'],
    ['number(2^49-1) + number(1/64)', '562949953421311'],
  ])('keeps exact large integers and below-threshold rounding in %s', (expression, result) => {
    expect(evaluate(expression)).toEqual({ result, resultType: 'number' });
  });

  it.each([
    'number(2^50+0.25) * number(3)',
    'number(-3) * number(2^50+0.25)',
    'number(2^49+0.125) * number(6)',
    'number(-6) * number(2^49+0.125)',
    'dot(number([2^50+0.25]), number([3]))',
    'number([2^50+0.25]) .* number([3])',
    'number(2^50+0.25) + number(2^50)',
    'number(2^50+0.25) - number(-2^50)',
    'number(2^49) - number(1/64)',
    'number(1/64) + number(2^49)',
    'number(2^50+0.25) + number(2^50+0.5)',
    'number(2^49+0.125) * number(6) == number(3377699720527873)',
  ])('refuses a rounded integer before returning or reusing it in %s', async (expression) => {
    const bad = await runToolContract(calculateTool, { expression, numericType: 'Fraction' });
    expect(bad.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'fraction_unsupported',
          recovery: { hint: expect.stringContaining('numericType "number" or "BigNumber"') },
        },
      },
    });
    expect(textOf(bad)).toContain('reason fraction_unsupported');
  });

  it('enforces pow digit limits when promoting safe integers', () => {
    const { reason, message, cpuMs } = failure('number(2)^number(10000000)');
    expect(reason).toBe('result_too_large');
    expect(message).toContain('pow()');
    expect(cpuMs).toBeLessThan(100);
  });

  it.each([
    'sqrt(number(1803)) * 1',
    'sqrt(number(1803)) + 1',
    'sqrt(number(1803)) - 1',
    'sqrt(number(1803)) / 1',
    'sqrt(number(1803)) ^ 1',
    'mod(sqrt(number(1803)), 1)',
    'dot([sqrt(number(1803))], [1])',
    'sum([sqrt(number(1803)), 1])',
    'sqrt(number(1803)) == 1',
    'compare(sqrt(number(1803)), 1)',
    'number(10^16 + 1) * 1',
    'number(2^60) * 1',
    'number(1e-8) + 1',
    'std(number([0, 134217729]))',
    'std(number([0, 2]))',
    'mean(number([0, 134217729]))',
    'variance(number([0.5, 134217729.5]))',
    'number(67108864.5) * number(67108864.5)',
    'number(67108864.5) * number(67108864.5) + number(67108864.5) * number(67108864.5)',
    'square(number(67108864.5))',
    'square(number(67108864.5)) + square(number(67108864.5))',
    'number(67108864.5)^number(2)',
    'number(67108864.5)^number(2) + number(67108864.5)^number(2)',
    'cube(number(131072.5))',
    'cube(number(131072.5)) * 4',
  ])('rejects coincidental or unsafe float-to-Fraction conversion in %s', (expression) => {
    const { reason, cpuMs } = failure(expression);
    expect(reason).toBe('fraction_unsupported');
    expect(cpuMs).toBeLessThan(200);
  });

  it.each([
    ['round(pinv(number([pi, 0; 0, pi])) * number(pi))', '[[1, 0], [0, 1]]', 'DenseMatrix'],
    ['number(1.5) * number(2/3)', '1', 'number'],
    ['cube(cbrt(number(2)))', '2', 'number'],
  ])('keeps normal-scale float products and powers intact for %s', (expression, expected, type) => {
    const out = evaluate(expression);
    expect(out.result).toBe(expected);
    expect(out.resultType).toBe(type);
  });

  it('surfaces promoted results and float conversion refusals on both tool surfaces', async () => {
    const ok = await runToolContract(calculateTool, {
      expression: 'mod(number(134217729) * number(134217729), 10)',
      numericType: 'Fraction',
    });
    expect(ok.isError).not.toBe(true);
    expect(ok.structuredContent).toMatchObject({ result: '1/1', resultType: 'Fraction' });
    expect(textOf(ok)).toContain('Result: 1/1');

    const bad = await runToolContract(calculateTool, {
      expression: 'sqrt(number(1803)) * 1',
      numericType: 'Fraction',
    });
    expect(bad.isError).toBe(true);
    expect(bad.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'fraction_unsupported',
          recovery: { hint: expect.stringContaining('numericType "number" or "BigNumber"') },
        },
      },
    });
    expect(textOf(bad)).toContain('reason fraction_unsupported');
  });
});
