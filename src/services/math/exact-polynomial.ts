/**
 * @fileoverview Exact `polynomialRoot` under numericType "Fraction": the distinct roots
 * of a polynomial of degree 1 to 3, all rational (or complex with exact float parts),
 * or a refusal. The coefficients are scaled to Gaussian integers, which leaves the
 * roots as they are. Roots come in the order math.js's formulas give them.
 * @module services/math/exact-polynomial
 */

import {
  type Complex,
  type Fraction,
  isBigNumber,
  isComplex,
  isFraction,
  type MathJsInstance,
} from 'mathjs';
import {
  binaryScale,
  complexRationals,
  exactPart,
  type Gaussian,
  isVerifiedComplex,
  type Provenance,
  provenanceOf,
  scaled,
} from './complex-rational.js';
import { absolute, bitLength, exactIntegerRoot } from './exact-integers.js';
import { lcm } from './exact-matrix.js';
import { exactScalars } from './exact-scalar.js';
import { FractionResultError } from './fraction-failure.js';
import type { ComplexClass, FractionClass, Typed, TypedFunction } from './mathjs-internals.js';

/** A root as a quotient of Gaussian integers. */
type Quotient = readonly [n: Gaussian, d: Gaussian];

const times = ([a, b]: Gaussian, [c, d]: Gaussian): Gaussian => [a * c - b * d, a * d + b * c];
const plus = ([a, b]: Gaussian, [c, d]: Gaussian): Gaussian => [a + c, b + d];
const multiple = (k: bigint, [a, b]: Gaussian): Gaussian => [k * a, k * b];
const isZero = ([a, b]: Gaussian): boolean => a === 0n && b === 0n;

const ONE: Gaussian = [1n, 0n];

function irrationalRoot(): never {
  throw new FractionResultError('fraction_unsupported', 'polynomialRoot has an irrational root.');
}

/**
 * The `polynomialRoot` a Fraction instance installs. Call it before the checked complex
 * arithmetic is imported, so math.js's own function keeps its float arithmetic: it
 * takes the floats no Fraction equals, and approximates the roots of a cubic with
 * complex coefficients.
 */
