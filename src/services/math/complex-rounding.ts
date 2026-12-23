/**
 * @fileoverview Rounding a Complex to a digit count under numericType "Fraction".
 * complex.js scales each part by a power of ten in 64-bit floats, so
 * `round(9007199254740991 + i, 1)` loses its last digit and the 0.5 of
 * `round(i/2, 1)` is not proved exact. The parts are rounded here as exact integers.
 * @module services/math/complex-rounding
 */

import type { BigNumber, Complex, MathJsInstance } from 'mathjs';
import { checkedPart, complexRationals, inexactComplex, provenanceOf } from './complex-rational.js';
import { dyadicOf } from './dyadic-power.js';
import type { Impl } from './mathjs-internals.js';

/** The integer a rounding function takes `n / d` to, for `d > 0`. */
type Rule = (n: bigint, d: bigint) => bigint;

const floor: Rule = (n, d) => (n % d < 0n ? n / d - 1n : n / d);

const RULES = {
  floor,
  ceil: (n, d) => -floor(-n, d),
  fix: (n, d) => n / d,
  // A tie goes up, as in complex.js and in fraction.js.
  round: (n, d) => floor(2n * n + d, 2n * d),
} satisfies Record<string, Rule>;

export type RoundingFunction = keyof typeof RULES;

/** A safe part is below 10^16, so every count under -16 rounds it to 0 or to a value past the safe integers. */
const LOWEST_COUNT = -17;

/** Replace the digit-count signatures for a Complex among those math.js gives `name`. */
export function exactRoundingSignatures(
  math: MathJsInstance,
  name: RoundingFunction,
): (signatures: Record<string, Impl>) => Record<string, Impl> {
  const rule = RULES[name];
  const { verified } = complexRationals(math);
  const toDigits = (z: Complex, count: number): Complex => {
    if (!Number.isInteger(count)) {
      throw new TypeError(`Number of decimals in function ${name} must be an integer`);
    }
    const { re, im, shift } = dyadicOf(z) ?? inexactComplex();
    // A multiple of 2^-shift has at most `shift` digits after the decimal point.
    if (count >= shift) return z;
    const ten = 10n ** BigInt(Math.abs(Math.max(count, LOWEST_COUNT)));
    const one = 1n << shift;
    const part = (n: bigint) =>
      count < 0 ? checkedPart(rule(n, one * ten) * ten, 1n) : checkedPart(rule(n * ten, one), ten);
    return verified(part(re), part(im), provenanceOf(z));
  };
  return (signatures) =>
    // math.js builds a helper of the same name for numbers alone.
    'Complex, number' in signatures
      ? {
          ...signatures,
          'Complex, number': toDigits,
          'Complex, BigNumber': (z: Complex, count: BigNumber) => toDigits(z, count.toNumber()),
        }
      : signatures;
}
