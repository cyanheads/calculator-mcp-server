/**
 * @fileoverview Exact powers and roots of a Complex whose parts are 64-bit floats.
 * Every such part is an integer over a power of two, so the arithmetic runs over
 * those integers and never rounds.
 * @module services/math/dyadic-power
 */

import type { Complex } from 'mathjs';
import { binaryScale, inexactComplex, isVerifiedComplex, scaled } from './complex-rational.js';
import { bitLength } from './exact-integers.js';

/** The complex number (re + im·i) / 2^shift in lowest terms: `re` or `im` is odd unless `shift` is 0. */
export interface DyadicComplex {
  readonly im: bigint;
  readonly re: bigint;
  readonly shift: bigint;
}

/** Every finite 64-bit float is a multiple of 2^-1074. */
const FLOAT_SHIFT = 1074n;

/** Bound on log2 |z|² for safe parts, each below 2^53: |z|² < 2 · 2^106. */
const SAFE_NORM_BITS = 107n;

/** Exponent of the largest power of two that divides a non-zero integer. */
function trailingZeros(n: bigint): bigint {
  return BigInt(bitLength(n & -n) - 1);
}

function lowestTerms(re: bigint, im: bigint, shift: bigint): DyadicComplex {
  if (re === 0n && im === 0n) return { re, im, shift: 0n };
  const twos = trailingZeros(re | im);
  const cut = twos < shift ? twos : shift;
  return { re: re >> cut, im: im >> cut, shift: shift - cut };
}

/** A Complex's exact value, or `undefined` when its float parts are not proved exact. */
export function dyadicOf(z: Complex): DyadicComplex | undefined {
  if (!isVerifiedComplex(z)) return undefined;
  // The least scale that makes both parts integers, so the terms are lowest.
  const scale = binaryScale(z.re, z.im);
  return { re: scaled(z.re, scale), im: scaled(z.im, scale), shift: trailingZeros(scale) };
}

/** The value as two safe 64-bit floats that equal it, when such a pair exists. */
export function floatPair(z: DyadicComplex): [re: number, im: number] | undefined {
  const unit = 2 ** -Number(z.shift);
  const scale = 1n << z.shift;
  const part = (n: bigint) => {
    const value = Number(n) * unit;
    // Rounding drops low bits only, so scale still clears the value's denominator.
    const exact = Math.abs(value) <= Number.MAX_SAFE_INTEGER && scaled(value, scale) === n;
    return exact ? value : undefined;
  };
  const re = part(z.re);
  const im = part(z.im);
  return re === undefined || im === undefined ? undefined : [re, im];
}

/**
 * `z ^ k` for an integer `k`, or `undefined` when no pair of safe 64-bit floats
 * holds it, decided before anything is multiplied out. The integers it does
 * multiply stay within a few thousand bits, whatever `k` is:
 *
 * - A unit's powers (±1, ±i) cycle with period 4.
 * - 1/z = 2^shift · conj(re + im·i) / (re² + im²) is dyadic only when re² + im² is a
 *   power of two: an odd prime in it would have to divide both parts twice over.
 * - 1 + i, whose square is 2i, divides z's denominator at least 2·shift − 1 times,
 *   so it divides that of z^k k times as often; a float's takes it 2·1074 times.
 * - |z^k|² grows with k once |z|² reaches 2, and log2 |z^k|² must stay below
 *   {@link SAFE_NORM_BITS}. For 1 < |z|² < 2 the shift is positive, and the bound
 *   above applies.
 *
 * A zero base has no negative power.
 */
export function dyadicPower(z: DyadicComplex, k: bigint): DyadicComplex | undefined {
  const { re: a, im: b, shift } = z;
  const norm = a * a + b * b;
  if (norm === 0n) return k > 0n ? z : undefined;
  if (k < 0n) {
    if ((norm & (norm - 1n)) !== 0n) return undefined;
    return dyadicPower(lowestTerms(a << shift, -b << shift, trailingZeros(norm)), -k);
  }
  let exponent = k;
  if (norm === 1n && shift === 0n) exponent = k % 4n;
  else if (
    k * (2n * shift - 1n) > 2n * FLOAT_SHIFT ||
    k * (BigInt(bitLength(norm) - 1) - 2n * shift) >= SAFE_NORM_BITS
  ) {
    return undefined;
  }
  let [re, im] = [1n, 0n];
  let [x, y] = [a, b];
  for (let rest = exponent; rest > 0n; rest >>= 1n) {
    if (rest & 1n) [re, im] = [re * x - im * y, re * y + im * x];
    [x, y] = [x * x - y * y, 2n * x * y];
  }
  return lowestTerms(re, im, shift * exponent);
}

/**
 * The `degree`-th root of `exact` that a float `approximation` stands for, when a
 * dyadic number is that root, else `undefined`. A root of a number over 2^shift has
 * its own denominator within 2^⌈shift/degree⌉, so the candidate is the nearest
 * multiple of that, kept only when its power is `exact` again. A root that a float
 * pair holds lies well within rounding distance of its approximation, and any other
 * candidate fails the check, so the root kept is the one math.js approximated. A
 * value so small that math.js's |z| underflows has no finite approximation, and fails.
 */
export function dyadicRoot(
  approximation: Complex,
  exact: DyadicComplex,
  degree: bigint,
): DyadicComplex | undefined {
  const shift = (exact.shift + degree - 1n) / degree;
  const nearest = (part: number) => {
    const multiple = Math.round(part * 2 ** Number(shift));
    return Number.isFinite(multiple) ? BigInt(multiple) : inexactComplex();
  };
  const root = lowestTerms(nearest(approximation.re), nearest(approximation.im), shift);
  const power = dyadicPower(root, degree);
  const same = power?.re === exact.re && power.im === exact.im && power.shift === exact.shift;
  return same ? root : undefined;
}
