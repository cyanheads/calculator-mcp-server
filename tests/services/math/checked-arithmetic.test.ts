/**
 * @fileoverview Tests that Complex arithmetic under numericType "Fraction" returns the
 * exact result or fails, around every bound where 64-bit float arithmetic on integers
 * stops being exact, against exact integer arithmetic done here.
 * @module services/math/checked-arithmetic.test
 */

import { all, type Complex, create, type FactoryFunctionMap } from 'mathjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { installComplexArithmetic } from '@/services/math/complex-exact.js';
import { FractionResultError } from '@/services/math/fraction-failure.js';
import { initMathService } from '@/services/math/math-service.js';
import { evaluate, failure } from '../../helpers/evaluate.js';

type Operation = 'add' | 'subtract' | 'multiply' | 'divide';
type Parts = readonly [re: number, im: number];

const math = create(all as FactoryFunctionMap, { number: 'Fraction' });
const ComplexType = (math as unknown as { Complex: new (re: number, im: number) => Complex })
  .Complex;

beforeAll(() => {
  installComplexArithmetic(math, math.import.bind(math));
  initMathService(getServerConfig());
});

const MAX_SAFE = 2 ** 53 - 1;

/** A repeatable stream of 32-bit integers (mulberry32). */
function randomStream(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

function gcd(a: bigint, b: bigint): bigint {
  let [x, y] = [a < 0n ? -a : a, b];
  while (y) [x, y] = [y, x % y];
  return x;
}

/** `n / d` as the float equal to it, or `undefined` when no float of magnitude up to 2^53 − 1 is. */
function quotient(n: bigint, d: bigint): number | undefined {
  const divisor = gcd(n, d);
  const [p, q] = [n / divisor, d / divisor];
  const exact = (q & (q - 1n)) === 0n && (p < 0n ? -p : p) <= BigInt(MAX_SAFE);
  return exact ? Number(p) / Number(q) : undefined;
}

/** The exact result of one operation on parts that are all multiples of 1/2. */
function expected(op: Operation, x: Parts, y: Parts): [number, number] | undefined {
  const [a, b, c, d] = [...x, ...y].map((part) => BigInt(part * 2)) as [
    bigint,
    bigint,
    bigint,
    bigint,
  ];
  const results: Record<Operation, [re: bigint, im: bigint, denominator: bigint]> = {
    add: [a + c, b + d, 2n],
    subtract: [a - c, b - d, 2n],
    multiply: [a * c - b * d, a * d + b * c, 4n],
    divide: [a * c + b * d, b * c - a * d, c * c + d * d],
  };
  const [re, im, denominator] = results[op];
  if (!denominator) return undefined;
  const parts = [quotient(re, denominator), quotient(im, denominator)];
  return parts.includes(undefined) ? undefined : (parts as [number, number]);
}

/** Run the instance's own operation: its parts, or `undefined` when it refuses. */
function computed(op: Operation, x: Parts, y: Parts): [number, number] | undefined {
  try {
    const { re, im } = math[op](new ComplexType(...x), new ComplexType(...y)) as Complex;
    return [re, im];
  } catch (error) {
    if (error instanceof FractionResultError) return undefined;
    throw error;
  }
}

/** Compare one case, zeros by sign: exact arithmetic has no -0. Returns whether it has a result. */
function check(op: Operation, x: Parts, y: Parts): boolean {
  const want = expected(op, x, y);
  const got = computed(op, x, y);
  const same = want
    ? got !== undefined && Object.is(got[0], want[0]) && Object.is(got[1], want[1])
    : got === undefined;
  if (!same) expect(got, `${op} (${x}) (${y})`).toEqual(want);
  return want !== undefined;
}

describe('float arithmetic on Complex values matches exact arithmetic', () => {
  /** Where each operation's float result stops being exact, for one part. */
  const edges: Record<Operation, number[]> = {
    // Two parts pass 2^53 from 2^52 each, or from any split of 2^53.
    add: [2 ** 52, MAX_SAFE],
    subtract: [2 ** 52, MAX_SAFE],
    // A product passes 2^53 from √(2^53) = 94906265.6 each, and a sum of two from 2^26.
    multiply: [2 ** 26, 94906265, 2 ** 40, 2 ** 13, MAX_SAFE],
    divide: [2 ** 26, 94906265, 2 ** 40, 2 ** 13, MAX_SAFE],
  };

  it.each(['add', 'subtract', 'multiply', 'divide'] as const)('%s, around its bounds', (op) => {
    const next = randomStream(0x5eed);
    const pick = <T>(values: readonly T[]): T => values[next() % values.length] as T;
    const clamp = (value: number) => Math.max(-MAX_SAFE, Math.min(MAX_SAFE, value));
    const part = (): number => {
      const kind = next() % 8;
      if (kind === 0) return pick([0, -0]);
      if (kind === 1) return pick([1, -1, 2, -2, 3, -5]);
      if (kind === 2) return ((next() % 41) - 20) / 2;
      const sign = pick([1, -1]);
      return clamp(sign * (pick(edges[op]) + (next() % 9) - 4));
    };
    const counts = { exact: 0, refused: 0 };
    for (let i = 0; i < 20_000; i++) {
      const y: Parts = [part(), part()];
      let x: Parts = [part(), part()];
      // A random quotient is almost never whole: half the divisions start from a product.
      if (op === 'divide' && next() % 2) {
        const product = expected('multiply', [(next() % 41) - 20, (next() % 41) - 20], y);
        if (product) x = [clamp(product[0] + pick([0, 0, 1])), product[1]];
      }
      // The other operand of a split of 2^53, or one step to either side of it.
      if ((op === 'add' || op === 'subtract') && next() % 4 === 0) {
        const rest = 2 ** 53 - Math.abs(y[0]) + (next() % 3) - 1;
        x = [clamp(pick([1, -1]) * rest), x[1]];
      }
      counts[check(op, x, y) ? 'exact' : 'refused']++;
    }
    // Both sides of the bounds are covered, so neither branch passes unseen.
    expect(counts.exact).toBeGreaterThan(2000);
    expect(counts.refused).toBeGreaterThan(2000);
  });

  it.each([
    // The last sum below 2^53, and the first at it.
    ['add', [2 ** 52, 0], [2 ** 52 - 1, 0], [MAX_SAFE, 0]],
    ['add', [2 ** 52, 0], [2 ** 52, 0], undefined],
    // 2^53 + 1 rounds to 2^53.
    ['add', [MAX_SAFE, 0], [2, 0], undefined],
    ['subtract', [-(2 ** 52), 0], [2 ** 52 - 1, 0], [-MAX_SAFE, 0]],
    ['subtract', [-(2 ** 52), 0], [2 ** 52, 0], undefined],
    // 28059810762433 · 321 = 2^53 + 1, which a float rounds to 2^53 before subtracting.
    ['multiply', [28059810762433, 1], [321, 3], [9007199254740990, 84179432287620]],
    ['multiply', [2 ** 26, 2 ** 26], [2 ** 26, -(2 ** 26)], undefined],
    ['multiply', [2 ** 26, 2 ** 26], [2 ** 26, 2 ** 26 - 1], [2 ** 26, 2 ** 53 - 2 ** 26]],
    ['multiply', [0.5, 0], [0.5, 1.5], [0.25, 0.75]],
    ['divide', [-0, 0], [-1, -0], [0, 0]],
    ['divide', [MAX_SAFE, 0], [2, 0], [4503599627370495.5, 0]],
    // Its float quotient 1501199875790165 + 1/6 is not whole either.
    ['divide', [MAX_SAFE, 0], [6, 0], undefined],
    // (-15 − 3i)(-9 + 67108862i): the numerator, −15·|y|², passes 2^53 and rounds.
    ['divide', [201326721, -1006632903], [-9, 67108862], [-15, -3]],
    ['divide', [1, 1], [1, -1], [0, 1]],
    ['divide', [1, 1], [2, 0], [0.5, 0.5]],
  ] as const)('%s (%s) (%s) is %s', (op, x, y, result) => {
    expect(computed(op, x, y)).toEqual(result);
  });

  it('divides by zero as undefined, whichever parts are zero', () => {
    for (const [x, y] of [
      [new ComplexType(1, 0), new ComplexType(0, 0)],
      [new ComplexType(0, 0), new ComplexType(-0, 0)],
    ] as const) {
      expect(() => math.divide(x, y)).toThrow('Complex division by zero');
    }
    expect(failure('(1+i)/(0+0i)').reason).toBe('undefined_result');
  });
});

describe('complex determinants past the exact elimination size', () => {
  it.each([
    // i^40 = 1 and (1+i)^40 = (2i)^20 = 2^20.
    ['det(identity(40)*i)', '1'],
    ['det(identity(40)*(1+i))', '1048576'],
    // det(D·i) = det(D)·i^n: i on the diagonal and i above it has determinant i^41 = i.
    ['det(matrixFromFunction([41, 41], f(k) = (k[1] == k[2] or k[1] + 1 == k[2]) ? i : 0i))', 'i'],
    // (i/2)^2 · i^38 = −1/4 · −1.
    ['det(diag(concat([i/2, i/2], ones(38)*i)))*4', '1'],
  ])('%s → %s', (expression, expectedResult) => {
    expect(evaluate(expression).result).toBe(expectedResult);
  });

  it('refuses a step that no float pair holds', () => {
    // (3+i)^34 has parts of 17 digits.
    expect(failure('det(identity(34)*(3+i))').reason).toBe('fraction_unsupported');
  });
});

it('runs a product of small integers in under half the time of one that needs exact integers', () => {
  const cpuMs = (x: Complex, y: Complex) => {
    let least = Number.POSITIVE_INFINITY;
    for (let round = 0; round < 5; round++) {
      const started = process.threadCpuUsage();
      for (let i = 0; i < 20_000; i++) math.multiply(x, y);
      const used = process.threadCpuUsage(started);
      least = Math.min(least, (used.user + used.system) / 1000);
    }
    return least;
  };
  const halves = cpuMs(new ComplexType(1.5, 2), new ComplexType(3, -4.5));
  const integers = cpuMs(new ComplexType(15, 2), new ComplexType(3, -45));
  expect(integers).toBeLessThan(halves / 2);
});
