/**
 * @fileoverview A matrix under numericType "Fraction" as exact rows of Gaussian
 * integers, its diagonal blocks, and the types its entries give a value computed
 * from them.
 * @module services/math/exact-matrix
 */

import {
  type BigNumber,
  type Complex,
  type Fraction,
  isBigNumber,
  isComplex,
  isFraction,
  type MathJsInstance,
} from 'mathjs';
import { type ComplexRationals, exactFloat } from './complex-rational.js';
import { absolute } from './exact-integers.js';
import { FractionResultError } from './fraction-failure.js';
import type { DecimalClass, FractionClass } from './mathjs-internals.js';

/** A nonzero entry of a row, times the row's denominator. */
interface RowEntry {
  readonly column: number;
  readonly im: bigint;
  readonly re: bigint;
}

/** A row of exact complex rationals: Gaussian integers over one positive denominator, zeros left out. */
export interface ExactRow {
  readonly denominator: bigint;
  readonly entries: readonly RowEntry[];
}

/** A complex rational `(re + im·i) / denominator` with a positive denominator. */
export interface GaussianRational {
  readonly denominator: bigint;
  readonly im: bigint;
  readonly re: bigint;
}

/** What a matrix's entries are, which decides the type of a value computed from them. */
interface EntryKinds {
  /** Some entry is a BigNumber. */
  big: boolean;
  /** Some entry is a Complex. */
  complex: boolean;
  /** Some entry is a Fraction. */
  fraction: boolean;
  /** Some entry has a nonzero imaginary part. */
  nonreal: boolean;
  /** Some entry is a `number` other than a safe integer: a rounded float such as `pi`. */
  rounded: boolean;
}

export interface ExactMatrix {
  readonly kinds: EntryKinds;
  readonly rows: readonly ExactRow[];
}

/**
 * Most rows or columns of a complex matrix whose elimination holds exact values. Exact
 * complex rationals cost an order of magnitude more time and memory than a float pair:
 * a 1000×1000 inverse held exactly passes 4 GB within a 30-second timeout.
 */
export const EXACT_COMPLEX_MAX_SIZE = 32;

/**
 * Largest decimal exponent, in magnitude, of a BigNumber entry read exactly. A
 * BigNumber holds exponents to 9·10^15, whose integers would not fit in memory.
 */
const MAX_BIGNUMBER_EXPONENT = 10_000;

export function gcd(a: bigint, b: bigint): bigint {
  let x = absolute(a);
  let y = absolute(b);
  while (y) [x, y] = [y, x % y];
  return x;
}

export function lcm(a: bigint, b: bigint): bigint {
  return (a / gcd(a, b)) * b;
}

/** The least common denominator of the rows. */
export function rowsDenominator(rows: readonly ExactRow[]): bigint {
  return rows.reduce((d, row) => lcm(d, row.denominator), 1n);
}

/** `value` in lowest terms. */
export function reduced({ re, im, denominator }: GaussianRational): GaussianRational {
  const factor = gcd(gcd(re, im), denominator);
  return factor === 1n
    ? { re, im, denominator }
    : { re: re / factor, im: im / factor, denominator: denominator / factor };
}

/** The exact value of a finite 64-bit float, of any size. */
function floatRational(value: number): GaussianRational {
  let scaled = value;
  let halvings = 0;
  for (; !Number.isInteger(scaled); scaled *= 2) halvings++;
  return { re: BigInt(scaled), im: 0n, denominator: 1n << BigInt(halvings) };
}

function bigNumberRational(value: BigNumber): GaussianRational {
  const [mantissa = '', exponent] = value.toExponential().split('e');
  const [whole = '', decimals = ''] = mantissa.split('.');
  const shift = Number(exponent) - decimals.length;
  if (Math.abs(shift) > MAX_BIGNUMBER_EXPONENT) {
    throw new FractionResultError('fraction_unsupported', 'A BigNumber entry is too large.');
  }
  const digits = BigInt(whole + decimals);
  return shift < 0
    ? { re: digits, im: 0n, denominator: 10n ** BigInt(-shift) }
    : { re: digits * 10n ** BigInt(shift), im: 0n, denominator: 1n };
}

/**
 * Read a matrix's rows exactly, or return `undefined` when an entry has no exact
 * value: a unit or text, an infinite or NaN number, or a Complex part past the safe
 * integers. A boolean or a numeric string counts as the number math.js converts it to.
 */