export function exactPolynomialRoot(math: MathJsInstance): MathJsInstance['polynomialRoot'] {
  const floatRoots = math.polynomialRoot as unknown as TypedFunction;
  const ComplexType = (math as unknown as { Complex: ComplexClass }).Complex;
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const { roundedValue, verified } = complexRationals(math);
  const { ofFloat, ofReal } = exactScalars(math);

  /** A coefficient as a Gaussian integer over a denominator, if it has an exact value. */
  const readCoefficient = (x: unknown): [value: Gaussian, d: bigint] | undefined => {
    if (isComplex(x) || isBigNumber(x)) {
      const [re, im] = isComplex(x) ? [x.re, x.im] : [exactPart(x), 0];
      const d = binaryScale(re, im);
      return [[scaled(re, d), scaled(im, d)], d];
    }
    const value = ofReal(x);
    return value && [[value[0], 0n], value[1]];
  };
  /** Float approximations of the roots of a cubic with complex coefficients. */
  const approximate = (coefficients: readonly Gaussian[]): Complex[] => {
    const roots = floatRoots(
      ...coefficients.map(([re, im]) => new ComplexType(Number(re), Number(im))),
    ) as (Complex | number)[];
    return roots.map((root) => (isComplex(root) ? root : new ComplexType(root, 0)));
  };
  /**
   * The roots as values. When all are real, or one is a Fraction, a whole real root is a
   * number, which divides, compares, and adds as in number mode. Beside other roots that
   * are not real it is a Complex, the type math.js gives it, unless `asNumbers` says
   * otherwise. A root that is not whole keeps the `provenance` of the coefficients.
   */
  const settle = (
    roots: readonly Quotient[],
    asNumbers: boolean,
    provenance: Provenance,
  ): unknown[] => {
    const values = roots.map(([n, [c, d]]): [re: Fraction, im: Fraction] => {
      const [re, im] = times(n, [c, -d]);
      const square = c * c + d * d;
      return [new FractionType(re, square), new FractionType(im, square)];
    });
    const isWhole = (x: Fraction) => x.d === 1n && Number.isSafeInteger(Number(x.n));
    const isReal = ([, im]: readonly [Fraction, Fraction]) => im.n === 0n;
    const numbers =
      asNumbers ||
      values.every(isReal) ||
      values.some((value) => isReal(value) && !isWhole(value[0]));
    return values.map(([re, im]) => {
      if (im.n !== 0n) return verified(exactPart(re), exactPart(im), provenance);
      if (!isWhole(re)) return provenance === 'exact' ? re : roundedValue(re.s * re.n, re.d);
      return numbers ? re.valueOf() : verified(re.valueOf(), 0);
    });
  };

  const polynomialRoot = (constant: unknown, rest: readonly unknown[]): unknown => {
    const given = [constant, ...rest];
    const read = given.map(readCoefficient);
    if (read.some((coefficient) => coefficient === undefined)) {
      const roots = floatRoots(...given) as unknown[];
      if (
        roots.some(
          (root) =>
            (typeof root === 'number' && ofFloat(root) !== undefined) ||
            (isComplex(root) &&
              (isVerifiedComplex(root) ||
                (ofFloat(root.re) !== undefined && ofFloat(root.im) !== undefined))),
        )
      ) {
        throw new FractionResultError(
          'fraction_unsupported',
          'polynomialRoot rounded a float root to an exact-looking value.',
        );
      }
      return roots;
    }
    const exact = read as [Gaussian, bigint][];
    while (exact.length > 0 && isZero((exact.at(-1) as [Gaussian, bigint])[0])) exact.pop();
    const listed = () => given.map((x) => (isFraction(x) ? x.toFraction() : String(x))).join(', ');
    if (exact.length < 2) {
      throw new RangeError(
        `Polynomial [${listed()}] must have a non-zero non-constant coefficient`,
      );
    }
    if (exact.length > 4) {
      throw new RangeError(
        `only implemented for cubic or lower-order polynomials, not ${listed()}`,
      );
    }
    const scale = exact.reduce((product, [, d]) => lcm(product, d), 1n);
    const [d, c, b, a] = exact.map(([value, own]) => multiple(scale / own, value)) as [
      Gaussian,
      Gaussian,
      Gaussian?,
      Gaussian?,
    ];
    const plain = given.every((x) => typeof x === 'number' || typeof x === 'bigint');
    const provenance = provenanceOf(...given.filter(isComplex));
    if (!b) return settle([[multiple(-1n, d), c]], plain, provenance);
    if (!a) return settle(quadraticRoots(d, c, b), plain, provenance);
    const roots = cubicRoots([d, c, b, a], approximate);
    // math.js turns the real ones of three distinct roots into numbers.
    return settle(roots, plain || roots.length === 3, provenance);
  };
  const scalar = 'number | bigint | Complex | Fraction | BigNumber';
  return (math.typed as unknown as Typed)('polynomialRoot', {
    [`${scalar}, ...${scalar}`]: polynomialRoot,
  }) as unknown as MathJsInstance['polynomialRoot'];
}

/** The distinct roots of `a·x² + b·x + c`, the one with the principal root of the discriminant first. */
function quadraticRoots(c: Gaussian, b: Gaussian, a: Gaussian): Quotient[] {
  const discriminant = plus(times(b, b), multiple(-4n, times(a, c)));
  const root = gaussianRoot(discriminant) ?? irrationalRoot();
  const signs = isZero(root) ? [1n] : [1n, -1n];
  return signs.map((sign) => [plus(multiple(sign, root), multiple(-1n, b)), multiple(2n, a)]);
}

/**
 * The distinct roots of `a·x³ + b·x² + c·x + d`. With z = 3a·x + b it becomes
 * z³ − 3Δ₀z + Δ₁, whose rational roots are all integers.
 */
