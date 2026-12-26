/**
 * @fileoverview Integer powers of a square matrix, `A ^ k`, with the exponent held as
 * a bigint. math.js's own version halves the exponent with 32-bit shifts, so from
 * 2^31 it drops the high bits and returns the power of another exponent, and it
 * squares once more after the last bit, which can fail an exact product that the
 * result never needed.
 * @module services/math/matrix-power
 */

import {
  type BigNumber,
  type Fraction,
  isFraction,
  type MathJsInstance,
  type Matrix,
} from 'mathjs';
import { isEvaluationTimeoutError } from './evaluation-deadline.js';
import { bitLength } from './exact-integers.js';
import { FractionResultError } from './fraction-failure.js';
import type { Impl, Typed, TypedFunction } from './mathjs-internals.js';
import { numberArithmetic, numberUse } from './number-arithmetic.js';
import { assertDigits, MAX_STRING_LENGTH } from './size-guard.js';

type Rows = unknown[][];
type Exponent = number | BigNumber | Fraction;

/**
 * An exponent as a bigint, or math.js's error for one that is not a whole number. It
 * is read in its own type: the nearest number to 10^20 + 1/2 is whole.
 */
function wholeExponent(y: Exponent): bigint {
  if (isFraction(y)) {
    if (y.d === 1n) return y.s * y.n;
  } else if (typeof y === 'number') {
    if (Number.isInteger(y)) return BigInt(y);
  } else if (y.isInteger()) {
    if (y.e >= MAX_STRING_LENGTH) assertDigits('pow', y.e + 1);
    return BigInt(y.toFixed());
  }
  throw new TypeError(
    `For A^b, b must be an integer (value is ${isFraction(y) ? y.toFraction() : y})`,
  );
}

/** Bits in a Fraction's numerator and denominator together; 0 for zero and for any other type, whose size is fixed. */
function fractionBits(x: unknown): number {
  return isFraction(x) && x.n !== 0n ? bitLength(x.n) + bitLength(x.d) : 0;
}

/**
 * Fail before computing `x · y` when it multiplies two Fractions into one past the
 * digit limit, which no result could return. Repeated squaring doubles the digits of
 * a growing power each time, so this is what stops an exponent like 10^9. The longest
 * product takes, for some k, the longest entry of column k and of row k; an entry that
 * meets only zeros is never multiplied.
 */
function assertProductDigits(x: Rows, y: Rows): void {
  let bits = 0;
  for (const [k, row] of y.entries()) {
    let left = 0;
    let right = 0;
    for (const xRow of x) left = Math.max(left, fractionBits(xRow[k]));
    for (const entry of row) right = Math.max(right, fractionBits(entry));
    if (left && right) bits = Math.max(bits, left + right);
  }
  const digits = Math.floor(bits * Math.log10(2)) + 1;
  if (digits > MAX_STRING_LENGTH) assertDigits('pow', digits);
}

/**
 * The `pow` signatures that raise a matrix to a whole-number exponent of any size,
 * held as a number, a BigNumber, or the Fraction every literal is read as under
 * numericType "Fraction". Each product goes through the instance's own `multiply`, so
 * `A^2` is what `A * A` returns, except on a Fraction instance (`exactLiterals`): there a
 * Fraction or number exponent keeps the plain numbers of `ones`, `identity`, or `number()`
 * exact while converting whole safe-integer results back to plain numbers.
 */
export function matrixPowerSignatures(
  math: MathJsInstance,
  exactLiterals = false,
): Record<string, Impl> {
  const namespace = math as unknown as Record<string, TypedFunction>;
  const { signatures } = namespace.pow as TypedFunction;
  const original = signatures['Array,number'] as (x: Rows, y: number) => Rows;

  const product = (x: Rows, y: Rows): Rows => {
    assertProductDigits(x, y);
    return (namespace.multiply as TypedFunction)(x, y) as Rows;
  };
  const inverse = (x: Rows, k: bigint): Rows => {
    try {
      return (namespace.inv as TypedFunction)(x) as Rows;
    } catch (cause) {
      // A complex inverse already says whether it is undefined or has no exact value,
      // and a timeout must propagate without falling through to det().
      if (cause instanceof FractionResultError || isEvaluationTimeoutError(cause)) throw cause;
      const determinant = (namespace.det as TypedFunction)(x);
      if (!(namespace.isZero as TypedFunction)(determinant)) throw cause;
      throw new TypeError(
        `For A^b, when A is not invertible, b must be a positive integer (value is ${k})`,
        { cause },
      );
    }
  };
  const power = (x: Rows, exponent: bigint, multiply = product): Rows => {
    // math.js's zeroth power multiplies nothing: it checks the shape and returns the identity.
    const identity = original(x, 0);
    if (exponent === 0n) return identity;
    let square = exponent < 0n ? inverse(x, exponent) : (math.clone(x) as Rows);
    let result: Rows | undefined;
    let rest = exponent < 0n ? -exponent : exponent;
    for (;;) {
      if (rest & 1n) result = result ? multiply(square, result) : square;
      rest >>= 1n;
      if (rest === 0n) return result as Rows;
      square = multiply(square, square);
    }
  };

  const { matrixProduct, withNumbers } = numberArithmetic(math);
  const exactProduct = matrixProduct(product);
  const exactPower = (x: Rows, exponent: bigint): Rows => {
    const result = power(x, exponent, exactProduct);
    // Whole results of plain numbers alone are plain numbers again.
    return numberUse(x).exact ? result : withNumbers(result);
  };

  const powers: Record<string, Impl> = {};
  for (const type of ['number', 'BigNumber', 'Fraction']) {
    const raise = exactLiterals && (type === 'Fraction' || type === 'number') ? exactPower : power;
    powers[`Array,${type}`] = (x: Rows, y: Exponent) => raise(x, wholeExponent(y));
    powers[`Matrix,${type}`] = (x: Matrix, y: Exponent) =>
      math.matrix(raise(x.valueOf() as Rows, wholeExponent(y)) as never);
  }
  return powers;
}

/** Give an instance that keeps math.js's scalar powers these matrix powers. */
export function installMatrixPower(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
): void {
  const typed = math.typed as unknown as Typed;
  const { signatures } = math.pow as unknown as TypedFunction;
  const pow = typed('pow', { ...signatures, ...matrixPowerSignatures(math) });
  mathImport({ pow }, { override: true });
}
