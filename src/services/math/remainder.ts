/**
 * @fileoverview `mod` for operands whose quotient is too large for math.js's
 * floating-point rule, which subtracts a rounded multiple of the divisor. Its floor
 * also takes a quotient within one part in 10^12 of a whole number as that number,
 * so past about 10^9 it can pick the wrong multiple: `mod(1281727831124, 2.5)` comes
 * out as -1. Here such a remainder is taken exactly over BigInt.
 * @module services/math/remainder
 */

import type { BigNumber } from 'mathjs';
import type { DecimalClass, Impl } from './mathjs-internals.js';

/**
 * Quotient from which the remainder is taken exactly. Below it math.js's tolerance
 * covers less than a millionth of the divisor.
 */
const LARGE_QUOTIENT = 2 ** 20;

/**
 * Most significant digits at which a non-integer number divisor is read as the
 * decimal it prints as, so that 0.1 means one tenth. math.js uses the same limit to
 * convert a number to a BigNumber.
 */
const DECIMAL_DIGITS = 15;

/**
 * Digits short of the configured precision at which a BigNumber divisor still counts
 * as exact. One that fills the precision is a rounded value such as 2/3, whose
 * multiples only math.js's tolerance recognizes.
 */
const GUARD_DIGITS = 4;

/**
 * Bound on `numerator · denominator` for a float read as a simple fraction. So few
 * fractions meet it that a float equal to one, such as 1/3, stands for it.
 */
export const SIMPLE_FRACTION_LIMIT = 2 ** 26;

/** The value `digits · 10^exponent`. */
interface Decimal {
  readonly digits: bigint;
  readonly exponent: number;
}

/** A finite value's decimal, from its exponential notation. */
function decimalOf(value: number | BigNumber): Decimal {
  const [mantissa = '', exponent = '0'] = value.toExponential().split('e');
  const [whole = '', fraction = ''] = mantissa.split('.');
  return { digits: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length };
}

/** An integer's exact value, or a non-integer's shortest decimal. */
function numberDecimal(value: number | bigint): Decimal {
  return Number.isInteger(value) || typeof value === 'bigint'
    ? { digits: BigInt(value), exponent: 0 }
    : decimalOf(value);
}

/** Significant digits of a decimal without trailing zeros. */
function significantDigits({ digits }: Decimal): number {
  return (digits < 0n ? -digits : digits).toString().length;
}

/** `10^exponent mod modulus`, by squaring: an exponent can have more digits than memory holds powers. */
function powerOfTen(exponent: number, modulus: bigint): bigint {
  let result = 1n % modulus;
  let square = 10n % modulus;
  for (let rest = BigInt(exponent); rest > 0n; rest >>= 1n) {
    if (rest & 1n) result = (result * square) % modulus;
    square = (square * square) % modulus;
  }
  return result;
}

/** `x mod y` with the sign of `y`. */
function floorMod(x: bigint, y: bigint): bigint {
  const remainder = x % y;
  return remainder !== 0n && remainder < 0n !== y < 0n ? remainder + y : remainder;
}

/** The exact remainder of two decimals, for `|x| ≥ |y|`. */
function decimalRemainder(x: Decimal, y: Decimal): Decimal {
  const shift = x.exponent - y.exponent;
  if (shift < 0) {
    // |x| ≥ |y| keeps this power within x's own digits.
    return { digits: floorMod(x.digits, y.digits * 10n ** BigInt(-shift)), exponent: x.exponent };
  }
  const modulus = y.digits < 0n ? -y.digits : y.digits;
  return {
    digits: floorMod(x.digits * powerOfTen(shift, modulus), y.digits),
    exponent: y.exponent,
  };
}

/** The simple fraction a positive float is the nearest double to, by its continued fraction. */
export function simpleFraction(
  value: number,
): [numerator: number, denominator: number] | undefined {
  if (!(value > 0 && Number.isFinite(value))) return undefined;
  let [p0, q0, p1, q1] = [0, 1, 1, 0];
  for (let rest = value; ; ) {
    const whole = Math.floor(rest);
    [p0, p1] = [p1, whole * p1 + p0];
    [q0, q1] = [q1, whole * q1 + q0];
    if (!(p1 * q1 <= SIMPLE_FRACTION_LIMIT)) return undefined;
    if (p1 / q1 === value) return [p1, q1];
    rest = 1 / (rest - whole);
  }
}

