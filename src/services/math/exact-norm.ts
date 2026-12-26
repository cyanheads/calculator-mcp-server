/**
 * @fileoverview Exact `norm` under numericType "Fraction". Every order is computed from
 * the entries' exact values, over integers scaled to one common denominator, and is
 * either rational or refused. math.js's own `norm` keeps the collections that have no
 * exact value here: units, BigNumbers, and floats with no equal Fraction. An integer
 * float result is checked against the original binary values before it escapes.
 * @module services/math/exact-norm
 */

import {
  all,
  type BigNumber,
  type FactoryFunctionMap,
  type Fraction,
  isBigNumber,
  isComplex,
  isFraction,
  isMatrix,
  type MathArray,
  type MathJsInstance,
  type Matrix,
} from 'mathjs';
import {
  binaryScale,
  type ComplexRationals,
  checkedPart,
  complexMagnitude,
  exactPart,
  inexactComplex,
  isExactComplex,
  scaled,
} from './complex-rational.js';
import { absolute, bitLength, exactIntegerRoot, integerRootFloor, log2 } from './exact-integers.js';
import { gcd, lcm } from './exact-matrix.js';
import { exactScalars, isSimple, type SignedRatio } from './exact-scalar.js';
import { type IntegerEntry, integerSpectralNorm } from './exact-singular-value.js';
import { FractionResultError } from './fraction-failure.js';
import { lazyFactory } from './lazy-factory.js';
import {
  COLLECTION_PARAM,
  type FractionClass,
  type Impl,
  type NamedFactory,
  type TypedFunction,
} from './mathjs-internals.js';
import { assertDigits, MAX_STRING_LENGTH } from './size-guard.js';

/** A nonnegative rational `n / d`, not always in lowest terms. */
interface Ratio {
  readonly d: bigint;
  readonly n: bigint;
}

/** An entry's exact value, `(re + im·i) / d`, and its place in the collection. */
interface ExactEntry {
  readonly column: number;
  /** Whether math.js holds the entry as a Complex, a real one included. */
  readonly complex: boolean;
  readonly d: bigint;
  /** Whether math.js holds the entry as a Fraction, which makes a result one. */
  readonly fraction: boolean;
  readonly im: bigint;
  readonly re: bigint;
  /** Whether a rounded float went into the entry, a Complex such as `i·pi`. */
  readonly rounded: boolean;
  readonly row: number;
}

/** `|x|` as `|x|^degree = n / d`: squared only when `|x|` itself is irrational. */
interface Magnitude extends Ratio {
  readonly degree: 1n | 2n;
  readonly fraction: boolean;
  readonly rounded: boolean;
}

/** A norm's exact value, whether it is a Fraction even when it is whole, and whether a rounded float went into it. */
interface NormValue extends Ratio {
  readonly fraction: boolean;
  readonly rounded: boolean;
}

const ZERO: NormValue = { n: 0n, d: 1n, fraction: false, rounded: false };

/** Bits an irrational magnitude keeps when it is rounded down to compare a sum with a rational one. */
const COMPARISON_BITS = 64n;

function irrationalNorm(): never {
  throw new FractionResultError('fraction_unsupported', 'The norm is irrational.');
}

/**
 * The `norm` signatures a Fraction instance adds to math.js's: a scalar's magnitude, and
 * every collection form, with a Fraction order beside math.js's number and string ones.
 * Call it before the checked complex arithmetic is imported, so math.js's own `norm`
 * keeps its float scalars.
 */
