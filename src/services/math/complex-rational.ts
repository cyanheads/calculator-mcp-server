/**
 * @fileoverview Exact values of a Complex under numericType "Fraction", which holds
 * one as two 64-bit floats: which float pairs are proved exact, how a rational part
 * becomes a float, and complex rationals held exactly beside a Complex.
 * @module services/math/complex-rational
 */

import { type Complex, type Fraction, isBigNumber, isFraction, type MathJsInstance } from 'mathjs';
import { bitLength, exactIntegerRoot, integerRootFloor } from './exact-integers.js';
import { FractionResultError } from './fraction-failure.js';
import type { ComplexClass, FractionClass } from './mathjs-internals.js';

/** A complex number with integer parts, as `[re, im]`. */
export type Gaussian = readonly [re: bigint, im: bigint];

export function inexactComplex(): never {
  throw new FractionResultError(
    'fraction_unsupported',
    'A complex component or magnitude lost precision.',
  );
}

/**
 * What a verified float part stands for: its own `exact` value, or a value that a
 * `rounded` float went into, such as `pi`, which exact arithmetic brings no closer.
 */
export type Provenance = 'exact' | 'rounded';

/**
 * Complex values with a non-integer part that came out of checked arithmetic, e.g.
 * i / 2 or i·pi. Membership is by object, so {@link carryExactness} passes it on to copies.
 */
const verifiedParts = new WeakMap<Complex, Provenance>();

const hasIntegerParts = (z: Complex): boolean =>
  Number.isSafeInteger(z.re) && Number.isSafeInteger(z.im);

/** Non-integer parts are only allowed between operations that verified them. */
export function isVerifiedComplex(z: Complex): boolean {
  return hasIntegerParts(z) || verifiedParts.has(z);
}

/** Whether a Complex's float parts are its value, with no rounded float behind them. */
export function isExactComplex(z: Complex): boolean {
  return hasIntegerParts(z) || verifiedParts.get(z) === 'exact';
}

/** The provenance of a value computed from these. */
export function provenanceOf(...values: Complex[]): Provenance {
  return values.every(isExactComplex) ? 'exact' : 'rounded';
}

/** Smallest binary scale that makes each component integral, including subnormals. */
export function binaryScale(...parts: number[]): bigint {
  let scale = 1n;
  for (let value of parts) {
    if (!(Math.abs(value) <= Number.MAX_SAFE_INTEGER)) inexactComplex();
    let denominator = 1n;
    while (!Number.isInteger(value)) {
      value *= 2;
      denominator *= 2n;
    }
    if (denominator > scale) scale = denominator;
  }
  return scale;
}

/** Exact numerator of a binary float whose denominator divides scale. */
export function scaled(value: number, scale: bigint): bigint {
  if (Number.isInteger(value)) return BigInt(value) * scale;
  while (!Number.isInteger(value)) {
    value *= 2;
    scale /= 2n;
  }
  return BigInt(value) * scale;
}

/**
 * `n / d` for `d > 0` as the 64-bit float equal to it, when one is: checked by
 * cross multiplication, including when the nearest float looks integral.
 */
export function exactFloat(n: bigint, d: bigint): number | undefined {
  const value = Number(n) / Number(d);
  if (Math.abs(value) <= Number.MAX_SAFE_INTEGER) {
    const scale = binaryScale(value);
    if (scaled(value, scale) * d === n * scale) return value;
  }
  // Past 2^53 a conversion rounds, and the quotient can miss the float that n / d is.
  // Such a float's denominator is a power of two, so d's odd part must divide n,
  // and what is left converts exactly.
  const odd = d / (d & -d);
  return odd > 1n && n % odd === 0n ? exactFloat(n / odd, d / odd) : undefined;
}

/** `n / d` as an exact float, or a failure: division by zero or a value no float holds. */
export function checkedPart(n: bigint, d: bigint): number {
  if (!d) throw new FractionResultError('undefined_result', 'Complex division by zero.');
  return exactFloat(n, d) ?? inexactComplex();
}

/**
 * `|z|` as an exact `n / d`, or a failure when it is irrational: a nearby perfect
 * square can fool even a correctly rounded hypot.
 */
export function complexMagnitude(z: Complex): [n: bigint, d: bigint] {
  const scale = binaryScale(z.re, z.im);
  const root = exactIntegerRoot(scaled(z.re, scale) ** 2n + scaled(z.im, scale) ** 2n, 2n);
  return [root ?? inexactComplex(), scale];
}