/** The exact remainder by a divisor that prints as a short decimal or equals a simple fraction, else `undefined`. */
function exactRemainder(x: number | bigint, y: number | bigint): number | undefined {
  const decimal = numberDecimal(y);
  if (decimal.exponent >= 0 || significantDigits(decimal) <= DECIMAL_DIGITS) {
    const { digits, exponent } = decimalRemainder(numberDecimal(x), decimal);
    return Number(`${digits}e${exponent}`);
  }
  const fraction = simpleFraction(Math.abs(Number(y)));
  if (!fraction) return undefined;
  const [numerator, denominator] = fraction;
  const dividend = numberDecimal(x);
  const { digits, exponent } = decimalRemainder(
    { digits: dividend.digits * BigInt(denominator), exponent: dividend.exponent },
    { digits: BigInt(Math.sign(Number(y)) * numerator), exponent: 0 },
  );
  return Number(`${digits}e${exponent}`) / denominator;
}

/**
 * `mod` of two numbers, or of a number and a bigint. Integers take the native
 * remainder, exact at every magnitude. A divisor with neither a short decimal nor a
 * simple fraction keeps math.js's rule for a safe-integer or non-integer dividend and
 * takes the remainder of the two doubles past that.
 */
function numberMod(original: (x: number, y: number) => number) {
  return (x: number | bigint, y: number | bigint): number => {
    const [dividend, divisor] = [Number(x), Number(y)];
    if (divisor === 0 || !Number.isFinite(dividend) || !Number.isFinite(divisor)) {
      return original(dividend, divisor);
    }
    const whole = Number.isInteger(dividend);
    if (!(whole && Number.isInteger(divisor))) {
      if (Math.abs(dividend / divisor) >= LARGE_QUOTIENT) {
        const exact = exactRemainder(x, y);
        if (exact !== undefined) return exact;
      }
      if (!whole || Number.isSafeInteger(dividend)) return original(dividend, divisor);
    }
    const remainder = dividend % divisor;
    if (remainder === 0) return 0;
    return Math.sign(remainder) === Math.sign(divisor) ? remainder : remainder + divisor;
  };
}

/** `mod` of two BigNumbers, exact for a large quotient. */
function bigNumberMod(original: (x: BigNumber, y: BigNumber) => BigNumber) {
  return (x: BigNumber, y: BigNumber): BigNumber => {
    if (y.isZero() || !x.isFinite() || !y.isFinite()) return original(x, y);
    const Ctor = x.constructor as DecimalClass;
    const exactDivisor = y.isInteger() || y.precision() <= Ctor.precision - GUARD_DIGITS;
    if (!exactDivisor || x.div(y).abs().lt(LARGE_QUOTIENT)) return original(x, y);
    const { digits, exponent } = decimalRemainder(decimalOf(x), decimalOf(y));
    return new Ctor(`${digits}e${exponent}`);
  };
}

/** math.js's `mod` signatures with exact remainders for a large quotient. */
export function exactModSignatures(signatures: Record<string, Impl>): Record<string, Impl> {
  const signature = <T>(key: string) => signatures[key] as unknown as T;
  const mod = numberMod(signature('number, number'));
  /** math.js takes a bigint and an integer number as bigints; a fraction beside a bigint is a number. */
  const mixed =
    (key: string) =>
    (x: number | bigint, y: number | bigint): unknown =>
      (typeof x !== 'bigint' && !Number.isInteger(x)) ||
      (typeof y !== 'bigint' && !Number.isInteger(y))
        ? mod(x, y)
        : signature<(x: unknown, y: unknown) => unknown>(key)(x, y);
  return {
    ...signatures,
    'number, number': mod,
    'number, bigint': mixed('number, bigint'),
    'bigint, number': mixed('bigint, number'),
    'BigNumber, BigNumber': bigNumberMod(signature('BigNumber, BigNumber')),
  };
}