export function readMatrix(
  rows: readonly (readonly unknown[])[],
  exact: ComplexRationals,
): ExactMatrix | undefined {
  const kinds: EntryKinds = {
    big: false,
    complex: false,
    fraction: false,
    nonreal: false,
    rounded: false,
  };
  const read = (entry: unknown): GaussianRational | undefined => {
    if (isFraction(entry)) {
      kinds.fraction = true;
      return { re: entry.s * entry.n, im: 0n, denominator: entry.d };
    }
    if (isComplex(entry)) {
      const safe = (part: number) => Math.abs(part) <= Number.MAX_SAFE_INTEGER;
      if (!safe(entry.re) || !safe(entry.im)) return undefined;
      const { re, im } = exact.rational(entry);
      kinds.complex = true;
      if (im.n !== 0n) kinds.nonreal = true;
      return { re: re.s * re.n * im.d, im: im.s * im.n * re.d, denominator: re.d * im.d };
    }
    if (isBigNumber(entry)) {
      kinds.big = true;
      return entry.isFinite() ? bigNumberRational(entry) : undefined;
    }
    if (!['number', 'boolean', 'string'].includes(typeof entry)) return undefined;
    const value = Number(entry);
    if (!Number.isFinite(value)) return undefined;
    if (!Number.isSafeInteger(value)) kinds.rounded = true;
    return floatRational(value);
  };
  const exactRows: ExactRow[] = [];
  for (const row of rows) {
    const nonzero: (GaussianRational & { column: number })[] = [];
    let denominator = 1n;
    for (let column = 0; column < row.length; column++) {
      if (row[column] === 0) continue;
      const value = read(row[column]);
      if (!value) return undefined;
      if (value.re === 0n && value.im === 0n) continue;
      const lowest = reduced(value);
      if (lowest.denominator !== 1n) denominator = lcm(denominator, lowest.denominator);
      nonzero.push({ ...lowest, column });
    }
    const entries = nonzero.map(({ column, re, im, denominator: own }) => {
      const scale = denominator / own;
      return { column, re: re * scale, im: im * scale };
    });
    exactRows.push({ denominator, entries });
  }
  return { rows: exactRows, kinds };
}

/** Write an exact value as a Complex whose float parts equal it; the call fails when none do. */
export function complexWriter(
  math: MathJsInstance,
  exact: ComplexRationals,
): (value: GaussianRational) => Complex {
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  return ({ re, im, denominator }) =>
    exact.settle(
      exact.hold({
        re: new FractionType(re, denominator),
        im: new FractionType(im, denominator),
      }),
    );
}

/**
 * The `kinds` to write these values with, as one result. math.js cannot add or order a
 * BigNumber and a Fraction, so when any value of a BigNumber matrix has no finite
 * decimal expansion, all of them are written as if from a matrix of Fractions.
 */
export function resultKinds(kinds: EntryKinds, values: readonly GaussianRational[]): EntryKinds {
  const isDecimal = (value: GaussianRational) => {
    const { re, denominator } = reduced(value);
    return value.im !== 0n || decimalExpansion(re, denominator) !== undefined;
  };
  return kinds.big && !values.every(isDecimal) ? { ...kinds, big: false } : kinds;
}

/**
 * Turn an exact value computed from a matrix with these `kinds` of entries into the
 * math.js value that stands for it:
 *
 * - A value that is not real is a Complex. Its parts settle as elsewhere: floats equal
 *   them, or the call fails.
 * - From a matrix with a rounded float entry, a `number`, the nearest float when none
 *   is equal. One that would round to an integer fails, since an integer reads as exact.
 * - From a BigNumber matrix, a BigNumber when the value has a finite decimal expansion
 *   (see {@link resultKinds} for several values).
 * - Otherwise a Fraction.
 *
 * `integers` names the type of an integer that a float holds, in place of a Fraction;
 * "Complex" also takes the place of a `number` or BigNumber.
 */