export function exactNormSignatures(math: MathJsInstance, exact: ComplexRationals) {
  const floatNorm = (math as unknown as Record<string, TypedFunction>).norm as TypedFunction;
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const { ofFloat, ofReal } = exactScalars(math);
  /**
   * Every entry's exact value, or `undefined` when one has none here. A BigNumber has
   * one only beside a Complex, in a sum of squares: `readsBigNumbers` says the order
   * takes one.
   */
  const exactEntries = (
    matrix: Matrix,
    readsBigNumbers: boolean,
    binary = false,
  ): ExactEntry[] | undefined => {
    const entries: ExactEntry[] = [];
    const bigNumbers: { column: number; entry: BigNumber; row: number }[] = [];
    let complex = false;
    let readable = true;
    const addReal = (
      row: number,
      column: number,
      [re, d]: SignedRatio,
      fraction: boolean,
      rounded = false,
    ) => entries.push({ row, column, re, im: 0n, d, fraction, complex: false, rounded });
    matrix.forEach((entry: unknown, index: unknown) => {
      const [row = 0, column = 0] = index as number[];
      if (isComplex(entry)) {
        complex = true;
        const d = binaryScale(entry.re, entry.im);
        const [re, im] = [scaled(entry.re, d), scaled(entry.im, d)];
        const rounded = !isExactComplex(entry);
        entries.push({ row, column, re, im, d, fraction: false, complex: true, rounded });
      } else if (binary && typeof entry === 'number' && Number.isFinite(entry)) {
        const d = Number.isInteger(entry) ? 1n : binaryScale(entry);
        addReal(row, column, [scaled(entry, d), d], false, true);
      } else if (isBigNumber(entry)) {
        bigNumbers.push({ row, column, entry });
      } else {
        const value = ofReal(entry);
        if (value) addReal(row, column, value, isFraction(entry));
        else readable = false;
      }
    }, true);
    if (!readable || (bigNumbers.length > 0 && !(complex && readsBigNumbers))) return undefined;
    for (const { row, column, entry } of bigNumbers) {
      const value = exactPart(entry);
      const d = binaryScale(value);
      addReal(row, column, [scaled(value, d), d], false);
    }
    return entries;
  };
  /** The order as `inf`, `-inf`, `fro`, or an exact exponent; `undefined` for any other argument. */
  const readOrder = (order: unknown): '-inf' | 'fro' | 'inf' | Fraction | undefined => {
    if (order === undefined) return new FractionType(2n);
    if (order === Number.POSITIVE_INFINITY || order === 'inf') return 'inf';
    if (order === Number.NEGATIVE_INFINITY || order === '-inf') return '-inf';
    if (order === 'fro' || isFraction(order)) return order;
    return typeof order === 'number' ? ofFloat(order) : undefined;
  };
  /** math.js's own result. A Complex entry is checked first, so its rounded magnitude is not used. */
  const inFloats = (
    input: MathArray | Matrix,
    matrix: Matrix,
    order: unknown,
    squares: boolean,
  ) => {
    const argument = isFraction(order) ? order.valueOf() : order;
    const result = argument === undefined ? floatNorm(input) : floatNorm(input, argument);
    matrix.forEach((entry: unknown) => {
      if (!isComplex(entry)) return;
      if (squares) inexactComplex();
      checkedPart(...complexMagnitude(entry));
    }, true);
    return result;
  };
  /**
   * A norm as a Fraction, or as a number when it is a safe integer and no entry was a
   * Fraction. One that a rounded float went into is a number, except a simple fraction
   * beside a Fraction entry: nothing rounded in the 7/2 of `[number(3.5)*i, 0]`.
   */
  const asScalar = ({ n, d, fraction, rounded }: NormValue): number | Fraction => {
    if (fraction) {
      const value = new FractionType(n, d);
      if (!rounded || isSimple(value)) return value;
    }
    return rounded ? exact.roundedValue(n, d) : exact.realValue(n, d);
  };

  const collectionNorm = (input: MathArray | Matrix, order?: unknown, convergence = false) => {
    const matrix = isMatrix(input) ? input : math.matrix(input);
    const [rows, columns, ...further] = matrix.size() as [number, number?, ...number[]];
    // math.js has no norm for more than two dimensions, and returns undefined.
    if (further.length > 0) return floatNorm(input);
    const isVector = columns === undefined;
    if (!isVector && !(rows && columns)) throw new RangeError('Invalid matrix dimensions');
    const p = readOrder(order);
    const squares = p === 'fro' || (isFraction(p) && p.equals(2));
    if (!isVector) {
      if (isFraction(p) && !squares && !p.equals(1)) {
        throw new Error(`Unsupported parameter value ${p.toFraction()}`);
      }
      if (isFraction(p) && squares && rows !== columns) {
        throw new RangeError('Invalid matrix dimensions');
      }
    }
    if (!isVector && p === '-inf') return inFloats(input, matrix, order, squares);
    let entries = p === undefined ? undefined : exactEntries(matrix, squares);
    let candidate: number | undefined;
    if (!entries) {
      /**
       * A vector extremum selects an entry. Compare the binary values directly, since
       * math.js tolerates near-ties and can overwrite a leading zero. For sums and
       * roots, keep nonintegral floats on the fast path used by Schur iteration.
       */
      if (isVector && (p === 'inf' || p === '-inf')) {
        entries = exactEntries(matrix, false, true);
        if (!entries) return inFloats(input, matrix, order, squares);
      } else {
        const result = inFloats(input, matrix, order, squares);
        if (convergence || typeof result !== 'number' || !Number.isSafeInteger(result))
          return result;
        candidate = result;
        entries = exactEntries(matrix, squares, true);
        if (!entries) throw new FractionResultError('fraction_unsupported', 'Cannot verify norm.');
      }
    }
    const settle = (value: NormValue) => {
      if (candidate === undefined) return asScalar(value);
      if (value.n === BigInt(candidate) * value.d) return candidate;
      throw new FractionResultError('fraction_unsupported', 'The norm rounded to an integer.');
    };
    if (p === undefined) {
      // With an inexact exponent only a single nonzero magnitude is independent of p.
      const nonzero = entries.filter(({ re, im }) => re !== 0n || im !== 0n);
      if (typeof order === 'number' && order < 0 && nonzero.length < entries.length)
        return settle(ZERO);
      if (nonzero.length > 1)
        throw new FractionResultError('fraction_unsupported', 'Cannot verify the norm order.');
      return settle(extremeMagnitude(nonzero.map(magnitudeOf), 'inf'));
    }

    if (!isVector) {
      if (p === 'fro') {
        const value = powerNorm(entries.map(magnitudeOf), new FractionType(2n));
        // math.js multiplies a Complex by its conjugate, so its sum is a Complex.
        const complex = entries.some((entry) => entry.complex);
        return settle(complex ? { ...value, fraction: false } : value);
      }
      if (squares) return settle(spectralNorm(rows, entries));
      return settle(largestSum(entries, p === 'inf' ? 'row' : 'column'));
    }
    const magnitudes = entries.map(magnitudeOf);
    if (p === 'inf' || p === '-inf') return settle(extremeMagnitude(magnitudes, p));
    const exponent = p === 'fro' ? new FractionType(2n) : p;
    if (exponent.n === 0n) return Number.POSITIVE_INFINITY;
    // A zero entry's negative power is infinite, and so is an empty sum's.
    if (exponent.s < 0n && magnitudes.length === 0) return Number.POSITIVE_INFINITY;
    return settle(powerNorm(magnitudes, exponent));
  };

  const signatures: Record<string, Impl> = {
    Complex: exact.magnitude,
    Fraction: (x: Fraction) => x.abs(),
  };
  for (const signature of Object.keys(floatNorm.signatures)) {
    if (!COLLECTION_PARAM.test(signature)) continue;
    signatures[signature] = collectionNorm;
    if (!signature.includes(',')) signatures[`${signature},Fraction`] = collectionNorm;
  }
  /**
   * Schur only compares its internal norm with 1e-4. An iterate can round to a
   * whole number without changing that decision. Keep this private convergence
   * test in floats while resolving the other dependencies against the guards.
   */
  const original = (all as FactoryFunctionMap).createSchur as unknown as NamedFactory;
  const schur = lazyFactory(original.fn, original.dependencies, (deps) =>
    original({
      ...deps,
      norm: (input: MathArray | Matrix) => collectionNorm(input, undefined, true),
    }),
  );
  return { normSignatures: signatures, schur };
}