function cubicRoots(
  coefficients: [d: Gaussian, c: Gaussian, b: Gaussian, a: Gaussian],
  approximate: (coefficients: readonly Gaussian[]) => Complex[],
): Quotient[] {
  const [d, c, b, a] = coefficients;
  const square = times(b, b);
  const ac = times(a, c);
  const delta0 = plus(square, multiple(-3n, ac));
  const delta1 = plus(
    times(b, plus(multiple(2n, square), multiple(-9n, ac))),
    multiple(27n, times(times(a, a), d)),
  );
  const denominator = multiple(3n, a);
  /** x for z = n / m. */
  const root = (n: Gaussian, m: Gaussian = ONE): Quotient => [
    plus(n, multiple(-1n, times(b, m))),
    times(denominator, m),
  ];
  if (isZero(delta0) && isZero(delta1)) return [root([0n, 0n])];
  const cube = times(times(delta0, delta0), delta0);
  if (isZero(plus(times(delta1, delta1), multiple(-4n, cube)))) {
    // The double root z = Δ₁ / 2Δ₀, after the simple one, −2z.
    return [root(multiple(-1n, delta1), delta0), root(delta1, multiple(2n, delta0))];
  }
  if (coefficients.every(([, im]) => im === 0n)) {
    return distinctRealCubicRoots(delta0[0], delta1[0]).map((z) => root(z));
  }
  const approximations = approximate(coefficients).flatMap((x): Gaussian[] => {
    const [re, im] = [Number(denominator[0]), Number(denominator[1])];
    const z = [re * x.re - im * x.im + Number(b[0]), re * x.im + im * x.re + Number(b[1])];
    // Nearly equal roots can make math.js divide by zero.
    if (!z.every(Number.isFinite)) return [];
    return [z.map((part) => BigInt(Math.round(part))) as [bigint, bigint]];
  });
  return distinctCubicRoots(delta0, delta1, approximations).map((z) => root(z));
}

/** The square of the distance between two Gaussian integers. */
function squaredDistance([a, b]: Gaussian, [c, d]: Gaussian): bigint {
  return (a - c) ** 2n + (b - d) ** 2n;
}

/** The Gaussian integer nearest to `n / d`. */
function roundedQuotient(n: Gaussian, [c, d]: Gaussian): Gaussian {
  const square = 2n * (c * c + d * d);
  const [re, im] = times(n, [c, -d]);
  const nearest = (x: bigint) => {
    const doubled = 2n * x + square / 2n;
    return doubled / square - (doubled % square < 0n ? 1n : 0n);
  };
  return [nearest(re), nearest(im)];
}

/**
 * A point farther out than every root of z³ + pz + q (Fujiwara's bound), from which
 * Newton's iteration comes in when no float approximation leads to a root.
 */
function beyondRoots(p: Gaussian, q: Gaussian): Gaussian {
  const bits = ([a, b]: Gaussian) => bitLength(absolute(a) + absolute(b));
  const bound = 2n << BigInt(Math.ceil(Math.max(bits(p) / 2, bits(q) / 3)));
  return [bound, bound / 2n];
}

/** Most Newton steps toward one root; a float approximation takes a few. */
const MAX_NEWTON_STEPS = 200;

/**
 * The three distinct roots of z³ − 3Δ₀z + Δ₁ with Gaussian integer coefficients, each in
 * the place of its float approximation. There are fewer than three of those when math.js
 * takes close roots for the same one; the roots without one come last. Newton's iteration
 * over integers takes an approximation to a root; dividing that one out leaves a quadratic
 * for the other two, which floats may not tell apart.
 */