/** The exact float value of a real scalar as a Complex part; fails when no safe float equals it. */
export function exactPart(x: unknown): number {
  if (isFraction(x)) return checkedPart(x.s * x.n, x.d);
  if (isBigNumber(x)) {
    const value = x.toNumber();
    const scale = binaryScale(value);
    // Decimal's comparison accepts a string without rounding to configured precision.
    const places = BigInt(bitLength(scale) - 1);
    if (!x.eq(`${scaled(value, scale) * 5n ** places}e-${places}`)) inexactComplex();
    return value;
  }
  if (typeof x !== 'number' || !Number.isSafeInteger(x)) inexactComplex();
  return x;
}

// --- Complex rationals held exactly ---

/** A complex number with exact rational parts. */
export interface ComplexRational {
  readonly im: Fraction;
  readonly re: Fraction;
}

/**
 * The exact value of each held Complex, whose float parts only approximate it and
 * are never read. Only the linear-algebra functions that eliminate over complex
 * rationals create held values (see {@link installExactElimination}), and each
 * settles its result to plain float parts before returning, so none outlives the
 * call. Inside one, arithmetic with a held operand reads its parts here and holds
 * its own result.
 */
export const heldParts = new WeakMap<Complex, ComplexRational>();

/** Relative precision, in bits, of a magnitude the ranking `abs` rounds (see `rank`). */
const RANKING_BITS = 64n;

const negate = (x: ComplexRational): ComplexRational => ({ re: x.re.neg(), im: x.im.neg() });

/** The complex.js methods that return a new Complex of the same or negated parts, each with its exact counterpart. */
const COPYING_METHODS: Record<string, (x: ComplexRational) => ComplexRational> = {
  clone: (x) => x,
  neg: negate,
  conjugate: (x) => ({ re: x.re, im: x.im.neg() }),
};

/** Complex classes {@link carryExactness} has wrapped. */
const carrying = new WeakSet<ComplexClass>();

/**
 * Make a copy as exact as its original: `clone`, `neg`, and `conjugate` return a new
 * object, and a float's sign bit does not change how exactly it holds a value, so the
 * copy of a verified Complex is verified and the copy of a held one is held. math.js
 * copies through these methods everywhere: `clone`, `conj`, `unaryMinus`,
 * `transpose`, `concat`, `matrix`, an indexed read, a `Unit`, and so on.
 *
 * complex.js exports one class, which the math.js instances of every numeric type
 * share. So the wrappers change no value, only pass on what this module recorded
 * about the original, and each class is wrapped once.
 */
export function carryExactness(ComplexType: ComplexClass): void {
  if (carrying.has(ComplexType)) return;
  carrying.add(ComplexType);
  const prototype = ComplexType.prototype as Record<string, (this: Complex) => Complex>;
  for (const [method, exactly] of Object.entries(COPYING_METHODS)) {
    const original = prototype[method] as (this: Complex) => Complex;
    prototype[method] = function (this: Complex) {
      const copy = original.call(this);
      const provenance = verifiedParts.get(this);
      if (provenance) verifiedParts.set(copy, provenance);
      const held = heldParts.get(this);
      if (held) heldParts.set(copy, exactly(held));
      return copy;
    };
  }
}

