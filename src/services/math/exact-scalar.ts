/**
 * @fileoverview The exact rational value of a real scalar under numericType "Fraction",
 * for functions that compute from their arguments' values rather than their types.
 * @module services/math/exact-scalar
 */

import { type Fraction, isFraction, type MathJsInstance } from 'mathjs';
import type { FractionClass } from './mathjs-internals.js';
import { SIMPLE_FRACTION_LIMIT, simpleFraction } from './remainder.js';

/** A rational as a signed numerator and a positive denominator. */
export type SignedRatio = readonly [n: bigint, d: bigint];

/**
 * Whether a fraction is simple enough that a float equal to it is no coincidence. math.js,
 * beside a Fraction, takes any denominator up to 10^7, which about one irrational value in
 * 300 meets: √1803 rounds to the same float as 224263800/5281549.
 */
export const isSimple = ({ n, d }: Fraction): boolean => n * d <= SIMPLE_FRACTION_LIMIT;

/**
 * Readers over one Fraction instance. A float reads as the simplest fraction, when that is
 * the same float again and {@link isSimple}.
 */
export function exactScalars(math: MathJsInstance) {
  const { convert } = math.typed as unknown as { convert(value: unknown, type: string): unknown };
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  /** A float's Fraction, or `undefined` for one without: a rounded value such as `pi`, or a non-finite one. */
  const ofFloat = (x: number): Fraction | undefined => {
    if (!Number.isFinite(x)) return undefined;
    if (Number.isSafeInteger(x)) return new FractionType(BigInt(x));
    const parts = simpleFraction(Math.abs(x));
    return (
      parts && new FractionType(x < 0 ? -BigInt(parts[0]) : BigInt(parts[0]), BigInt(parts[1]))
    );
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
