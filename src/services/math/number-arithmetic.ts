/**
 * @fileoverview Exact arithmetic on the plain numbers a matrix can hold under
 * numericType "Fraction" (`ones`, `identity`, and `number` make them), for the
 * eliminations of exact-elimination.ts and the powers of matrix-power.ts.
 * @module services/math/number-arithmetic
 */

import { isComplex, isFraction, isMatrix, isSparseMatrix, type MathJsInstance } from 'mathjs';
import { exactFloat, isExactComplex } from './complex-rational.js';
import type { FractionClass } from './mathjs-internals.js';

type Binary = (x: unknown, y: unknown) => unknown;
type Rows = unknown[][];

const FLOAT_OPERATIONS = {
  add: (x: number, y: number) => x + y,
  subtract: (x: number, y: number) => x - y,
  multiply: (x: number, y: number) => x * y,
  divide: (x: number, y: number) => x / y,
};
export type NumberOperation = keyof typeof FLOAT_OPERATIONS;

const FRACTION_METHOD = { add: 'add', subtract: 'sub', multiply: 'mul', divide: 'div' } as const;

/** What the entries of a call's arguments are, as far as number arithmetic needs to know. */
interface NumberUse {
  /** A Fraction or Complex entry. */
  exact: boolean;
  /** A safe integer. */
  numbers: boolean;
  /** An entry of any other type, or a rounded float: math.js's own arithmetic applies. */
  other: boolean;
  /** A rounded float, or a Complex computed from one. */
  rounded: boolean;
}

/** Call `visit` with every scalar of a value: an array, a matrix, or an object such as lup's `{ L, U, p }`. */
function eachScalar(value: unknown, visit: (scalar: unknown) => void): void {
  if (Array.isArray(value)) for (const item of value) eachScalar(item, visit);
  else if (isSparseMatrix(value)) eachScalar((value as { _values?: unknown[] })._values, visit);
  else if (isMatrix(value)) eachScalar(value.valueOf(), visit);
  else if (value && typeof value === 'object' && value.constructor === Object) {
    for (const item of Object.values(value)) eachScalar(item, visit);
  } else visit(value);
}

export function numberUse(args: readonly unknown[]): NumberUse {
  const use: NumberUse = { exact: false, numbers: false, other: false, rounded: false };
  eachScalar(args, (scalar) => {
    if (isFraction(scalar)) use.exact = true;
    else if (isComplex(scalar)) {
      use.exact = true;
      use.rounded ||= !isExactComplex(scalar);
    } else if (Number.isSafeInteger(scalar) || typeof scalar === 'boolean') use.numbers = true;
    else {
      use.other = true;
      use.rounded ||= typeof scalar === 'number';
    }
  });
  return use;
}

/**
 * Whether every sum in the product of two matrices of plain numbers stays a safe integer,
 * so that floats compute it exactly: none passes a row sum of `x` times an entry of `y`.
 */
function isSafeProduct(x: Rows, y: Rows): boolean {
  let rowSum = 0;
  for (const row of x) {
    rowSum = Math.max(
      rowSum,
      row.reduce((sum: number, entry) => sum + Math.abs(Number(entry)), 0),
    );
  }
  let largest = 0;
  for (const row of y) {
    for (const entry of row) largest = Math.max(largest, Math.abs(Number(entry)));
  }
  return rowSum * largest <= Number.MAX_SAFE_INTEGER;
}

/** Number arithmetic over one Fraction instance. */
export function numberArithmetic(math: MathJsInstance) {
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const toFraction = (entry: unknown) =>
    typeof entry === 'number' || typeof entry === 'boolean'
      ? new FractionType(BigInt(entry))
      : entry;
  const toNumber = (entry: unknown) =>
    isFraction(entry) && entry.d === 1n ? (exactFloat(entry.s * entry.n, 1n) ?? entry) : entry;
  return {
    /**
     * `product` of two matrices without rounding: their plain numbers multiply as
     * Fractions where floats could round, or beside other exact entries. A matrix with a
     * rounded float or a BigNumber keeps the product it has.
     */
    matrixProduct:
      (product: (x: Rows, y: Rows) => Rows) =>
      (x: Rows, y: Rows): Rows => {
        const { exact, numbers, other } = numberUse([x, y]);
        if (!numbers || other || (!exact && isSafeProduct(x, y))) return product(x, y);
        const fractions = (rows: Rows) => rows.map((row) => row.map(toFraction));
        return product(fractions(x), fractions(y));
      },
    /** A matrix with each Fraction that a safe integer equals as that number. */
    withNumbers: (rows: Rows): Rows => rows.map((row) => row.map(toNumber)),
    /**
     * `base` with exact results for two safe integers: a number when a safe integer
     * holds it, else a Fraction. With `integers`, a Fraction that comes back to a safe
     * integer is a number again. A float sum, difference, or product of two integers
     * that is a safe integer is the exact one, since an exact result past 2^53 rounds
     * to no less.
     */
    operation:
      (op: NumberOperation, integers: boolean) =>
      (base: unknown): Binary =>
      (x, y) => {
        if (typeof x === 'number' && typeof y === 'number') {
          const result = FLOAT_OPERATIONS[op](x, y);
          const operands = Number.isSafeInteger(x) && Number.isSafeInteger(y);
          const exact = op === 'divide' ? x % y === 0 : Number.isSafeInteger(result);
          if (operands && exact) return result;
          // A division by zero or non-safe-integer float delegates to base (keeping math.js's
          // Infinity/NaN and the instance's checked float guards).
          if (!operands || (op === 'divide' && y === 0)) return (base as Binary)(x, y);
          return new FractionType(BigInt(x))[FRACTION_METHOD[op]](new FractionType(BigInt(y)));
        }
        const result = (base as Binary)(x, y);
        return integers ? toNumber(result) : result;
      },
  };
}
