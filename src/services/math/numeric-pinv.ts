/**
 * @fileoverview Numeric Moore–Penrose pseudoinverse (`pinv`) for `number`,
 * `BigNumber`, `Complex`, and explicit `Fraction` inputs, replacing math.js's
 * unpivoted, unscaled implementation. Complete pivoting isolates the scales
 * in a diagonal factor. Thin Householder QR solves the remaining full-rank
 * factors in the original Euclidean metric.
 * @module services/math/numeric-pinv
 */

import {
  type BigNumber,
  type Complex,
  type Fraction,
  isBigNumber,
  isComplex,
  isFraction,
  isMatrix,
  isSparseMatrix,
} from 'mathjs';
import { checkEvaluationDeadline } from './evaluation-deadline.js';
import { lazyFactory } from './lazy-factory.js';
import type {
  ComplexClass,
  DecimalClass,
  FractionClass,
  Typed,
  TypedFunction,
} from './mathjs-internals.js';

/** Math.js dependency names required by {@link buildNumericPinv}. */
export const NUMERIC_PINV_DEPENDENCIES = [
  'typed',
  'matrix',
  'ctranspose',
  'divideScalar',
  'addScalar',
  'subtractScalar',
  'multiplyScalar',
  'conj',
  'unaryMinus',
  'dot',
  'dotDivide',
  'BigNumber',
  'Complex',
  'SparseMatrix',
  'config',
] as const;

type CloneableDecimal = DecimalClass & { clone(config: { precision: number }): DecimalClass };

interface NumericPinvDeps {
  addScalar: TypedFunction;
  BigNumber: CloneableDecimal;
  Complex: ComplexClass;
  config: { number: string };
  conj: TypedFunction;
  ctranspose: TypedFunction;
  divideScalar: TypedFunction;
  dot: TypedFunction;
  dotDivide: TypedFunction;
  matrix(items: unknown[], storage?: string): unknown;
  multiplyScalar: TypedFunction;
  SparseMatrix: new (data: {
    index: number[];
    ptr: number[];
    size: number[];
    values: unknown[];
  }) => unknown;
  subtractScalar: TypedFunction;
  typed: Typed & { convert(value: unknown, type: string): unknown };
  unaryMinus: TypedFunction;
}

/**
 * Scalar and real-norm arithmetic for one numeric domain (`number`, `BigNumber`,
 * or `Complex`). Keeping norms in `R` avoids converting `BigNumber` values to
 * 64-bit floats and keeps complex arithmetic on the math.js instance's own
 * checked operators.
 */
interface FieldOps<T, R> {
  abs(a: T): R;
  absSq(a: T): R;
  add(a: T, b: T): T;
  addReal(a: R, b: R): R;
  conj(a: T): T;
  div(a: T, b: T): T;
  divReal(a: T, r: R): T;
  divRealReal(a: R, b: R): R;
  readonly eps: R;
  fromIntReal(n: number): R;
  gtReal(a: R, b: R): boolean;
  /** Phase-aligned Householder target `α` with `|α| = sigma` avoiding cancellation in `x0 - α`. */
  householderAlpha(x0: T, sigma: R): T;
  isZeroReal(a: R): boolean;
  lteReal(a: R, b: R): boolean;
  mul(a: T, b: T): T;
  mulReal(a: T, r: R): T;
  mulRealReal(a: R, b: R): R;
  neg(a: T): T;
  /** Canonicalize `-0` to `0` without stripping checked-Complex metadata. */
  normalizeOutput(a: T): T;
  readonly one: T;
  /** Exact power-of-2 (float/Complex) or power-of-10 (BigNumber) scale for `maxAbs > 0`. */
  powerScale(maxAbs: R): R;
  readonly realZero: R;
  sqrtReal(a: R): R;
  sub(a: T, b: T): T;
  readonly zero: T;
}

interface Reflector<T, R> {
  readonly beta: R;
  readonly start: number;
  readonly v: readonly T[];
}

interface QRResult<T> {
  readonly q: T[][];
  readonly r: T[][];
}

/** Lazy factory for the numeric `pinv` override on `number` and `BigNumber` instances. */
export function numericPinv(): unknown {
  return lazyFactory('pinv', [...NUMERIC_PINV_DEPENDENCIES], buildNumericPinv);
}

/**
 * Build the numeric `pinv` typed function from resolved math.js dependencies.
 * Shared by {@link numericPinv} and {@link exactPinv}'s fallback path.
 */
export function buildNumericPinv(dependencies: Record<string, unknown>): TypedFunction {
  const deps = dependencies as unknown as NumericPinvDeps;
  const { ctranspose, divideScalar, matrix, typed } = deps;

  const pinvCollection = (x: unknown): unknown => {
    const size = isMatrix(x) ? x.size() : arraySize(x);
    if (size.length === 1) {
      const n = size[0] as number;
      if (n === 0) return ctranspose(x);
      const raw = (isMatrix(x) ? x.valueOf() : x) as unknown[];
      if (!isMatrix(x) && raw.some(Array.isArray)) {
        throw new RangeError(`Matrix must be two dimensional (size: [${size.join(', ')}])`);
      }
      const result = pinv1D(raw, x, deps);
      if (result === null) return ctranspose(x);
      return isMatrix(x) ? matrix(result, x.storage()) : result;
    }
    if (size.length === 2) {
      const [rows, cols] = size as [number, number];
      if (rows === 0 || cols === 0) return ctranspose(x);
      const raw = (isMatrix(x) ? x.toArray() : x) as unknown[][];
      if (!isMatrix(x) && !raw.every((row) => Array.isArray(row) && row.length === cols)) {
        throw new RangeError(`Matrix must be two dimensional (size: [${size.join(', ')}])`);
      }
      const result = pinv2D(raw, rows, cols, deps);
      if (result === null) return ctranspose(x);
      if (isSparseMatrix(x)) {
        // The sparse array constructor tests approximate equality with zero, erasing small reciprocals.
        const index: number[] = [];
        const ptr = [0];
        const values: unknown[] = [];
        for (let j = 0; j < rows; j++) {
          for (let i = 0; i < cols; i++) {
            const value = (result[i] as unknown[])[j];
            if (isExactZero(value)) continue;
            index.push(i);
            values.push(value);
          }
          ptr.push(index.length);
        }
        return new deps.SparseMatrix({ index, ptr, size: [cols, rows], values });
      }
      return isMatrix(x) ? matrix(result, x.storage()) : result;
    }
    throw new RangeError(`Matrix must be two dimensional (size: [${size.join(', ')}])`);
  };

  return typed('pinv', {
    'Array | Matrix': pinvCollection,
    any: (x: unknown) => {
      if (isExactZero(x)) return cloneZeroScalar(x);
      return divideScalar(1, x);
    },
  });
}

/** Compute the shape of a nested plain JavaScript array. */
function arraySize(x: unknown): number[] {
  const size: number[] = [];
  let cur = x;
  while (Array.isArray(cur)) {
    size.push(cur.length);
    cur = cur[0];
  }
  return size;
}

/** Exact mathematical zero check without floating-point tolerance. */
function isExactZero(x: unknown): boolean {
  if (typeof x === 'number') return x === 0;
  if (isBigNumber(x)) return x.isZero();
  if (isComplex(x)) return x.re === 0 && x.im === 0;
  if (isFraction(x)) return x.n === 0n;
  if (typeof x === 'bigint') return x === 0n;
  if (typeof x === 'boolean') return x === false;
  return false;
}

/** Return a canonical zero scalar preserving its numeric type (normalizing `-0` to `0`). */
function cloneZeroScalar(x: unknown): unknown {
  if (typeof x === 'number') return 0;
  if (isBigNumber(x)) return new (x.constructor as DecimalClass)(0);
  if (isComplex(x)) return x.clone();
  if (isFraction(x)) return x.clone();
  return x;
}