function magnitudeOf({ re, im, d, fraction, rounded }: ExactEntry): Magnitude {
  if (im === 0n) return { n: absolute(re), d, degree: 1n, fraction, rounded };
  const square = re * re + im * im;
  const root = exactIntegerRoot(square, 2n);
  return root === undefined
    ? { n: square, d: d * d, degree: 2n, fraction, rounded }
    : { n: root, d, degree: 1n, fraction, rounded };
}

/** Sign of `|x|` less `|y|`. */
function compareMagnitudes(x: Magnitude, y: Magnitude): number {
  const degree = x.degree === y.degree ? 1n : 2n;
  const raise = (part: bigint, own: bigint) => (own === 1n ? part ** degree : part);
  const difference =
    raise(x.n, x.degree) * raise(y.d, y.degree) - raise(y.n, y.degree) * raise(x.d, x.degree);
  return difference > 0n ? 1 : difference < 0n ? -1 : 0;
}

/** The largest or smallest magnitude; the type is that of the first entry to reach it. */
function extremeMagnitude(magnitudes: readonly Magnitude[], order: '-inf' | 'inf'): NormValue {
  const start: Magnitude = { ...ZERO, degree: 1n };
  let extreme = order === 'inf' ? start : (magnitudes[0] ?? start);
  for (const magnitude of magnitudes) {
    const sign = compareMagnitudes(magnitude, extreme);
    if (order === 'inf' ? sign > 0 : sign < 0) extreme = magnitude;
  }
  return extreme.degree === 1n ? extreme : irrationalNorm();
}