function distinctCubicRoots(
  delta0: Gaussian,
  delta1: Gaussian,
  approximations: readonly Gaussian[],
): Gaussian[] {
  const linear = multiple(-3n, delta0);
  const wholeRoot = (start: Gaussian): Gaussian | undefined => {
    let z = start;
    for (let step = 0; step < MAX_NEWTON_STEPS; step++) {
      const square = times(z, z);
      const value = plus(times(z, plus(square, linear)), delta1);
      if (isZero(value)) return z;
      const slope = plus(multiple(3n, square), linear);
      const change = isZero(slope) ? slope : roundedQuotient(value, slope);
      if (isZero(change)) return undefined;
      z = plus(z, multiple(-1n, change));
    }
    return undefined;
  };
  let first: Gaussian | undefined;
  for (const start of [...approximations, beyondRoots(linear, delta1)]) first ??= wholeRoot(start);
  const z = first ?? irrationalRoot();
  // The others solve w² + zw + (z² − 3Δ₀) = 0.
  const discriminant = plus(multiple(12n, delta0), multiple(-3n, times(z, z)));
  const difference = gaussianRoot(discriminant) ?? irrationalRoot();
  const left = [z];
  for (const sign of [1n, -1n]) {
    const [re, im] = plus(multiple(sign, difference), multiple(-1n, z));
    left.push([re / 2n, im / 2n]);
  }
  const approximated = approximations.map((near) => {
    const nearest = left.reduce((a, b) =>
      squaredDistance(b, near) < squaredDistance(a, near) ? b : a,
    );
    left.splice(left.indexOf(nearest), 1);
    return nearest;
  });
  return [...approximated, ...left];
}

/**
 * The three distinct roots of z³ − 3Δ₀z + Δ₁ with integer coefficients. The root w of
 * w³ − 3Δ₀w = |Δ₁| that is positive lies beyond the real part of the other two, so when
 * it is irrational the polynomial has an irrational root; otherwise dividing it out
 * leaves a quadratic. math.js takes the cube roots of one number in turn, which gives
 * the least, the largest, then the middle of three real roots, and puts a complex pair
 * after a real root, or around it when Δ₀ > 0 > Δ₁.
 */
function distinctRealCubicRoots(delta0: bigint, delta1: bigint): Gaussian[] {
  const magnitude = positiveRoot(delta0, delta1 < 0n ? -delta1 : delta1) ?? irrationalRoot();
  const z = delta1 > 0n ? -magnitude : magnitude;
  const [re, im] = gaussianRoot([12n * delta0 - 3n * z * z, 0n]) ?? irrationalRoot();
  if (im === 0n) {
    const [least, middle, largest] = [z, (re - z) / 2n, (-re - z) / 2n].sort((x, y) =>
      x < y ? -1 : 1,
    ) as [bigint, bigint, bigint];
    return [
      [least, 0n],
      [largest, 0n],
      [middle, 0n],
    ];
  }
  const above: Gaussian = [-z / 2n, im / 2n];
  const below: Gaussian = [-z / 2n, -im / 2n];
  return delta0 > 0n && delta1 < 0n ? [above, [z, 0n], below] : [[z, 0n], below, above];
}

/**
 * The positive root w of w³ − 3Δ₀w − s, for s ≥ 0, when it is an integer (0 for s = 0),
 * else `undefined`. Newton's iteration descends to it from above, where the cubic is
 * convex. The other two roots are no nearer, so once a step is below 1 the root is less
 * than 3 away.
 */
function positiveRoot(delta0: bigint, s: bigint): bigint | undefined {
  if (s === 0n) return 0n;
  const linear = 3n * delta0;
  const value = (w: bigint) => w * (w * w - linear) - s;
  const bits = (x: bigint) => (x === 0n ? 0 : bitLength(x));
  // No root exceeds twice the larger of √|3Δ₀| and ∛s.
  let w = 2n ** BigInt(1 + Math.max(Math.ceil(bits(absolute(linear)) / 2), Math.ceil(bits(s) / 3)));
  for (;;) {
    const step = value(w) / (3n * w * w - linear);
    if (step === 0n) break;
    w -= step;
  }
  return [w, w - 1n, w - 2n].find((candidate) => value(candidate) === 0n);
}

/** The principal square root of a Gaussian integer, when it is one. */
function gaussianRoot([re, im]: Gaussian): Gaussian | undefined {
  const modulus = exactIntegerRoot(re * re + im * im, 2n);
  // (u + vi)² has modulus u² + v² and real part u² − v².
  if (modulus === undefined || (modulus + re) % 2n !== 0n) return undefined;
  const u = exactIntegerRoot((modulus + re) / 2n, 2n);
  const v = exactIntegerRoot((modulus - re) / 2n, 2n);
  if (u === undefined || v === undefined) return undefined;
  return [u, im < 0n ? -v : v];
}