function isNonFinite(x: unknown): boolean {
  if (typeof x === 'number') return !Number.isFinite(x);
  if (isBigNumber(x)) return !x.isFinite();
  if (isComplex(x)) return !Number.isFinite(x.re) || !Number.isFinite(x.im);
  return false;
}

interface EntryClassification {
  allZero: boolean;
  firstBig: BigNumber | undefined;
  firstFraction: Fraction | undefined;
  hasComplex: boolean;
  hasNonFinite: boolean;
  hasOther: boolean;
}

function classifyEntries(entries: Iterable<unknown>): EntryClassification {
  const info: EntryClassification = {
    allZero: true,
    firstBig: undefined,
    firstFraction: undefined,
    hasComplex: false,
    hasNonFinite: false,
    hasOther: false,
  };
  for (const entry of entries) {
    if (isNonFinite(entry)) {
      info.hasNonFinite = true;
      info.allZero = false;
    } else if (!isExactZero(entry)) {
      info.allZero = false;
    }
    if (isComplex(entry)) {
      info.hasComplex = true;
    } else if (isBigNumber(entry)) {
      info.firstBig ??= entry;
    } else if (isFraction(entry)) {
      info.firstFraction ??= entry;
    } else if (typeof entry !== 'number' && typeof entry !== 'boolean') {
      info.hasOther = true;
    }
  }
  return info;
}

/** Exact power-of-2 scale factor clamped to normal IEEE 754 exponents. */
function floatPowerScale(maxAbs: number): number {
  const exp = Math.max(-1022, Math.min(1023, Math.floor(Math.log2(maxAbs))));
  return 2 ** exp;
}

const NUMBER_OPS: FieldOps<number, number> = {
  zero: 0,
  one: 1,
  realZero: 0,
  eps: Number.EPSILON,
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  div: (a, b) => a / b,
  neg: (a) => -a,
  conj: (a) => a,
  mulReal: (a, r) => a * r,
  divReal: (a, r) => a / r,
  absSq: (a) => a * a,
  abs: (a) => Math.abs(a),
  addReal: (a, b) => a + b,
  mulRealReal: (a, b) => a * b,
  divRealReal: (a, b) => a / b,
  sqrtReal: (a) => Math.sqrt(a),
  gtReal: (a, b) => a > b,
  lteReal: (a, b) => a <= b,
  isZeroReal: (a) => a === 0,
  fromIntReal: (n) => n,
  householderAlpha: (x0, sigma) => (x0 < 0 ? sigma : -sigma),
  powerScale: floatPowerScale,
  normalizeOutput: (a) => (a === 0 ? 0 : a),
};

function bigNumberOps(Decimal: DecimalClass, epsilon?: BigNumber): FieldOps<BigNumber, BigNumber> {
  const zero = new Decimal(0);
  const one = new Decimal(1);
  const ten = new Decimal(10);
  const eps = epsilon ?? ten.pow(1 - Decimal.precision);
  return {
    zero,
    one,
    realZero: zero,
    eps,
    add: (a, b) => a.plus(b),
    sub: (a, b) => a.minus(b),
    mul: (a, b) => a.times(b),
    div: (a, b) => a.div(b),
    neg: (a) => a.neg(),
    conj: (a) => a,
    mulReal: (a, r) => a.times(r),
    divReal: (a, r) => a.div(r),
    absSq: (a) => a.times(a),
    abs: (a) => a.abs(),
    addReal: (a, b) => a.plus(b),
    mulRealReal: (a, b) => a.times(b),
    divRealReal: (a, b) => a.div(b),
    sqrtReal: (a) => a.sqrt(),
    gtReal: (a, b) => a.gt(b),
    lteReal: (a, b) => a.lte(b),
    isZeroReal: (a) => a.isZero(),
    fromIntReal: (n) => new Decimal(n),
    householderAlpha: (x0, sigma) => (x0.isNegative() ? sigma : sigma.neg()),
    powerScale: (maxAbs) => ten.pow(maxAbs.e),
    normalizeOutput: (a) => (a.isZero() ? zero : a),
  };
}

function complexOps(deps: NumericPinvDeps): FieldOps<Complex, number> {
  const { addScalar, conj, divideScalar, multiplyScalar, subtractScalar, typed, unaryMinus } = deps;
  const zero = typed.convert(0, 'Complex') as Complex;
  const one = typed.convert(1, 'Complex') as Complex;
  const negOne = unaryMinus(one) as Complex;
  return {
    zero,
    one,
    realZero: 0,
    eps: Number.EPSILON,
    add: (a, b) => addScalar(a, b) as Complex,
    sub: (a, b) => subtractScalar(a, b) as Complex,
    mul: (a, b) => multiplyScalar(a, b) as Complex,
    div: (a, b) => divideScalar(a, b) as Complex,
    neg: (a) => unaryMinus(a) as Complex,
    conj: (a) => conj(a) as Complex,
    mulReal: (a, r) => multiplyScalar(a, r) as Complex,
    divReal: (a, r) => divideScalar(a, r) as Complex,
    absSq: (a) => a.re * a.re + a.im * a.im,
    abs: (a) => Math.hypot(a.re, a.im),
    addReal: (a, b) => a + b,
    mulRealReal: (a, b) => a * b,
    divRealReal: (a, b) => a / b,
    sqrtReal: (a) => Math.sqrt(a),
    gtReal: (a, b) => a > b,
    lteReal: (a, b) => a <= b,
    isZeroReal: (a) => a === 0,
    fromIntReal: (n) => n,
    householderAlpha: (x0, sigma) => {
      const a = Math.hypot(x0.re, x0.im);
      if (a === 0) return multiplyScalar(negOne, sigma) as Complex;
      return multiplyScalar(divideScalar(unaryMinus(x0), a), sigma) as Complex;
    },
    powerScale: floatPowerScale,
    normalizeOutput: (a) => {
      if (a.re === 0 && a.im === 0) return zero;
      if (Object.is(a.re, -0) || Object.is(a.im, -0)) return addScalar(a, zero) as Complex;
      return a;
    },
  };
}

/** Convert a mixed 1D/2D entry into `BigNumber`, preserving math.js's >15-digit guard. */
function toBigNumber(entry: unknown, deps: NumericPinvDeps): BigNumber {
  if (isBigNumber(entry)) return entry;
  return deps.typed.convert(entry, 'BigNumber') as BigNumber;
}

/** Convert a mixed 1D/2D entry into `Complex` through the instance's registered conversions. */
function toComplex(entry: unknown, deps: NumericPinvDeps): Complex {
  if (isComplex(entry)) return entry;
  if (typeof entry === 'boolean') return deps.typed.convert(Number(entry), 'Complex') as Complex;
  return deps.typed.convert(entry, 'Complex') as Complex;
}

/** Convert a mixed 1D/2D entry into `Fraction` through the instance's registered conversions. */
function toFraction(entry: unknown, deps: NumericPinvDeps): Fraction {
  if (isFraction(entry)) return entry;
  return deps.typed.convert(entry, 'Fraction') as Fraction;
}

/** Convert a mixed 2D entry into `number` through the instance's registered conversions. */
function toNumber(entry: unknown, deps: NumericPinvDeps): number {
  if (typeof entry === 'number') return entry;
  return deps.typed.convert(entry, 'number') as number;
}