/**
 * The largest sum of magnitudes over a matrix's rows or columns. Its type is the one
 * the running sum had when it first reached that value, as math.js adds them. A sum with
 * an irrational term is irrational, so it only has to be told apart from the largest
 * rational one: its terms are rounded down by less than 2^-64 of their value, and a sum
 * that comes that close is refused.
 */
function largestSum(entries: readonly ExactEntry[], side: 'column' | 'row'): NormValue {
  const terms = entries.map((entry) => {
    const { n, d, degree, fraction, rounded } = magnitudeOf(entry);
    const group = entry[side];
    if (degree === 1n) return { group, n, d, fraction, rounded, rational: true };
    const shifted = (n * d) << (2n * COMPARISON_BITS);
    const floor = integerRootFloor(shifted, 2n, bitLength(shifted));
    return { group, n: floor, d: d << COMPARISON_BITS, fraction, rounded, rational: false };
  });
  const denominator = commonDenominator(terms);
  interface Sum {
    fraction: boolean;
    n: bigint;
    rational: boolean;
    rounded: boolean;
  }
  const sums = new Map<number, Sum>();
  let largest: Omit<Sum, 'rational'> = { n: 0n, fraction: false, rounded: false };
  for (const { group, n, d, fraction, rounded, rational } of terms) {
    let sum = sums.get(group);
    if (!sum) {
      sum = { n: 0n, fraction: false, rounded: false, rational: true };
      sums.set(group, sum);
    }
    sum.n += d === denominator ? n : n * (denominator / d);
    sum.fraction ||= fraction;
    sum.rounded ||= rounded;
    sum.rational &&= rational;
    if (sum.rational && sum.n > largest.n) {
      largest = { n: sum.n, fraction: sum.fraction, rounded: sum.rounded };
    }
  }
  for (const { n, rational } of sums.values()) {
    if (!rational && n + (n >> (COMPARISON_BITS - 1n)) + 1n > largest.n) irrationalNorm();
  }
  return { ...largest, d: denominator };
}

/** The spectral norm of a square matrix: a rational multiple of an integer matrix's largest singular value. */
function spectralNorm(size: number, entries: readonly ExactEntry[]): NormValue {
  const denominator = commonDenominator(entries);
  let factor = 0n;
  let complex = false;
  const integers = entries.map(({ row, column, re, im, d }) => {
    const scale = denominator / d;
    if (im !== 0n) complex = true;
    factor = gcd(gcd(factor, re * scale), im * scale);
    return { row, column, re: re * scale, im: im * scale };
  });
  if (factor === 0n) return ZERO;
  const cells: IntegerEntry[] = [];
  const add = (row: number, column: number, value: bigint) => {
    if (value !== 0n) cells.push([row, column, value / factor]);
  };
  for (const { row, column, re, im } of integers) {
    add(row, column, re);
    // A + Bi has the singular values of the real matrix [A, −B; B, A], each once more.
    if (!complex) continue;
    add(row + size, column + size, re);
    add(row, column + size, -im);
    add(row + size, column, im);
  }
  const value = integerSpectralNorm(complex ? 2 * size : size, cells) ?? irrationalNorm();
  const rounded = entries.some((entry) => entry.rounded);
  return { n: factor * value, d: denominator, fraction: false, rounded };
}

