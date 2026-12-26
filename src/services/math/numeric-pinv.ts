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

/** Scaled 1D pseudoinverse `v⁺ = vᴴ / (vᴴ v)` without overflow or underflow. */
function pinv1DField<T, R>(vec: readonly T[], ops: FieldOps<T, R>): T[] {
  let maxAbs = ops.realZero;
  for (const v of vec) {
    const a = ops.abs(v);
    if (ops.gtReal(a, maxAbs)) maxAbs = a;
  }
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
      const block = entries.map((row) => [...row.map((z) => z.re), ...row.map((z) => -z.im)]);
      for (const row of entries) block.push([...row.map((z) => z.im), ...row.map((z) => z.re)]);
      // The block doubles both dimensions. Keep the original dimension × epsilon threshold.
      const inverse = extendedPinv(block, deps.BigNumber, span, Number.EPSILON / 2);
      return Array.from({ length: cols }, (_, i) =>
        Array.from(
          { length: rows },
          (_, j) =>
            new deps.Complex(
              (inverse[i] as number[])[j] as number,
              (inverse[i + cols] as number[])[j] as number,
            ),
        ),
      );
    };
    const ops = complexOps(deps);
    if (deps.config.number === 'Fraction') return pinv2DField(mat, rows, cols, ops);
    return needsWiderExponent(mat) ? extend(mat) : pinv2DField(mat, rows, cols, ops, extend);
  }
  if (info.firstBig) {
    const Decimal = info.firstBig.constructor as CloneableDecimal;
    const mat = raw.map((row) => row.map((v) => toBigNumber(v, deps)));
    if (mat.some((row) => row.some(isNonFinite))) {
      const nanValue = new Decimal(Number.NaN);
      return Array.from({ length: cols }, () => new Array<unknown>(rows).fill(nanValue));
    }
    return decimalPinv(mat, Decimal);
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
  return needsWiderExponent(mat)
    ? extendedPinv(mat, deps.BigNumber)
    : pinv2DField(mat, rows, cols, NUMBER_OPS, (entries, span) =>
        extendedPinv(entries, deps.BigNumber, span),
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
    const extra = Math.min(span, 632) + 12;
    const Wide = Decimal.clone({ precision: Decimal.precision + extra });
    const wide = entries.map((row) => row.map((v) => new Wide(v.toString())));
    const inverse = pinv2DField(wide, rows, cols, bigNumberOps(Wide, new Wide(ops.eps.toString())));
    return inverse.map((row) =>
      row.map((v) => new Decimal(v.toSignificantDigits(Decimal.precision).toString())),
    );
  };
  return retrySpan === undefined
    ? pinv2DField(mat, rows, cols, ops, refine)
    : refine(mat, retrySpan);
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
  const magnitude = a.map((row) => row.map(ops.abs));
  const pivots: T[] = [];
  let retry: (() => T[][]) | undefined;
  const cancellationRatio = ops.fromIntReal(1000);

  for (let k = 0; k < Math.min(rows, cols); k++) {
    checkEvaluationDeadline();
    let best = ops.realZero;
    let smallest = ops.realZero;
    let p = k;
    let q = k;
    for (let i = k; i < rows; i++) {
      const row = a[i] as T[];
      const scales = magnitude[i] as R[];
      for (let j = k; j < cols; j++) {
        const size = ops.abs(row[j] as T);
        /** Compare each residual with its own cancellation scale
         * |Aᵢⱼ| + Σ |Lᵢₖ Dₖ Uₖⱼ|. A discarded residual must also leave
         * the pivot row/column before division by a much smaller pivot. */
        if (ops.lteReal(size, ops.mulRealReal(scales[j] as R, tolerance))) {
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
      const bound = ops.mulRealReal(tolerance, ops.addReal(ops.abs(diagonal), ops.abs(cross)));
      if (ops.gtReal(ops.abs(determinant), bound)) {
        const entry = (v: T) => ops.normalizeOutput(ops.divReal(ops.div(v, determinant), scale));
        return [
          [entry(a11), entry(ops.neg(a01))],
          [entry(ops.neg(a10)), entry(a00)],
        ];
      }
    }
    // Three lost digits leave about twelve reliable decimal digits in binary64.
    if (k === 0 && refine && ops.gtReal(best, ops.mulRealReal(smallest, cancellationRatio))) {
      const exponent = (value: R) =>
        isBigNumber(value) ? value.e : Math.floor(Math.log10(Number(value)));
      const span = exponent(best) - exponent(smallest);
      const original = a;
      a = a.map((row) => [...row]);
      retry = () => refine(original, span);
    }
    swap(rowOrder, k, p);
    swap(a, k, p);
    swap(magnitude, k, p);
    swap(colOrder, k, q);
    if (k !== q) {
      for (const row of a) swap(row, k, q);
      for (const row of magnitude) swap(row, k, q);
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
  // Reuse one row of U⁺ across all output columns.
  const right = new Array<T>(rank);
  for (let j = 0; j < cols; j++) {
    checkEvaluationDeadline();
    for (let k = 0; k < rank; k++) right[k] = ops.conj((rightH[k] as T[])[j] as T);
    const row = result[colOrder[j] as number] as T[];
    for (let i = 0; i < rows; i++) {
      let sum = ops.zero;
      let largest = ops.realZero;
      for (let k = 0; k < rank; k++) {
        const term = ops.mul(right[k] as T, (left[k] as T[])[i] as T);
        sum = ops.add(sum, term);
        if (retry) {
          const size = ops.abs(term);
          if (ops.gtReal(size, largest)) largest = size;
        }
      }
      if (retry && ops.gtReal(largest, ops.mulRealReal(ops.abs(sum), cancellationRatio)))
        return retry();
      row[rowOrder[i] as number] = ops.normalizeOutput(sum);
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