/** Compute the pseudoinverse of a 1D vector, or return `null` when it is all zeros. */
function pinv1D(
  raw: readonly unknown[],
  original: unknown,
  deps: NumericPinvDeps,
): unknown[] | null {
  const info = classifyEntries(raw);
  if (info.allZero) return null;
  if (info.hasNonFinite) {
    const nanValue = info.firstBig ? new deps.BigNumber(Number.NaN) : Number.NaN;
    return raw.map(() => nanValue);
  }
  if (raw.length === 1) return [deps.divideScalar(1, raw[0])];

  if (info.hasComplex) {
    const vec = raw.map((v) => toComplex(v, deps));
    if (vec.some(isNonFinite)) return raw.map(() => Number.NaN);
    return pinv1DField(vec, complexOps(deps));
  }
  if (info.firstBig) {
    const Decimal = info.firstBig.constructor as DecimalClass;
    const vec = raw.map((v) => toBigNumber(v, deps));
    if (vec.some(isNonFinite)) return raw.map(() => new Decimal(Number.NaN));
    return pinv1DField(vec, bigNumberOps(Decimal));
  }
  if (info.firstFraction) {
    const FractionType = info.firstFraction.constructor as FractionClass;
    const vec = raw.map((v) => toFraction(v, deps));
    let normSq = new FractionType(0n);
    for (const v of vec) {
      checkEvaluationDeadline();
      normSq = normSq.add(v.mul(v));
    }
    if (normSq.n === 0n) return vec.map(() => new FractionType(0n));
    return vec.map((v) => {
      checkEvaluationDeadline();
      return v.div(normSq);
    });
  }
  if (info.hasOther) {
    const out = deps.dotDivide(deps.ctranspose(original), deps.dot(original, original));
    return (isMatrix(out) ? out.valueOf() : out) as unknown[];
  }
  return pinv1DField(
    raw.map((v) => Number(v)),
    NUMBER_OPS,
  );
}

/** Maximum element magnitude in `vec`. */
function maxAbsIn<T, R>(vec: readonly T[], ops: FieldOps<T, R>): R {
  let max = ops.realZero;
  for (const v of vec) {
    const a = ops.abs(v);
    if (ops.gtReal(a, max)) max = a;
  }
  return max;
}

/** Scaled 1D pseudoinverse `v⁺ = vᴴ / (vᴴ v)` without overflow or underflow. */
function pinv1DField<T, R>(vec: readonly T[], ops: FieldOps<T, R>): T[] {
  const maxAbs = maxAbsIn(vec, ops);
  if (ops.isZeroReal(maxAbs)) return vec.map(() => ops.zero);
  const scale = ops.powerScale(maxAbs);
  const scaled = vec.map((v) => ops.divReal(v, scale));
  let normSq = ops.realZero;
  for (const u of scaled) normSq = ops.addReal(normSq, ops.absSq(u));
  return scaled.map((u) =>
    ops.normalizeOutput(ops.divReal(ops.divReal(ops.conj(u), normSq), scale)),
  );
}

/** Compute the pseudoinverse of a 2D matrix, or return `null` when it is all zeros. */
function pinv2D(
  raw: readonly (readonly unknown[])[],
  rows: number,
  cols: number,
  deps: NumericPinvDeps,
): unknown[][] | null {
  function* flat(): Iterable<unknown> {
    for (const row of raw) for (const entry of row) yield entry;
  }
  const info = classifyEntries(flat());
  if (info.allZero) return null;
  if (info.hasNonFinite) {
    const nanValue = info.firstBig ? new deps.BigNumber(Number.NaN) : Number.NaN;
    return Array.from({ length: cols }, () => new Array<unknown>(rows).fill(nanValue));
  }
  if (rows === 1 && cols === 1) {
    return [[deps.divideScalar(1, (raw[0] as readonly unknown[])[0])]];
  }

  if (info.hasComplex) {
    const mat = raw.map((row) => row.map((v) => toComplex(v, deps)));
    if (mat.some((row) => row.some(isNonFinite))) {
      return Array.from({ length: cols }, () => new Array<unknown>(rows).fill(Number.NaN));
    }
    const extend = (entries: Complex[][], span?: number) => {
      /**
       * Realification respects multiplication and adjoints, so the first block
       * column gives the real and imaginary parts of A⁺. Fraction mode must
       * keep checking every intermediate through the instance's Complex ops.
       */
      const eRows = entries.length;
      const eCols = (entries[0] as Complex[]).length;
      const block = entries.map((row) => [...row.map((z) => z.re), ...row.map((z) => -z.im)]);
      for (const row of entries) block.push([...row.map((z) => z.im), ...row.map((z) => z.re)]);
      // The block doubles both dimensions. Keep the original dimension × epsilon threshold.
      const inverse = extendedPinv(block, deps.BigNumber, span, Number.EPSILON / 2);
      return Array.from({ length: eCols }, (_, i) =>
        Array.from(
          { length: eRows },
          (_, j) =>
            new deps.Complex(
              (inverse[i] as number[])[j] as number,
              (inverse[i + eCols] as number[])[j] as number,
            ),
        ),
      );
    };
    const ops = complexOps(deps);
    if (deps.config.number === 'Fraction') return pinv2DField(mat, rows, cols, ops);
    return pinv2DBlocks(mat, rows, cols, ops, (block, br, bc) =>
      needsWiderExponent(block) ? extend(block) : pinv2DField(block, br, bc, ops, extend),
    );
  }
  if (info.firstBig) {
    const Decimal = info.firstBig.constructor as CloneableDecimal;
    const mat = raw.map((row) => row.map((v) => toBigNumber(v, deps)));
    if (mat.some((row) => row.some(isNonFinite))) {
      const nanValue = new Decimal(Number.NaN);
      return Array.from({ length: cols }, () => new Array<unknown>(rows).fill(nanValue));
    }
    return pinv2DBlocks(mat, rows, cols, bigNumberOps(Decimal), (block) =>
      decimalPinv(block, Decimal),
    );
  }
  if (info.firstFraction) {
    const FractionType = info.firstFraction.constructor as FractionClass;
    const mat = raw.map((row) => row.map((v) => toFraction(v, deps)));
    return fractionPinv2D(mat, rows, cols, FractionType);
  }
  const mat = raw.map((row) => row.map((v) => toNumber(v, deps)));
  if (mat.some((row) => row.some(isNonFinite))) {
    return Array.from({ length: cols }, () => new Array<unknown>(rows).fill(Number.NaN));
  }
  return pinv2DBlocks(mat, rows, cols, NUMBER_OPS, (block, br, bc) =>
    needsWiderExponent(block)
      ? extendedPinv(block, deps.BigNumber)
      : pinv2DField(block, br, bc, NUMBER_OPS, (entries, span) =>
          extendedPinv(entries, deps.BigNumber, span),
        ),
  );
}

/** Leave room for pivot growth, reciprocals, and squared Householder multipliers. */
function needsWiderExponent(mat: (number | Complex)[][]): boolean {
  let smallest = Infinity;
  let largest = 0;
  for (const row of mat) {
    for (const entry of row) {
      const size = typeof entry === 'number' ? Math.abs(entry) : Math.hypot(entry.re, entry.im);
      if (size === 0) continue;
      smallest = Math.min(smallest, size);
      largest = Math.max(largest, size);
    }
  }
  return largest > 2 ** 1000 || smallest < 2 ** -1000 || smallest < largest * 2 ** -500;
}

/** Use the instance's decimal exponent range with the original binary64 rank tolerance. */
function extendedPinv(
  mat: number[][],
  Decimal: CloneableDecimal,
  span?: number,
  epsilon = Number.EPSILON,
): number[][] {
  const wide = mat.map((row) => row.map((value) => new Decimal(value)));
  return decimalPinv(wide, Decimal, new Decimal(epsilon), span).map((row) =>
    row.map((value) => value.toNumber()),
  );
}