/**
 * `(Σ|x|^p)^(1/p)` for `p ≠ 0`, or a failure when it is irrational. With |p| = a/b in
 * lowest terms and the magnitudes as g/l times integers with no common factor, a
 * rational value needs each of them to be a perfect b-th power uᵇ: roots of different
 * rationals add up to a rational multiple of one of them only when they are all
 * rational multiples of it. The value is then g/l · (Σuᵃ)^(b/a). A negative order is the
 * reciprocal of the positive one over the reciprocals, and zero beside a zero entry.
 */
function powerNorm(all: readonly Magnitude[], p: Fraction): NormValue {
  const fraction = all.some((magnitude) => magnitude.fraction);
  const rounded = all.some((magnitude) => magnitude.rounded);
  const magnitudes = all.filter(({ n }) => n !== 0n);
  const inverse = p.s < 0n;
  if (magnitudes.length === 0 || (inverse && magnitudes.length < all.length)) {
    return { ...ZERO, fraction };
  }
  // An irrational magnitude puts every one, and the value, to its square.
  const degree = magnitudes.some((magnitude) => magnitude.degree === 2n) ? 2n : 1n;
  const common = gcd(p.n, p.d * degree);
  const a = p.n / common;
  const b = (p.d * degree) / common;
  const terms = magnitudes.map((magnitude): Ratio => {
    const power = degree / magnitude.degree;
    const n = magnitude.n ** power;
    const d = magnitude.d ** power;
    return inverse ? { n: d, d: n } : { n, d };
  });
  const denominator = commonDenominator(terms);
  // Scaled one at a time: over a long vector the common denominator outgrows every entry.
  const integerOf = ({ n, d }: Ratio) => (d === denominator ? n : n * (denominator / d));
  let factor = 0n;
  let largest = 0n;
  for (const term of terms) {
    const integer = integerOf(term);
    if (factor !== 1n) factor = gcd(factor, integer);
    if (integer > largest) largest = integer;
  }
  assertPowerDigits(largest / factor, a, b);
  let sum = 0n;
  for (const term of terms) {
    const integer = integerOf(term);
    const root = exactIntegerRoot(factor === 1n ? integer : integer / factor, b);
    if (root === undefined) irrationalNorm();
    sum += root ** a;
  }
  const root = exactIntegerRoot(sum, a) ?? irrationalNorm();
  assertPowerDigits(root, b, 1n);
  const n = factor * root ** b;
  const value = inverse ? { n: denominator, d: n } : { n, d: denominator };
  if (degree === 1n) return { ...value, fraction, rounded };
  const divisor = gcd(value.n, value.d);
  const rootN = exactIntegerRoot(value.n / divisor, 2n);
  const rootD = exactIntegerRoot(value.d / divisor, 2n);
  if (rootN === undefined || rootD === undefined) irrationalNorm();
  return { n: rootN, d: rootD, fraction, rounded };
}

const commonDenominator = (ratios: readonly Pick<Ratio, 'd'>[]): bigint =>
  ratios.reduce(
    (product, { d }) => (d === 1n || product % d === 0n ? product : lcm(product, d)),
    1n,
  );

/** Fail before `x ^ (a/b)` is computed when it would pass the digit limit. */
function assertPowerDigits(x: bigint, a: bigint, b: bigint): void {
  if (x < 2n) return;
  const digits = Math.floor((Number(a) / Number(b)) * log2(x, bitLength(x)) * Math.log10(2)) + 1;
  if (digits > MAX_STRING_LENGTH) assertDigits('norm', digits);
}
