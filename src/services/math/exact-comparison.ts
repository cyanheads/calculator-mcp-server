/**
 * @fileoverview Exact comparison of whole numbers under numericType "Fraction".
 * math.js compares two numbers to a relative tolerance of 1e-12, so 10^13 equals
 * 10^13 + 1 and `max` can return either. It orders a number beside a Fraction as two
 * BigNumbers, which fails for a number of more than 15 digits.
 * @module services/math/exact-comparison
 */

import type { Fraction, MathJsInstance } from 'mathjs';
import type { FractionClass, Impl, TypedFunction } from './mathjs-internals.js';

export type Comparison = (x: number, y: number) => unknown;

/** What each comparison returns for two values that are exact. */
const COMPARISONS = {
  compare: (x, y) => (x === y ? 0 : x > y ? 1 : -1),
  equalScalar: (x, y) => x === y,
  larger: (x, y) => x > y,
  largerEq: (x, y) => x >= y,
  smaller: (x, y) => x < y,
  smallerEq: (x, y) => x <= y,
} satisfies Record<string, Comparison>;

/** The comparisons math.js gives number signatures of their own; `equal` and `unequal` call `equalScalar`. */
export const ORDERINGS = ['compare', 'larger', 'largerEq', 'smaller', 'smallerEq'] as const;

/**
 * `tolerant`, math.js's comparison of two numbers, with whole numbers compared exactly.
 * Past 2^53 a number can be a rounded one, so there two of them keep the tolerance, as
 * a number that is not whole does everywhere.
 */
export function exactOnWholeNumbers(
  math: MathJsInstance,
  name: keyof typeof COMPARISONS,
  tolerant: Comparison,
): Comparison {
  const exact = COMPARISONS[name];
  const namespace = math as unknown as Record<typeof name, TypedFunction>;
  return (x: unknown, y: unknown) => {
    // typed.find specializes on matrix tags, which survive promotion of entries to Fraction.
    if (typeof x !== 'number' || typeof y !== 'number') return namespace[name](x, y);
    return Number.isSafeInteger(x) && Number.isSafeInteger(y) ? exact(x, y) : tolerant(x, y);
  };
}

/**
 * The number signatures of an ordering, from `tolerant`, math.js's own: whole numbers
 * compared exactly, and a number beside a Fraction ordered without a BigNumber.
 */
export function exactOrderingSignatures(
  math: MathJsInstance,
  name: (typeof ORDERINGS)[number],
  tolerant: Comparison,
): Record<string, Impl> {
  const numbers = { 'number,number': exactOnWholeNumbers(math, name, tolerant) };
  // `compare` already takes the number for a Fraction, and returns one.
  if (name === 'compare') return numbers;
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const exact = COMPARISONS[name];
  const order = (x: number, y: Fraction) => new FractionType(BigInt(x)).compare(y);
  return {
    ...numbers,
    'number,Fraction': (x: number, y: Fraction) =>
      Number.isInteger(x) ? exact(order(x, y), 0) : tolerant(x, y.valueOf()),
    'Fraction,number': (x: Fraction, y: number) =>
      Number.isInteger(y) ? exact(0, order(y, x)) : tolerant(x.valueOf(), y),
  };
}