/** Maximum side length for `O(m²)` rank-2 Cauchy–Binet below the 632-digit retry cap. */
const CAUCHY_BINET_SMALL_SIDE = 64;

/** Maximum decimal exponent span covered by `decimalPinv`'s precision retry cap. */
const MAX_RETRY_SPAN = 632;

/**
 * The dot product that recovers a small cofactor can lose an entire input
 * exponent span. Reserve that many digits plus guard digits for QR, with a
 * ceiling of one binary64 exponent span even for unbounded decimal ratios.
 * A private clone keeps the caller's precision and rank tolerance unchanged.
 */
function decimalPinv(
  mat: BigNumber[][],
  Decimal: CloneableDecimal,
  epsilon?: BigNumber,
  retrySpan?: number,
): BigNumber[][] {
  const rows = mat.length;
  const cols = (mat[0] as BigNumber[]).length;
  const ops = bigNumberOps(Decimal, epsilon);
  const refine = (entries: BigNumber[][], span: number) => {
    checkEvaluationDeadline();
    const eRows = entries.length;
    const eCols = (entries[0] as BigNumber[]).length;
    const extra = Math.min(span, MAX_RETRY_SPAN) + 12;
    const Wide = Decimal.clone({ precision: Decimal.precision + extra });
    const wide = entries.map((row) => row.map((v) => new Wide(v.toString())));
    const inverse = pinv2DField(
      wide,
      eRows,
      eCols,
      bigNumberOps(Wide, new Wide(ops.eps.toString())),
    );
    return inverse.map((row) =>
      row.map((v) => new Decimal(v.toSignificantDigits(Decimal.precision).toString())),
    );
  };
  return retrySpan === undefined
    ? pinv2DField(mat, rows, cols, ops, refine)
    : refine(mat, retrySpan);
}

/**
 * Strip exact zero rows and columns and split a 2D matrix into bipartite
 * connected components of its nonzero pattern (`A⁺ = ⊕ B_c⁺`). Each block
 * solves independently; `1×1`, `1×k`, and `k×1` blocks take direct scaled
 * formulas without triggering elimination or precision retries.
 */
function pinv2DBlocks<T, R>(
  mat: T[][],
  rows: number,
  cols: number,
  ops: FieldOps<T, R>,
  solve: (block: T[][], blockRows: number, blockCols: number) => T[][],
): T[][] {
  const visitedRow = new Uint8Array(rows);
  const visitedCol = new Uint8Array(cols);
  const components: { compCols: number[]; compRows: number[] }[] = [];

  for (let startRow = 0; startRow < rows; startRow++) {
    if (visitedRow[startRow] === 1) continue;
    checkEvaluationDeadline();
    visitedRow[startRow] = 1;
    const compRows = [startRow];
    const compCols: number[] = [];
    let rHead = 0;
    let cHead = 0;
    while (rHead < compRows.length || cHead < compCols.length) {
      while (rHead < compRows.length) {
        if (rHead > 0) checkEvaluationDeadline();
        const row = mat[compRows[rHead++] as number] as T[];
        for (let c = 0; c < cols; c++) {
          if (visitedCol[c] === 0 && !ops.isZeroReal(ops.abs(row[c] as T))) {
            visitedCol[c] = 1;
            compCols.push(c);
          }
        }
      }
      while (cHead < compCols.length) {
        const c = compCols[cHead++] as number;
        for (let r = 0; r < rows; r++) {
          if (visitedRow[r] === 0 && !ops.isZeroReal(ops.abs((mat[r] as T[])[c] as T))) {
            visitedRow[r] = 1;
            compRows.push(r);
          }
        }
      }
    }
    if (compCols.length > 0) components.push({ compRows, compCols });
  }

  if (components.length === 0) {
    return Array.from({ length: cols }, () => new Array<T>(rows).fill(ops.zero));
  }
  const first = components[0] as { compCols: number[]; compRows: number[] };
  if (components.length === 1 && first.compRows.length === rows && first.compCols.length === cols) {
    return solveBlock(mat, rows, cols, ops, solve);
  }

  const result = Array.from({ length: cols }, () => new Array<T>(rows).fill(ops.zero));
  for (const { compRows, compCols } of components) {
    checkEvaluationDeadline();
    compRows.sort((x, y) => x - y);
    compCols.sort((x, y) => x - y);
    const br = compRows.length;
    const bc = compCols.length;
    const sub = compRows.map((r) => compCols.map((c) => (mat[r] as T[])[c] as T));
    const subInv = solveBlock(sub, br, bc, ops, solve);
    for (let j = 0; j < bc; j++) {
      const dst = result[compCols[j] as number] as T[];
      const src = subInv[j] as T[];
      for (let i = 0; i < br; i++) {
        dst[compRows[i] as number] = src[i] as T;
      }
    }
  }
  return result;
}

/** Direct formulas for trivial `1×1`, `1×k`, and `k×1` blocks; delegates larger blocks. */
function solveBlock<T, R>(
  block: T[][],
  rows: number,
  cols: number,
  ops: FieldOps<T, R>,
  solve: (block: T[][], blockRows: number, blockCols: number) => T[][],
): T[][] {
  if (rows === 1 && cols === 1) {
    const entry = (block[0] as T[])[0] as T;
    const scale = ops.powerScale(ops.abs(entry));
    const scaled = ops.divReal(entry, scale);
    return [[ops.normalizeOutput(ops.divReal(ops.div(ops.one, scaled), scale))]];
  }
  if (rows === 1) {
    const inv = pinv1DField(block[0] as T[], ops);
    return inv.map((v) => [v]);
  }
  if (cols === 1) {
    const col = block.map((row) => row[0] as T);
    return [pinv1DField(col, ops)];
  }
  return solve(block, rows, cols);
}

/**
 * Complete-pivot rank factorization P A Q = L D U. L and U have unit
 * diagonals and bounded multipliers, even when the nonzero pivots in D
 * have wildly different magnitudes. Since L has full column rank and U
 * has full row rank, A⁺ = Q U⁺ D⁻¹ L⁺ P. Only D is rescaled, so neither
 * the least-squares weights nor the minimum-norm metric change.
 */
