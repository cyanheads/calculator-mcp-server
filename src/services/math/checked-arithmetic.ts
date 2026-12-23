/**
 * @fileoverview The four operations on Complex values under numericType "Fraction",
 * each returning the exact result as a pair of 64-bit floats or failing.
 * @module services/math/checked-arithmetic
 */

import type { Complex, MathJsInstance } from 'mathjs';
import {
  binaryScale,
  type ComplexRationals,
  checkedPart,
  heldParts,
  provenanceOf,
  scaled,
} from './complex-rational.js';
import type { ComplexClass } from './mathjs-internals.js';

type Operation = 'add' | 'subtract' | 'multiply' | 'divide';

/** The result in exact integers: every part over one binary scale, checked by cross multiplication. */
function exactResult(
  op: Operation,
  x: Complex,
  y: Complex,
  verified: ComplexRationals['verified'],
): Complex {
  const scale = binaryScale(x.re, x.im, y.re, y.im);
  const a = scaled(x.re, scale);
  const b = scaled(x.im, scale);
  const c = scaled(y.re, scale);
  const d = scaled(y.im, scale);
  // An operand such as `pi` in `i·pi` is exact as a float only.
  const provenance = provenanceOf(x, y);
  const pair = (re: bigint, im: bigint, den: bigint) =>
    verified(checkedPart(re, den), checkedPart(im, den), provenance);
  switch (op) {
    case 'add':
      return pair(a + c, b + d, scale);
    case 'subtract':
      return pair(a - c, b - d, scale);
    case 'multiply':
      return pair(a * c - b * d, a * d + b * c, scale * scale);
    case 'divide':
      return pair(a * c + b * d, b * c - a * d, c * c + d * d);
  }
}

/** Whether two operands have only safe-integer parts, which every bound below assumes. */
const safeParts = (x: Complex, y: Complex): boolean =>
  Number.isSafeInteger(x.re) &&
  Number.isSafeInteger(x.im) &&
  Number.isSafeInteger(y.re) &&
  Number.isSafeInteger(y.im);

/**
 * Whether the integers `p` and `q`, each a float product of two integers, and their
 * sum and difference are exact. A float operation on integers returns at least 2^53
 * whenever the exact result is at least 2^53, and the exact result otherwise. So a
 * computed |p| + |q| below 2^53 means that p, q, and their sum all were, and |p ± q|
 * is no larger than |p| + |q|.
 */
const exactSum = (p: number, q: number): boolean =>
  Math.abs(p) + Math.abs(q) <= Number.MAX_SAFE_INTEGER;

/**
 * The checked `add`, `subtract`, `multiply`, and `divide`. An elimination runs
 * hundreds of thousands of them on small integers, where building four BigInts per
 * step takes most of its time, so each first tries plain float arithmetic and keeps
 * that result when it is provably the exact one. `+ 0` turns a -0 part, which the
 * integers have no form of, into 0.
 */
export function checkedArithmetic(
  math: MathJsInstance,
  exact: ComplexRationals,
): Record<Operation, (x: Complex, y: Complex) => Complex> {
  const ComplexType = (math as unknown as { Complex: ComplexClass }).Complex;
  const isHeld = (x: Complex, y: Complex) => heldParts.has(x) || heldParts.has(y);
  /** The result where floats prove nothing: over held rationals, or over exact integers. */
  const exactly = (op: Operation, x: Complex, y: Complex): Complex =>
    // Inside an exact elimination, a held operand keeps the result exact and held.
    isHeld(x, y)
      ? exact.hold(exact.operations[op](exact.rational(x), exact.rational(y)))
      : exactResult(op, x, y, exact.verified);
  return {
    // A safe float sum of two safe integers is their sum: one of 2^53 or more rounds to no less.
    add: (x, y) => {
      const re = x.re + y.re;
      const im = x.im + y.im;
      return Number.isSafeInteger(re) &&
        Number.isSafeInteger(im) &&
        safeParts(x, y) &&
        !isHeld(x, y)
        ? new ComplexType(re + 0, im + 0)
        : exactly('add', x, y);
    },
    subtract: (x, y) => {
      const re = x.re - y.re;
      const im = x.im - y.im;
      return Number.isSafeInteger(re) &&
        Number.isSafeInteger(im) &&
        safeParts(x, y) &&
        !isHeld(x, y)
        ? new ComplexType(re + 0, im + 0)
        : exactly('subtract', x, y);
    },
    multiply: (x, y) => {
      const ac = x.re * y.re;
      const bd = x.im * y.im;
      const ad = x.re * y.im;
      const bc = x.im * y.re;
      return exactSum(ac, bd) && exactSum(ad, bc) && safeParts(x, y) && !isHeld(x, y)
        ? new ComplexType(ac - bd + 0, ad + bc + 0)
        : exactly('multiply', x, y);
    },
    /**
     * With p = ac + bd exact, p / n is a whole number exactly when its float is: a
     * quotient that is not whole lies at least 1/n from every integer, and rounding
     * moves it by at most 2^-53 · |p|/n, which is less since |p| < 2^53. The same goes
     * for bc − ad. The norm n needs no check: a whole quotient other than 0 puts it at
     * or below |p|, where it is exact. A zero divisor gives NaN or Infinity, and any
     * other quotient may still be a fraction that the integers accept.
     */
    divide: (x, y) => {
      const ac = x.re * y.re;
      const bd = x.im * y.im;
      const ad = x.re * y.im;
      const bc = x.im * y.re;
      const n = y.re * y.re + y.im * y.im;
      const re = (ac + bd) / n;
      const im = (bc - ad) / n;
      return Number.isInteger(re) &&
        Number.isInteger(im) &&
        exactSum(ac, bd) &&
        exactSum(ad, bc) &&
        safeParts(x, y) &&
        !isHeld(x, y)
        ? new ComplexType(re + 0, im + 0)
        : exactly('divide', x, y);
    },
  };
}