export function entryWriter(
  math: MathJsInstance,
  exact: ComplexRationals,
  kinds: EntryKinds,
  integers: 'Complex' | 'Fraction' | 'number',
): (value: GaussianRational) => number | Fraction | BigNumber | Complex {
  const { Fraction: FractionType, BigNumber: BigNumberType } = math as unknown as {
    BigNumber: DecimalClass;
    Fraction: FractionClass;
  };
  const writeComplex = complexWriter(math, exact);
  return (value) => {
    const lowest = reduced(value);
    const { re, im, denominator } = lowest;
    const fraction = (part: bigint) => new FractionType(part, denominator);
    if (im !== 0n) return writeComplex(lowest);
    const float = exactFloat(re, denominator);
    const integer = denominator === 1n ? float : undefined;
    if (integer !== undefined && integers === 'Complex') return exact.verified(integer, 0);
    if (kinds.rounded) {
      const nearest = float ?? fraction(re).valueOf();
      if (float === undefined && Number.isSafeInteger(nearest)) {
        throw new FractionResultError('fraction_unsupported', 'A rounded value reads as exact.');
      }
      return nearest;
    }
    if (kinds.big) {
      const decimal = decimalExpansion(re, denominator);
      if (decimal !== undefined) return new BigNumberType(decimal);
    }
    return integer !== undefined && integers === 'number' ? integer : fraction(re);
  };
}

/** `n / d`, in lowest terms, as a finite decimal, when `d` has no prime factor but 2 and 5. */
function decimalExpansion(n: bigint, d: bigint): string | undefined {
  let rest = d;
  let places = 0;
  for (const prime of [2n, 5n]) {
    let count = 0;
    for (; rest % prime === 0n; rest /= prime) count++;
    places = Math.max(places, count);
  }
  return rest === 1n ? `${(n * 10n ** BigInt(places)) / d}e-${places}` : undefined;
}

/**
 * The rows and columns of each irreducible diagonal block of a square matrix: the
 * strongly connected components of the graph with an edge i → j for each nonzero
 * entry (i, j). Ordering the rows and columns by component makes the matrix block
 * triangular, so its characteristic polynomial is the product of the blocks'. A
 * diagonal or triangular matrix has only 1×1 blocks.
 */
export function diagonalBlocks(rows: readonly ExactRow[]): number[][] {
  // Tarjan's algorithm on an explicit stack: a path can visit every row.
  const blocks: number[][] = [];
  const order = new Array<number>(rows.length).fill(-1);
  const low = new Array<number>(rows.length).fill(0);
  const open: number[] = [];
  const isOpen = new Array<boolean>(rows.length).fill(false);
  let visited = 0;
  for (let root = 0; root < rows.length; root++) {
    if (order[root] !== -1) continue;
    const path: { next: number; row: number }[] = [{ row: root, next: 0 }];
    while (path.length > 0) {
      const step = path.at(-1) as { next: number; row: number };
      const { row } = step;
      if (step.next === 0) {
        order[row] = low[row] = visited++;
        open.push(row);
        isOpen[row] = true;
      }
      const edge = rows[row]?.entries[step.next++];
      if (edge) {
        const { column } = edge;
        if (order[column] === -1) path.push({ row: column, next: 0 });
        else if (isOpen[column]) low[row] = Math.min(low[row] as number, order[column] as number);
        continue;
      }
      path.pop();
      const parent = path.at(-1)?.row;
      if (parent !== undefined) low[parent] = Math.min(low[parent] as number, low[row] as number);
      if (low[row] === order[row]) {
        const block = open.splice(open.lastIndexOf(row));
        for (const member of block) isOpen[member] = false;
        blocks.push(block);
      }
    }
  }
  return blocks;
}

/** The square submatrix on these rows and columns, each row over its own lowest denominator. */
export function submatrix(rows: readonly ExactRow[], block: readonly number[]): ExactRow[] {
  const position = new Map(block.map((row, i) => [row, i]));
  return block.map((index) => {
    const { denominator, entries } = rows[index] as ExactRow;
    const inside = entries.flatMap(({ column, re, im }) => {
      const at = position.get(column);
      return at === undefined ? [] : [{ column: at, re, im }];
    });
    const factor = inside.reduce((g, { re, im }) => gcd(g, gcd(re, im)), denominator);
    if (factor === 1n) return { denominator, entries: inside };
    return {
      denominator: denominator / factor,
      entries: inside.map(({ column, re, im }) => ({
        column,
        re: re / factor,
        im: im / factor,
      })),
    };
  });
}