function pinv2DField<T, R>(
  a: T[][],
  rows: number,
  cols: number,
  ops: FieldOps<T, R>,
  refine?: (entries: T[][], span: number) => T[][],
): T[][] {
  const rowOrder = Array.from({ length: rows }, (_, i) => i);
  const colOrder = Array.from({ length: cols }, (_, j) => j);
  const tolerance = ops.mulRealReal(ops.fromIntReal(Math.max(rows, cols)), ops.eps);
  const sqrtEps = ops.sqrtReal(ops.eps);
  const quarticRootEps = ops.sqrtReal(sqrtEps);
  const rowColGate = ops.mulRealReal(ops.fromIntReal(4), quarticRootEps);
  const localScaleGate = ops.mulRealReal(ops.fromIntReal(16), sqrtEps);
  const magnitude = a.map((row) => row.map(ops.abs));
  const touched = Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
  let globalMax = ops.realZero;
  let minRowMax = ops.realZero;
  for (let i = 0; i < rows; i++) {
    let m = ops.realZero;
    for (const v of magnitude[i] as R[]) if (ops.gtReal(v, m)) m = v;
    if (ops.gtReal(m, globalMax)) globalMax = m;
    if (i === 0 || ops.gtReal(minRowMax, m)) minRowMax = m;
  }
  let minColMax = ops.realZero;
  for (let j = 0; j < cols; j++) {
    let m = ops.realZero;
    for (let i = 0; i < rows; i++) {
      const v = (magnitude[i] as R[])[j] as R;
      if (ops.gtReal(v, m)) m = v;
    }
    if (j === 0 || ops.gtReal(minColMax, m)) minColMax = m;
  }
  const balancedScale =
    !ops.isZeroReal(globalMax) &&
    !ops.gtReal(ops.mulRealReal(globalMax, rowColGate), minRowMax) &&
    !ops.gtReal(ops.mulRealReal(globalMax, rowColGate), minColMax);
  const pivots: T[] = [];
  let retry: { original: T[][]; run: () => T[][]; span: number } | undefined;
  const cancellationRatio = ops.fromIntReal(1000);
  let maxRank = Math.min(rows, cols);

  for (let k = 0; k < maxRank; k++) {
    checkEvaluationDeadline();
    let best = ops.realZero;
    let smallest = ops.realZero;
    let p = k;
    let q = k;
    for (let i = k; i < rows; i++) {
      const row = a[i] as T[];
      const scales = magnitude[i] as R[];
      const touchedRow = touched[i] as boolean[];
      for (let j = k; j < cols; j++) {
        const size = ops.abs(row[j] as T);
        const localScale = scales[j] as R;
        /** Compare each residual with its own cancellation scale
         * |Aᵢⱼ| + Σ |Lᵢₖ Dₖ Uₖⱼ|. When elimination actually cancelled digits
         * (`size <= √ε · localScale`) on a balanced-scale block whose local
         * scale is within `16·√ε` of `globalMax`, also apply the global
         * additive-noise floor so skewed projectors and dependent decimals
         * collapse without erasing cross-scaled full-rank blocks. */
        let isZeroResidual = ops.lteReal(size, ops.mulRealReal(localScale, tolerance));
        if (
          !isZeroResidual &&
          touchedRow[j] &&
          balancedScale &&
          ops.lteReal(size, ops.mulRealReal(localScale, sqrtEps)) &&
          !ops.gtReal(ops.mulRealReal(globalMax, localScaleGate), localScale)
        ) {
          isZeroResidual = ops.lteReal(size, ops.mulRealReal(globalMax, tolerance));
        }
        if (isZeroResidual) {
          row[j] = ops.zero;
        } else {
          if (k === 0 && (ops.isZeroReal(smallest) || ops.gtReal(smallest, size))) smallest = size;
          if (ops.gtReal(size, best)) {
            best = size;
            p = i;
            q = j;
          }
        }
      }
    }
    if (ops.isZeroReal(best)) break;
    const scale = ops.powerScale(best);
    if (rows === 2 && cols === 2 && k === 0) {
      // A direct cofactor preserves a tiny entry that subtracting two O(1) terms in U⁻¹ D⁻¹ L⁻¹ loses.
      const [a00, a01] = (a[0] as T[]).map((v) => ops.divReal(v, scale)) as [T, T];
      const [a10, a11] = (a[1] as T[]).map((v) => ops.divReal(v, scale)) as [T, T];
      const diagonal = ops.mul(a00, a11);
      const cross = ops.mul(a01, a10);
      const determinant = ops.sub(diagonal, cross);
      const detAbs = ops.abs(determinant);
      const localDetScale = ops.addReal(ops.abs(diagonal), ops.abs(cross));
      let isSingular = ops.lteReal(detAbs, ops.mulRealReal(tolerance, localDetScale));
      if (
        !isSingular &&
        balancedScale &&
        ops.lteReal(detAbs, ops.mulRealReal(sqrtEps, localDetScale))
      ) {
        const mScale = ops.divRealReal(globalMax, scale);
        const m2 = ops.mulRealReal(mScale, mScale);
        if (!ops.gtReal(ops.mulRealReal(m2, localScaleGate), localDetScale)) {
          isSingular = ops.lteReal(detAbs, ops.mulRealReal(tolerance, m2));
        }
      }
      if (!isSingular) {
        const entry = (v: T) => ops.normalizeOutput(ops.divReal(ops.div(v, determinant), scale));
        return [
          [entry(a11), entry(ops.neg(a01))],
          [entry(ops.neg(a10)), entry(a00)],
        ];
      }
      // Keep the 2×2 singularity decision binding so k = 1 cannot promote Schur rounding noise.
      maxRank = 1;
    }
    // Three lost digits leave about twelve reliable decimal digits in binary64.
    if (k === 0 && refine && ops.gtReal(best, ops.mulRealReal(smallest, cancellationRatio))) {
      const exponent = (value: R) =>
        isBigNumber(value) ? value.e : Math.floor(Math.log10(Number(value)));
      const span = exponent(best) - exponent(smallest);
      const original = a;
      a = a.map((row) => [...row]);
      retry = { original, run: () => refine(original, span), span };
    }
    swap(rowOrder, k, p);
    swap(a, k, p);
    swap(magnitude, k, p);
    swap(touched, k, p);
    swap(colOrder, k, q);
    if (k !== q) {
      for (const row of a) swap(row, k, q);
      for (const row of magnitude) swap(row, k, q);
      for (const row of touched) swap(row, k, q);
    }

    const top = a[k] as T[];
    const pivot = top[k] as T;
    pivots.push(pivot);
    const normalized = ops.divReal(pivot, scale);
    const pivotSize = ops.abs(normalized);
    for (let i = k + 1; i < rows; i++) {
      checkEvaluationDeadline();
      const row = a[i] as T[];
      const scales = magnitude[i] as R[];
      const touchedRow = touched[i] as boolean[];
      const left = row[k] as T;
      const leftSize = ops.abs(left);
      if (ops.isZeroReal(leftSize)) continue;
      for (let j = k + 1; j < cols; j++) {
        const right = top[j] as T;
        const rightSize = ops.abs(right);
        if (ops.isZeroReal(rightSize)) continue;
        /** Form the difference of products before division to retain small
         * determinants. Scale the larger factor by a radix power so that
         * neither the pivot's square nor an extreme ratio is required. */
        const product = ops.gtReal(leftSize, rightSize)
          ? ops.mul(ops.divReal(left, scale), right)
          : ops.mul(left, ops.divReal(right, scale));
        const difference = ops.sub(ops.mul(row[j] as T, normalized), product);
        row[j] = ops.div(difference, normalized);
        scales[j] = ops.addReal(scales[j] as R, ops.divRealReal(ops.abs(product), pivotSize));
        touchedRow[j] = true;
      }
      row[k] = ops.div(left, pivot);
    }
    for (let j = k + 1; j < cols; j++) top[j] = ops.div(top[j] as T, pivot);
  }

  const rank = pivots.length;
  const l = Array.from({ length: rows }, (_, i) =>
    Array.from({ length: rank }, (_, j) =>
      i > j ? ((a[i] as T[])[j] as T) : i === j ? ops.one : ops.zero,
    ),
  );
  const uh = Array.from({ length: cols }, (_, i) =>
    Array.from({ length: rank }, (_, j) =>
      i > j ? ops.conj((a[j] as T[])[i] as T) : i === j ? ops.one : ops.zero,
    ),
  );
  const left = leftInverse(l, rows, rank, ops);
  const rightH = leftInverse(uh, cols, rank, ops);
  const result = Array.from({ length: cols }, () => new Array<T>(rows));
  for (let k = 0; k < rank; k++) {
    const row = left[k] as T[];
    for (let i = 0; i < rows; i++) row[i] = ops.div(row[i] as T, pivots[k] as T);
  }
  /**
   * When L or Uᴴ goes through Householder QR, an exact zero entry in L⁺ or U⁺
   * acquires O(ε · rowMax) noise that can drown a smaller term without
   * triggering raw term-vs-sum cancellation. Track per-row QR scales
   * separately from `largest` and retry only when QR noise consumes over half
   * of working precision (`qrScale · √ε > |sum|`), avoiding spurious retries
   * on well-scaled tall OLS matrices.
   */
  const maxRowLeft = retry && rank < rows ? left.map((row) => maxAbsIn(row, ops)) : undefined;
  const maxColRight = retry && rank < cols ? rightH.map((row) => maxAbsIn(row, ops)) : undefined;

  // Reuse one row of U⁺ across all output columns.
  const right = new Array<T>(rank);
  for (let j = 0; j < cols; j++) {
    checkEvaluationDeadline();
    for (let k = 0; k < rank; k++) right[k] = ops.conj((rightH[k] as T[])[j] as T);
    const row = result[colOrder[j] as number] as T[];
    for (let i = 0; i < rows; i++) {
      let sum = ops.zero;
      let largest = ops.realZero;
      let qrScale = ops.realZero;
      for (let k = 0; k < rank; k++) {
        const rightEntry = right[k] as T;
        const leftEntry = (left[k] as T[])[i] as T;
        const term = ops.mul(rightEntry, leftEntry);
        sum = ops.add(sum, term);
        if (retry) {
          const size = ops.abs(term);
          if (ops.gtReal(size, largest)) largest = size;
          if (!ops.isZeroReal(size)) {
            if (maxRowLeft) {
              const leftScale = ops.mulRealReal(ops.abs(rightEntry), maxRowLeft[k] as R);
              if (ops.gtReal(leftScale, qrScale)) qrScale = leftScale;
            }
            if (maxColRight) {
              const rightScale = ops.mulRealReal(maxColRight[k] as R, ops.abs(leftEntry));
              if (ops.gtReal(rightScale, qrScale)) qrScale = rightScale;
            }
          }
        }
      }
      if (
        retry &&
        (ops.gtReal(largest, ops.mulRealReal(ops.abs(sum), cancellationRatio)) ||
          ops.gtReal(ops.mulRealReal(qrScale, sqrtEps), ops.abs(sum)))
      ) {
        if (
          rank === 2 &&
          (rows > 2 || cols > 2) &&
          (Math.max(rows, cols) <= CAUCHY_BINET_SMALL_SIDE || retry.span > MAX_RETRY_SPAN)
        ) {
          const direct = pinvRank2Field(
            retry.original,
            rows,
            cols,
            [rowOrder[0] as number, rowOrder[1] as number],
            [colOrder[0] as number, colOrder[1] as number],
            ops,
            cancellationRatio,
          );
          if (direct) return direct;
        }
        return retry.run();
      }
      row[rowOrder[i] as number] = ops.normalizeOutput(sum);
    }
  }
  return result;
}

