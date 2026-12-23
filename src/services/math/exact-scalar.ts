/**
 * @fileoverview The exact rational value of a real scalar under numericType "Fraction",
 * for functions that compute from their arguments' values rather than their types.
 * @module services/math/exact-scalar
 */

import { type Fraction, isFraction, type MathJsInstance } from 'mathjs';

/** A rational as a signed numerator and a positive denominator. */
export type SignedRatio = readonly [n: bigint, d: bigint];

/**
 * Readers over one Fraction instance. A float reads as math.js reads it beside a
 * Fraction: the simplest fraction, when that is the same float again.
 */
export function exactScalars(math: MathJsInstance) {
  const { convert } = math.typed as unknown as { convert(value: unknown, type: string): unknown };
  /** A float's Fraction, or `undefined` for one without: a rounded value such as `pi`, or a non-finite one. */
  const ofFloat = (x: number): Fraction | undefined => {
    if (!Number.isFinite(x)) return undefined;
    const fraction = math.fraction(x) as Fraction;
    return fraction.valueOf() === x ? fraction : undefined;
  };
  /**
   * The value of a Fraction, bigint, float, boolean, or numeric string, or `undefined`
   * when it has none here. A string that is not a number fails as math.js's conversion does.
   */
  const ofReal = (x: unknown): SignedRatio | undefined => {
    if (isFraction(x)) return [x.s * x.n, x.d];
    if (typeof x === 'bigint') return [x, 1n];
    if (typeof x === 'string' || typeof x === 'boolean') return ofReal(convert(x, 'number'));
    if (typeof x !== 'number') return undefined;
    if (Number.isSafeInteger(x)) return [BigInt(x), 1n];
    const fraction = ofFloat(x);
    return fraction && [fraction.s * fraction.n, fraction.d];
  };
  return { ofFloat, ofReal };
}
