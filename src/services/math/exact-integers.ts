/**
 * @fileoverview BigInt helpers for the exact numericType "Fraction" functions:
 * absolute values, dot products, products over a balanced tree, bit lengths, and
 * integer roots.
 * @module services/math/exact-integers
 */

import { checkEvaluationDeadline } from './evaluation-deadline.js';

export const absolute = (x: bigint): bigint => (x < 0n ? -x : x);

/** `Σ x[i] · y[i]` over the length of `x`; a zero in `x` multiplies nothing. */
export function dot(x: readonly bigint[], y: readonly bigint[]): bigint {
  let sum = 0n;
  for (const [i, value] of x.entries()) if (value !== 0n) sum += value * (y[i] as bigint);
  return sum;
}

/** Product of the integers `lo`..`hi` (1 when `lo > hi`), split in halves so the multiplications stay balanced. */
export function productRange(lo: bigint, hi: bigint): bigint {
  if (hi - lo < 32n) {
    let product = 1n;
    for (let i = lo; i <= hi; i++) product *= i;
    return product;
  }
  if (hi - lo >= 1024n) checkEvaluationDeadline();
  const mid = (lo + hi) >> 1n;
  return productRange(lo, mid) * productRange(mid + 1n, hi);
}

/** Bits in a positive bigint. */
export function bitLength(n: bigint): number {
  const hex = n.toString(16);
  return (hex.length - 1) * 4 + (32 - Math.clz32(Number.parseInt(hex[0] as string, 16)));
}

/** Base-2 logarithm of a positive bigint, as a float. */
export function log2(n: bigint, bits: number): number {
  if (bits <= 1000) return Math.log2(Number(n));
  const shift = bits - 64;
  return shift + Math.log2(Number(n >> BigInt(shift)));
}

/**
 * Relative margin added to the float estimate of a root so it starts above the
 * true root. It exceeds the estimate's error for every bigint size: the error of
 * `log2` grows with the bit count, which BigInt caps near 2^30.
 */
const ROOT_ESTIMATE_MARGIN = 2 ** -20;

/** An integer at or above the `degree`-th root of `n`, from a float estimate. */
function rootUpperBound(n: bigint, degree: number, bits: number): bigint {
  const exponent = log2(n, bits) / degree;
  if (exponent < 50) return BigInt(Math.ceil(2 ** exponent * (1 + ROOT_ESTIMATE_MARGIN))) + 1n;
  const shift = Math.floor(exponent) - 50;
  const top = Math.ceil(2 ** (exponent - shift) * (1 + ROOT_ESTIMATE_MARGIN)) + 1;
  return BigInt(top) << BigInt(shift);
}

/**
 * The floor of the `degree`-th root of an `n` with `bits` bits, for `degree < bits`.
 * Integer Newton iteration descends from an upper bound to it.
 */
export function integerRootFloor(n: bigint, degree: bigint, bits: number): bigint {
  const k = Number(degree);
  const lower = degree - 1n;
  let x = rootUpperBound(n, k, bits);
  for (;;) {
    checkEvaluationDeadline();
    const next = (lower * x + n / x ** lower) / degree;
    if (next >= x) break;
    x = next;
  }
  return x;
}

/** The `degree`-th root of `n ≥ 0` when it is an integer, else `undefined`. */
export function exactIntegerRoot(n: bigint, degree: bigint): bigint | undefined {
  if (n < 2n || degree === 1n) return n;
  const bits = bitLength(n);
  // 2^bits > n ≥ 2, so a degree of at least `bits` puts the root strictly between 1 and 2.
  if (degree >= BigInt(bits)) return undefined;
  const x = integerRootFloor(n, degree, bits);
  return x ** degree === n ? x : undefined;
}