/** Conjugate transpose of a `rows × cols` matrix. */
function conjugateTranspose<T, R>(
  mat: readonly (readonly T[])[],
  rows: number,
  cols: number,
  ops: FieldOps<T, R>,
): T[][] {
  return Array.from({ length: cols }, (_, j) =>
    Array.from({ length: rows }, (_, i) => ops.conj((mat[i] as readonly T[])[j] as T)),
  );
}

/**
 * Column-scaled Cauchy–Binet pseudoinverse for a full-column-rank `m × 2` matrix
 * (`m >= 2`). Scaling each column by an exact radix power preserves `A⁺ = S⁻¹ Ã⁺`,
 * and summing pairwise 2×2 determinants `d_ij = a_i b_j − a_j b_i` avoids forming
 * cancelling `O(S³)` terms. Returns `null` if internal cancellation exceeds
 * `cancellationRatio` so the caller can fall back to higher-precision retry.
 */
function pinvMby2Field<T, R>(
  mat: readonly (readonly T[])[],
  pivotRows: readonly [number, number],
  ops: FieldOps<T, R>,
  cancellationRatio: R,
): T[][] | null {
  const m = mat.length;
  let maxA = ops.realZero;
  let maxB = ops.realZero;
  for (let i = 0; i < m; i++) {
    const row = mat[i] as readonly T[];
    const aa = ops.abs(row[0] as T);
    const ab = ops.abs(row[1] as T);
    if (ops.gtReal(aa, maxA)) maxA = aa;
    if (ops.gtReal(ab, maxB)) maxB = ab;
  }
  if (ops.isZeroReal(maxA) || ops.isZeroReal(maxB)) return null;
  const sA = ops.powerScale(maxA);
  const sB = ops.powerScale(maxB);
  const a = new Array<T>(m);
  const b = new Array<T>(m);
  const absA = new Array<R>(m);
  const absB = new Array<R>(m);
  for (let i = 0; i < m; i++) {
    const row = mat[i] as readonly T[];
    const ai = ops.divReal(row[0] as T, sA);
    const bi = ops.divReal(row[1] as T, sB);
    a[i] = ai;
    b[i] = bi;
    absA[i] = ops.abs(ai);
    absB[i] = ops.abs(bi);
  }
  const [p0, p1] = pivotRows;
  const dPivot = ops.sub(ops.mul(a[p0] as T, b[p1] as T), ops.mul(a[p1] as T, b[p0] as T));
  const dPivotAbs = ops.abs(dPivot);
  if (ops.isZeroReal(dPivotAbs)) return null;
  const dScale = ops.powerScale(dPivotAbs);

  let denom = ops.realZero;
  let denomScale = ops.realZero;
  const row0 = new Array<T>(m).fill(ops.zero);
  const row1 = new Array<T>(m).fill(ops.zero);
  const scale0 = new Array<R>(m).fill(ops.realZero);
  const scale1 = new Array<R>(m).fill(ops.realZero);

  for (let i = 0; i < m; i++) {
    checkEvaluationDeadline();
    const ai = a[i] as T;
    const bi = b[i] as T;
    const aAbsI = absA[i] as R;
    const bAbsI = absB[i] as R;
    for (let j = i + 1; j < m; j++) {
      const aj = a[j] as T;
      const bj = b[j] as T;
      const p1Term = ops.mul(ai, bj);
      const p2Term = ops.mul(aj, bi);
      const d = ops.sub(p1Term, p2Term);
      const dAbs = ops.abs(d);
      if (ops.isZeroReal(dAbs)) continue;

      const dScaled = ops.divReal(d, dScale);
      const dScaledAbs = ops.abs(dScaled);
      const dMagScaled = ops.divRealReal(ops.addReal(ops.abs(p1Term), ops.abs(p2Term)), dScale);

      denom = ops.addReal(denom, ops.absSq(dScaled));
      denomScale = ops.addReal(denomScale, ops.mulRealReal(dScaledAbs, dMagScaled));

      const dc = ops.conj(dScaled);
      const bAbsJ = absB[j] as R;
      const aAbsJ = absA[j] as R;

      row0[i] = ops.add(row0[i] as T, ops.mul(dc, bj));
      row0[j] = ops.sub(row0[j] as T, ops.mul(dc, bi));
      row1[i] = ops.sub(row1[i] as T, ops.mul(dc, aj));
      row1[j] = ops.add(row1[j] as T, ops.mul(dc, ai));

      const s0i = ops.mulRealReal(dMagScaled, bAbsJ);
      if (ops.gtReal(s0i, scale0[i] as R)) scale0[i] = s0i;
      const s0j = ops.mulRealReal(dMagScaled, bAbsI);
      if (ops.gtReal(s0j, scale0[j] as R)) scale0[j] = s0j;
      const s1i = ops.mulRealReal(dMagScaled, aAbsJ);
      if (ops.gtReal(s1i, scale1[i] as R)) scale1[i] = s1i;
      const s1j = ops.mulRealReal(dMagScaled, aAbsI);
      if (ops.gtReal(s1j, scale1[j] as R)) scale1[j] = s1j;
    }
  }

  if (ops.isZeroReal(denom)) return null;
  if (ops.gtReal(denomScale, ops.mulRealReal(denom, cancellationRatio))) return null;
  for (let i = 0; i < m; i++) {
    if (ops.gtReal(scale0[i] as R, ops.mulRealReal(ops.abs(row0[i] as T), cancellationRatio))) {
      return null;
    }
    if (ops.gtReal(scale1[i] as R, ops.mulRealReal(ops.abs(row1[i] as T), cancellationRatio))) {
      return null;
    }
  }

  const out0 = new Array<T>(m);
  const out1 = new Array<T>(m);
  for (let i = 0; i < m; i++) {
    out0[i] = ops.normalizeOutput(
      ops.divReal(ops.divReal(ops.divReal(row0[i] as T, denom), dScale), sA),
    );
    out1[i] = ops.normalizeOutput(
      ops.divReal(ops.divReal(ops.divReal(row1[i] as T, denom), dScale), sB),
    );
  }
  return [out0, out1];
}