/** Exact complex-rational arithmetic over one Fraction instance's number types. */
export function complexRationals(math: MathJsInstance) {
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const ComplexType = (math as unknown as { Complex: ComplexClass }).Complex;
  const zero = new FractionType(0n);
  const fromFloat = (value: number): Fraction => {
    const scale = binaryScale(value);
    return new FractionType(scaled(value, scale), scale);
  };
  const toFloat = (x: Fraction): number => exactFloat(x.s * x.n, x.d) ?? inexactComplex();
  /** A Complex whose float parts are what exact arithmetic gave; non-integer parts are recorded as verified. */
  const verified = (re: number, im: number, provenance: Provenance = 'exact'): Complex => {
    const z = new ComplexType(re, im);
    if (!Number.isInteger(re) || !Number.isInteger(im)) verifiedParts.set(z, provenance);
    return z;
  };
  /** A Complex's exact value: its held parts, or its float parts read exactly. */
  const rational = (z: Complex): ComplexRational =>
    heldParts.get(z) ?? { re: fromFloat(z.re), im: fromFloat(z.im) };
  const hold = (value: ComplexRational): Complex => {
    const z = new ComplexType(value.re.valueOf(), value.im.valueOf());
    heldParts.set(z, value);
    return z;
  };
  /**
   * `n / d` for `d > 0` as the number it is when that is a safe integer, and otherwise
   * as a Fraction, since a number such as 0.5 reads as a rounded one.
   */
  const realValue = (n: bigint, d: bigint): number | Fraction => {
    const value = new FractionType(n, d);
    return value.d === 1n ? (exactFloat(value.s * value.n, 1n) ?? value) : value;
  };
  /**
   * `n / d`, computed from a rounded float, as the nearest number: a rounded value, which
   * fails as a result. One that would round to an integer fails here, since an integer
   * reads as exact.
   */
  const roundedValue = (n: bigint, d: bigint): number => {
    const exactly = exactFloat(n, d);
    if (exactly !== undefined) return exactly;
    const nearest = new FractionType(n, d).valueOf();
    if (!Number.isSafeInteger(nearest)) return nearest;
    throw new FractionResultError('fraction_unsupported', 'A rounded value reads as exact.');
  };
  /** A part of a Complex as an exact real value, or the float it is when nothing proved it exact. */
  const part = (z: Complex, x: number): number | Fraction => {
    if (Number.isSafeInteger(x) || !isExactComplex(z)) return x;
    const scale = binaryScale(x);
    return realValue(scaled(x, scale), scale);
  };
  type Operation = (x: ComplexRational, y: ComplexRational) => ComplexRational;
  const operations: Record<'add' | 'subtract' | 'multiply' | 'divide', Operation> = {
    add: (x, y) => ({ re: x.re.add(y.re), im: x.im.add(y.im) }),
    subtract: (x, y) => ({ re: x.re.sub(y.re), im: x.im.sub(y.im) }),
    multiply: (x, y) => ({
      re: x.re.mul(y.re).sub(x.im.mul(y.im)),
      im: x.re.mul(y.im).add(x.im.mul(y.re)),
    }),
    divide: (x, y) => {
      const norm = y.re.mul(y.re).add(y.im.mul(y.im));
      if (norm.n === 0n) {
        throw new FractionResultError('undefined_result', 'Complex division by zero.');
      }
      return {
        re: x.re.mul(y.re).add(x.im.mul(y.im)).div(norm),
        im: x.im.mul(y.re).sub(x.re.mul(y.im)).div(norm),
      };
    },
  };
  return {
    verified,
    rational,
    realValue,
    roundedValue,
    re: (z: Complex) => part(z, z.re),
    im: (z: Complex) => part(z, z.im),
    /** `|z|`, or a failure when it is irrational. */
    magnitude: (z: Complex) =>
      (isExactComplex(z) ? realValue : checkedPart)(...complexMagnitude(z)),
    hold,
    operations,
    real: (x: Fraction): ComplexRational => ({ re: x, im: zero }),
    /** A float read exactly, as the complex arithmetic reads a Complex part. */
    float: (x: number): ComplexRational => ({ re: fromFloat(x), im: zero }),
    negate,
    isZero: (x: ComplexRational) => x.re.n === 0n && x.im.n === 0n,
    equals: (x: ComplexRational, y: ComplexRational) => x.re.equals(y.re) && x.im.equals(y.im),
    /** A held value as a Complex with exact float parts; fails when no float pair holds it. */
    settle: (z: Complex, provenance?: Provenance): Complex => {
      const value = heldParts.get(z);
      return value ? verified(toFloat(value.re), toFloat(value.im), provenance) : z;
    },
    /**
     * A stand-in for `|z|` that orders magnitudes, for math.js code that compares
     * them (see {@link installExactElimination}): the exact magnitude when it is
     * rational — a number when a float holds it, so a zero is the number 0 — and
     * otherwise the magnitude rounded down, by less than 2^-64 of its value, to a
     * Fraction, so magnitudes more than a factor 1 + 2^-63 apart compare as they
     * would exactly.
     */
    rank: (z: Complex): number | Fraction => {
      const { re, im } = rational(z);
      const square = re.mul(re).add(im.mul(im));
      // |z| = √(n·d) / d for |z|² = n/d.
      const product = square.n * square.d;
      const root = exactIntegerRoot(product, 2n);
      if (root !== undefined) return exactFloat(root, square.d) ?? new FractionType(root, square.d);
      // √(product · 4^k) ≥ 2^k, so its floor is less than 2^-k of its value below it.
      const shifted = product << (2n * RANKING_BITS);
      const floor = integerRootFloor(shifted, 2n, bitLength(shifted));
      return new FractionType(floor, square.d << RANKING_BITS);
    },
  };
}

export type ComplexRationals = ReturnType<typeof complexRationals>;