/**
 * Direct rank-2 pseudoinverse via column-scaled Cauchy–Binet (`m × 2` / `2 × n`)
 * and rank-2 skeleton reconstruction (`A⁺ = R⁺ A_{I,J} C⁺` for `m > 2 && n > 2`).
 * Returns `null` when internal cancellation exceeds `cancellationRatio`.
 */
function pinvRank2Field<T, R>(
  original: readonly (readonly T[])[],
  rows: number,
  cols: number,
  pivotRows: readonly [number, number],
  pivotCols: readonly [number, number],
  ops: FieldOps<T, R>,
  cancellationRatio: R,
): T[][] | null {
  if (cols === 2) {
    return pinvMby2Field(original, pivotRows, ops, cancellationRatio);
  }
  if (rows === 2) {
    const ah = conjugateTranspose(original, rows, cols, ops);
    const ahPinv = pinvMby2Field(ah, pivotCols, ops, cancellationRatio);
    return ahPinv ? conjugateTranspose(ahPinv, 2, cols, ops) : null;
  }
  const [i0, i1] = pivotRows;
  const [j0, j1] = pivotCols;
  const cMat = original.map((row) => [row[j0] as T, row[j1] as T]);
  const cPinv = pinvMby2Field(cMat, pivotRows, ops, cancellationRatio);
  if (!cPinv) return null;

  const rMat = [original[i0] as readonly T[], original[i1] as readonly T[]];
  const rh = conjugateTranspose(rMat, 2, cols, ops);
  const rhPinv = pinvMby2Field(rh, pivotCols, ops, cancellationRatio);
  if (!rhPinv) return null;

  // A⁺ = R⁺ · A_{I,J} · C⁺; R⁺ = (Rᴴ⁺)ᴴ so row j of R⁺ is conj(col j of rhPinv).
  const a00 = (original[i0] as readonly T[])[j0] as T;
  const a01 = (original[i0] as readonly T[])[j1] as T;
  const a10 = (original[i1] as readonly T[])[j0] as T;
  const a11 = (original[i1] as readonly T[])[j1] as T;
  const rh0 = rhPinv[0] as T[];
  const rh1 = rhPinv[1] as T[];
  const c0 = cPinv[0] as T[];
  const c1 = cPinv[1] as T[];
  const result = Array.from({ length: cols }, () => new Array<T>(rows));
  for (let j = 0; j < cols; j++) {
    checkEvaluationDeadline();
    const r0 = ops.conj(rh0[j] as T);
    const r1 = ops.conj(rh1[j] as T);
    const t00 = ops.mul(r0, a00);
    const t10 = ops.mul(r1, a10);
    const mj0 = ops.add(t00, t10);
    const aT00 = ops.abs(t00);
    const aT10 = ops.abs(t10);
    const ms0 = ops.gtReal(aT00, aT10) ? aT00 : aT10;

    const t01 = ops.mul(r0, a01);
    const t11 = ops.mul(r1, a11);
    const mj1 = ops.add(t01, t11);
    const aT01 = ops.abs(t01);
    const aT11 = ops.abs(t11);
    const ms1 = ops.gtReal(aT01, aT11) ? aT01 : aT11;

    const outRow = result[j] as T[];
    for (let i = 0; i < rows; i++) {
      const ci0 = c0[i] as T;
      const ci1 = c1[i] as T;
      const p0 = ops.mul(mj0, ci0);
      const p1 = ops.mul(mj1, ci1);
      const sum = ops.add(p0, p1);
      const s0 = ops.mulRealReal(ms0, ops.abs(ci0));
      const s1 = ops.mulRealReal(ms1, ops.abs(ci1));
      const p0Abs = ops.abs(p0);
      const p1Abs = ops.abs(p1);
      let largest = ops.gtReal(p0Abs, p1Abs) ? p0Abs : p1Abs;
      if (ops.gtReal(s0, largest)) largest = s0;
      if (ops.gtReal(s1, largest)) largest = s1;
      if (ops.gtReal(largest, ops.mulRealReal(ops.abs(sum), cancellationRatio))) return null;
      outRow[i] = ops.normalizeOutput(sum);
    }
  }
  return result;
}

function swap<T>(row: T[], i: number, j: number): void {
  [row[i], row[j]] = [row[j] as T, row[i] as T];
}

/** Left inverse of a unit lower trapezoid, triangular when square. */
function leftInverse<T, R>(a: T[][], rows: number, rank: number, ops: FieldOps<T, R>): T[][] {
  if (rank === rows) {
    for (let i = 0; i < rank; i++) {
      checkEvaluationDeadline();
      const row = a[i] as T[];
      for (let j = 0; j < i; j++) {
        let sum = ops.neg(row[j] as T);
        for (let k = j + 1; k < i; k++) {
          sum = ops.sub(sum, ops.mul(row[k] as T, (a[k] as T[])[j] as T));
        }
        row[j] = sum;
      }
    }
    return a;
  }
  const { q, r } = householderQR(a, rows, rank, ops);
  return backSubstituteUpper(r, q, rank, rows, ops);
}

/** Thin Householder QR of a full-column-rank unit lower trapezoid, overwriting it with R. */
function householderQR<T, R>(r: T[][], m: number, n: number, ops: FieldOps<T, R>): QRResult<T> {
  const reflectors: Reflector<T, R>[] = [];
  for (let k = 0; k < n; k++) {
    let tailNormSq = ops.realZero;
    for (let i = k + 1; i < m; i++) {
      tailNormSq = ops.addReal(tailNormSq, ops.absSq((r[i] as T[])[k] as T));
    }

    const x0 = (r[k] as T[])[k] as T;
    if (!ops.isZeroReal(tailNormSq)) {
      const sigma = ops.sqrtReal(ops.addReal(ops.absSq(x0), tailNormSq));
      const alpha = ops.householderAlpha(x0, sigma);
      const v0 = ops.sub(x0, alpha);
      const vNormSq = ops.addReal(ops.absSq(v0), tailNormSq);
      const beta = ops.divRealReal(ops.fromIntReal(2), vNormSq);

      const len = m - k;
      const v = new Array<T>(len);
      v[0] = v0;
      for (let i = 1; i < len; i++) v[i] = (r[k + i] as T[])[k] as T;
      const reflector: Reflector<T, R> = { start: k, v, beta };
      reflectors.push(reflector);

      (r[k] as T[])[k] = alpha;
      for (let i = k + 1; i < m; i++) (r[i] as T[])[k] = ops.zero;

      applyReflector(r, reflector, k + 1, n, ops);
    }
  }

  const q: T[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? ops.one : ops.zero)),
  );
  for (let idx = reflectors.length - 1; idx >= 0; idx--) {
    const reflector = reflectors[idx] as Reflector<T, R>;
    applyReflector(q, reflector, reflector.start, n, ops);
  }

  return { q, r };
}

/** Apply Householder reflector `I - β v vᴴ` in place to columns `[colStart, colEnd)` of `target`. */
function applyReflector<T, R>(
  target: T[][],
  { start, v, beta }: Reflector<T, R>,
  colStart: number,
  colEnd: number,
  ops: FieldOps<T, R>,
): void {
  const len = v.length;
  for (let j = colStart; j < colEnd; j++) {
    checkEvaluationDeadline();
    let inner = ops.zero;
    for (let i = 0; i < len; i++) {
      inner = ops.add(inner, ops.mul(ops.conj(v[i] as T), (target[start + i] as T[])[j] as T));
    }
    const factor = ops.mulReal(inner, beta);
    for (let i = 0; i < len; i++) {
      const row = target[start + i] as T[];
      row[j] = ops.sub(row[j] as T, ops.mul(factor, v[i] as T));
    }
  }
}

/** Solve `R X = Q₁ᴴ` where `R` is `n × n` upper triangular and `Q₁` is `m × n`. */
function backSubstituteUpper<T, R>(
  r: readonly (readonly T[])[],
  q1: readonly (readonly T[])[],
  n: number,
  m: number,
  ops: FieldOps<T, R>,
): T[][] {
  const x: T[][] = Array.from({ length: n }, () => new Array<T>(m));
  for (let i = n - 1; i >= 0; i--) {
    checkEvaluationDeadline();
    const rRow = r[i] as readonly T[];
    const diag = rRow[i] as T;
    const xRow = x[i] as T[];
    for (let c = 0; c < m; c++) {
      let sum = ops.conj((q1[c] as readonly T[])[i] as T);
      for (let k = i + 1; k < n; k++) {
        sum = ops.sub(sum, ops.mul(rRow[k] as T, (x[k] as T[])[c] as T));
      }
      xRow[c] = ops.div(sum, diag);
    }
  }
  return x;
}

/**
 * Exact rational pseudoinverse for explicit `Fraction` matrices passed in
 * `number` or `BigNumber` mode (where `exact-pinv.ts` is not installed).
 * Uses exact RREF with pivot-column tracking and exact rational rank
 * factorization `A⁺ = Fᵀ(FFᵀ)⁻¹(CᵀC)⁻¹Cᵀ` (no `sqrt`).
 */
function fractionPinv2D(
  mat: readonly (readonly Fraction[])[],
  rows: number,
  cols: number,
  FractionType: FractionClass,
): Fraction[][] {
  const zero = new FractionType(0n);
  const one = new FractionType(1n);
  const rref: Fraction[][] = mat.map((row) => [...row]);
  const pivotCols: number[] = [];
  let pivotRow = 0;

  for (let col = 0; col < cols && pivotRow < rows; col++) {
    checkEvaluationDeadline();
    let found = -1;
    for (let i = pivotRow; i < rows; i++) {
      if ((rref[i] as Fraction[])[col]?.n !== 0n) {
        found = i;
        break;
      }
    }
    if (found === -1) continue;
    if (found !== pivotRow) {
      [rref[pivotRow], rref[found]] = [rref[found] as Fraction[], rref[pivotRow] as Fraction[]];
    }
    const pRow = rref[pivotRow] as Fraction[];
    const pivot = pRow[col] as Fraction;
    for (let j = col; j < cols; j++) pRow[j] = (pRow[j] as Fraction).div(pivot);
    for (let i = 0; i < rows; i++) {
      if (i === pivotRow) continue;
      const row = rref[i] as Fraction[];
      const factor = row[col] as Fraction;
      if (factor.n === 0n) continue;
      checkEvaluationDeadline();
      for (let j = col; j < cols; j++) {
        row[j] = (row[j] as Fraction).sub(factor.mul(pRow[j] as Fraction));
      }
    }
    pivotCols.push(col);
    pivotRow++;
  }

  const rank = pivotCols.length;
  const c: Fraction[][] = Array.from({ length: rows }, (_, i) =>
    pivotCols.map((j) => (mat[i] as readonly Fraction[])[j] as Fraction),
  );
  const f: Fraction[][] = rref.slice(0, rank);

  // Solve (CᵀC) X = Cᵀ → C⁺ (rank × rows), and (FFᵀ) Y = F → F⁺ = Yᵀ (cols × rank).
  const ct = transposeFraction(c, rows, rank);
  const ctc = multiplyFraction(ct, c, rank, rows, rank, zero);
  const cPinv = solveFractionSystem(ctc, ct, rank, rows, one);

  const ft = transposeFraction(f, rank, cols);
  const fft = multiplyFraction(f, ft, rank, cols, rank, zero);
  const fPinvT = solveFractionSystem(fft, f, rank, cols, one);
  const fPinv = transposeFraction(fPinvT, rank, cols);

  return multiplyFraction(fPinv, cPinv, cols, rank, rows, zero);
}

function transposeFraction(
  a: readonly (readonly Fraction[])[],
  rows: number,
  cols: number,
): Fraction[][] {
  return Array.from({ length: cols }, (_, j) =>
    Array.from({ length: rows }, (_, i) => (a[i] as readonly Fraction[])[j] as Fraction),
  );
}

function multiplyFraction(
  a: readonly (readonly Fraction[])[],
  b: readonly (readonly Fraction[])[],
  rows: number,
  inner: number,
  cols: number,
  zero: Fraction,
): Fraction[][] {
  return Array.from({ length: rows }, (_, i) => {
    const aRow = a[i] as readonly Fraction[];
    return Array.from({ length: cols }, (_, j) => {
      checkEvaluationDeadline();
      let sum = zero;
      for (let k = 0; k < inner; k++) {
        sum = sum.add((aRow[k] as Fraction).mul((b[k] as readonly Fraction[])[j] as Fraction));
      }
      return sum;
    });
  });
}

/** Solve `A X = B` for invertible `n × n` rational matrix `A` and `n × rhsCols` `B`. */
function solveFractionSystem(
  aSource: readonly (readonly Fraction[])[],
  bSource: readonly (readonly Fraction[])[],
  n: number,
  rhsCols: number,
  one: Fraction,
): Fraction[][] {
  const a: Fraction[][] = aSource.map((row) => [...row]);
  const b: Fraction[][] = bSource.map((row) => [...row]);
  for (let col = 0; col < n; col++) {
    checkEvaluationDeadline();
    let found = col;
    while (found < n && (a[found] as Fraction[])[col]?.n === 0n) found++;
    if (found !== col) {
      [a[col], a[found]] = [a[found] as Fraction[], a[col] as Fraction[]];
      [b[col], b[found]] = [b[found] as Fraction[], b[col] as Fraction[]];
    }
    const aPivot = a[col] as Fraction[];
    const bPivot = b[col] as Fraction[];
    const diag = aPivot[col] as Fraction;
    aPivot[col] = one;
    for (let j = col + 1; j < n; j++) aPivot[j] = (aPivot[j] as Fraction).div(diag);
    for (let j = 0; j < rhsCols; j++) bPivot[j] = (bPivot[j] as Fraction).div(diag);
    for (let i = 0; i < n; i++) {
      if (i === col) continue;
      const aRow = a[i] as Fraction[];
      const factor = aRow[col] as Fraction;
      if (factor.n === 0n) continue;
      checkEvaluationDeadline();
      const bRow = b[i] as Fraction[];
      for (let j = col + 1; j < n; j++) {
        aRow[j] = (aRow[j] as Fraction).sub(factor.mul(aPivot[j] as Fraction));
      }
      for (let j = 0; j < rhsCols; j++) {
        bRow[j] = (bRow[j] as Fraction).sub(factor.mul(bPivot[j] as Fraction));
      }
    }
  }
  return b;
}
