/**
 * @fileoverview Numeric Moore–Penrose pseudoinverse (`pinv`) for `number`,
 * `BigNumber`, `Complex`, and explicit `Fraction` inputs, replacing math.js's
 * unpivoted, unscaled implementation. Uses power-of-2 / power-of-10 scaling
 * (zero rounding error) and Complete Orthogonal Decomposition (column-pivoted
 * Householder QR, plus an unpivoted second QR when rank-deficient, and
 * partial-pivoting Gauss-Jordan when square and full-rank), with exact-zero
 * checks on scalars and matrices.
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
} from 'mathjs';
import { lazyFactory } from './lazy-factory.js';
import type { DecimalClass, FractionClass, Typed, TypedFunction } from './mathjs-internals.js';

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
] as const;

interface NumericPinvDeps {
  addScalar: TypedFunction;
  BigNumber: DecimalClass;
  conj: TypedFunction;
  ctranspose: TypedFunction;
  divideScalar: TypedFunction;
  dot: TypedFunction;
  dotDivide: TypedFunction;
  matrix(items: unknown[], storage?: string): unknown;
  multiplyScalar: TypedFunction;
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
  readonly perm: number[];
  readonly q: T[][];
  readonly r: T[][];
  readonly rank: number;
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

function bigNumberOps(Decimal: DecimalClass): FieldOps<BigNumber, BigNumber> {
  const zero = new Decimal(0);
  const one = new Decimal(1);
  const ten = new Decimal(10);
  const eps = ten.pow(1 - Decimal.precision);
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
    for (const v of vec) normSq = normSq.add(v.mul(v));
    if (normSq.n === 0n) return vec.map(() => new FractionType(0n));
    return vec.map((v) => v.div(normSq));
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
    return pinv2DField(mat, rows, cols, complexOps(deps));
  }
  if (info.firstBig) {
    const Decimal = info.firstBig.constructor as DecimalClass;
    const mat = raw.map((row) => row.map((v) => toBigNumber(v, deps)));
    if (mat.some((row) => row.some(isNonFinite))) {
      const nanValue = new Decimal(Number.NaN);
      return Array.from({ length: cols }, () => new Array<unknown>(rows).fill(nanValue));
    }
    return pinv2DField(mat, rows, cols, bigNumberOps(Decimal));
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
  return pinv2DField(mat, rows, cols, NUMBER_OPS);
}

/**
 * Scaled Complete Orthogonal Decomposition pseudoinverse over `ops`.
 *
 * Scales `A` by an exact power of 2 or 10 (`B = A / s`), transposes wide matrices
 * (`(Bᴴ)⁺ = (B⁺)ᴴ`), runs column-pivoted Householder QR (`B P = Q₁ R₁`), and:
 * - For full-rank square matrices (`m === n && r === n`), computes `B⁻¹` via
 *   exact 2×2 formula or partial-pivoting Gauss-Jordan (falling back to
 *   `P R₁⁻¹ Q₁ᴴ`), avoiding Householder `sqrt` rounding on near-singular
 *   full-rank inputs.
 * - For full-column-rank tall matrices (`r === n`), computes `P R₁⁻¹ Q₁ᴴ`.
 * - For rank-deficient matrices (`r < n`), runs unpivoted Householder QR on `R₁ᴴ`
 *   (`R₁ᴴ = Z U`, so `B P = Q₁ Uᴴ Zᴴ`) and computes `P Z (Uᴴ)⁻¹ Q₁ᴴ`.
 */
function pinv2DField<T, R>(
  mat: readonly (readonly T[])[],
  rows: number,
  cols: number,
  ops: FieldOps<T, R>,
): T[][] {
  let maxAbs = ops.realZero;
  for (let i = 0; i < rows; i++) {
    const row = mat[i] as readonly T[];
    for (let j = 0; j < cols; j++) {
      const a = ops.abs(row[j] as T);
      if (ops.gtReal(a, maxAbs)) maxAbs = a;
    }
  }
  if (ops.isZeroReal(maxAbs)) {
    return Array.from({ length: cols }, () => new Array<T>(rows).fill(ops.zero));
  }
  const scale = ops.powerScale(maxAbs);

  // Orient so m >= n via conjugate transpose when wide: (Aᴴ)⁺ = (A⁺)ᴴ.
  const transposed = rows < cols;
  const m = transposed ? cols : rows;
  const n = transposed ? rows : cols;
  const b: T[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      const entry = transposed
        ? ops.conj((mat[j] as readonly T[])[i] as T)
        : ((mat[i] as readonly T[])[j] as T);
      return ops.divReal(entry, scale);
    }),
  );

  // Initial largest column 2-norm sets the scale-relative numerical rank tolerance.
  let maxColNormSq = ops.realZero;
  for (let j = 0; j < n; j++) {
    let colSq = ops.realZero;
    for (let i = 0; i < m; i++) {
      colSq = ops.addReal(colSq, ops.absSq((b[i] as T[])[j] as T));
    }
    if (ops.gtReal(colSq, maxColNormSq)) maxColNormSq = colSq;
  }
  const tol = ops.mulRealReal(
    ops.mulRealReal(ops.fromIntReal(Math.max(m, n)), ops.eps),
    ops.sqrtReal(maxColNormSq),
  );

  const { perm, q: q1, r: rFull, rank } = householderQR(b, m, n, tol, true, ops);

  let pinvScaled: T[][];
  if (rank === 0) {
    pinvScaled = Array.from({ length: n }, () => new Array<T>(m).fill(ops.zero));
  } else if (rank === n) {
    pinvScaled =
      (m === n ? invertSquare(b, n, ops) : undefined) ??
      unpermuteRows(backSubstituteUpper(rFull, q1, n, m, ops), perm);
  } else {
    // Rank-deficient (r < n): factor R₁ᴴ = Z U (full column rank r, no pivoting).
    const r1H: T[][] = Array.from({ length: n }, (_, j) =>
      Array.from({ length: rank }, (_, i) => ops.conj((rFull[i] as T[])[j] as T)),
    );
    const { q: z, r: u } = householderQR(r1H, n, rank, ops.realZero, false, ops);
    // Solve Uᴴ Y = Q₁ᴴ by forward substitution, then (B P)⁺ = Z Y.
    const y = forwardSubstituteConjUpper(u, q1, rank, m, ops);
    const bpPinv = multiplyMatrices(z, y, n, rank, m, ops);
    pinvScaled = unpermuteRows(bpPinv, perm);
  }

  // Undo conjugate transpose (if wide) and undo scaling: A⁺ = B⁺ / scale.
  if (transposed) {
    return Array.from({ length: cols }, (_, i) =>
      Array.from({ length: rows }, (_, j) =>
        ops.normalizeOutput(ops.divReal(ops.conj((pinvScaled[j] as T[])[i] as T), scale)),
      ),
    );
  }
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: m }, (_, j) =>
      ops.normalizeOutput(ops.divReal((pinvScaled[i] as T[])[j] as T, scale)),
    ),
  );
}

/**
 * Thin Householder QR of an `m × n` (`m >= n`) matrix `source` (not mutated).
 * When `pivot` is true, picks the remaining column of largest 2-norm at each step
 * and stops once that norm is `<= tol`. Returns `Q₁` (`m × rank`), `R` (`m × n`),
 * column permutation `perm`, and numerical `rank`.
 */
function householderQR<T, R>(
  source: readonly (readonly T[])[],
  m: number,
  n: number,
  tol: R,
  pivot: boolean,
  ops: FieldOps<T, R>,
): QRResult<T> {
  const r: T[][] = source.map((row) => [...row]);
  const perm = Array.from({ length: n }, (_, j) => j);
  const reflectors: Reflector<T, R>[] = [];
  let rank = 0;

  for (let k = 0; k < n; k++) {
    if (pivot) {
      let bestCol = k;
      let bestNormSq = ops.realZero;
      for (let j = k; j < n; j++) {
        let normSq = ops.realZero;
        for (let i = k; i < m; i++) {
          normSq = ops.addReal(normSq, ops.absSq((r[i] as T[])[j] as T));
        }
        if (ops.gtReal(normSq, bestNormSq)) {
          bestNormSq = normSq;
          bestCol = j;
        }
      }
      if (ops.lteReal(ops.sqrtReal(bestNormSq), tol)) break;
      if (bestCol !== k) {
        [perm[k], perm[bestCol]] = [perm[bestCol] as number, perm[k] as number];
        for (let i = 0; i < m; i++) {
          const row = r[i] as T[];
          [row[k], row[bestCol]] = [row[bestCol] as T, row[k] as T];
        }
      }
    }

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
    } else if (!pivot && ops.isZeroReal(ops.absSq(x0))) {
      break;
    }

    rank++;
  }

  // Accumulate thin Q₁ (m × rank) in reverse reflector order: O(m · rank²).
  const q: T[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: rank }, (_, j) => (i === j ? ops.one : ops.zero)),
  );
  for (let idx = reflectors.length - 1; idx >= 0; idx--) {
    const reflector = reflectors[idx] as Reflector<T, R>;
    applyReflector(q, reflector, reflector.start, rank, ops);
  }

  return { perm, q, r, rank };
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

/** Solve `Uᴴ Y = Q₁ᴴ` where `U` is `rank × rank` upper triangular (`Uᴴ` lower triangular) and `Q₁` is `m × rank`. */
function forwardSubstituteConjUpper<T, R>(
  u: readonly (readonly T[])[],
  q1: readonly (readonly T[])[],
  rank: number,
  m: number,
  ops: FieldOps<T, R>,
): T[][] {
  const y: T[][] = Array.from({ length: rank }, () => new Array<T>(m));
  for (let i = 0; i < rank; i++) {
    const diag = ops.conj((u[i] as readonly T[])[i] as T);
    const yRow = y[i] as T[];
    for (let c = 0; c < m; c++) {
      let sum = ops.conj((q1[c] as readonly T[])[i] as T);
      for (let k = 0; k < i; k++) {
        sum = ops.sub(
          sum,
          ops.mul(ops.conj((u[k] as readonly T[])[i] as T), (y[k] as T[])[c] as T),
        );
      }
      yRow[c] = ops.div(sum, diag);
    }
  }
  return y;
}

/** Multiply `a` (`rows × inner`) by `b` (`inner × cols`). */
function multiplyMatrices<T, R>(
  a: readonly (readonly T[])[],
  b: readonly (readonly T[])[],
  rows: number,
  inner: number,
  cols: number,
  ops: FieldOps<T, R>,
): T[][] {
  return Array.from({ length: rows }, (_, i) => {
    const aRow = a[i] as readonly T[];
    return Array.from({ length: cols }, (_, j) => {
      let sum = ops.zero;
      for (let k = 0; k < inner; k++) {
        sum = ops.add(sum, ops.mul(aRow[k] as T, (b[k] as readonly T[])[j] as T));
      }
      return sum;
    });
  });
}

/** Invert column permutation: `(P X)[perm[j]] = X[j]`. */
function unpermuteRows<T>(x: readonly T[][], perm: readonly number[]): T[][] {
  const result = new Array<T[]>(x.length);
  for (let j = 0; j < perm.length; j++) {
    result[perm[j] as number] = x[j] as T[];
  }
  return result;
}

/**
 * Direct inverse of a full-rank `n × n` scaled matrix via 2×2 closed form or
 * partial-pivoting Gauss-Jordan, returning `undefined` if an exact zero pivot
 * appears (so the caller falls back to the already-computed QR solve).
 */
function invertSquare<T, R>(
  b: readonly (readonly T[])[],
  n: number,
  ops: FieldOps<T, R>,
): T[][] | undefined {
  if (n === 1) {
    const entry = (b[0] as readonly T[])[0] as T;
    if (ops.isZeroReal(ops.abs(entry))) return undefined;
    return [[ops.div(ops.one, entry)]];
  }
  if (n === 2) {
    const [a00, a01] = b[0] as readonly [T, T];
    const [a10, a11] = b[1] as readonly [T, T];
    const det = ops.sub(ops.mul(a00, a11), ops.mul(a01, a10));
    if (ops.isZeroReal(ops.abs(det))) return undefined;
    return [
      [ops.div(a11, det), ops.div(ops.neg(a01), det)],
      [ops.div(ops.neg(a10), det), ops.div(a00, det)],
    ];
  }

  const a: T[][] = b.map((row) => [...row]);
  const inv: T[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? ops.one : ops.zero)),
  );

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = ops.abs((a[col] as T[])[col] as T);
    for (let i = col + 1; i < n; i++) {
      const cand = ops.abs((a[i] as T[])[col] as T);
      if (ops.gtReal(cand, pivotAbs)) {
        pivotAbs = cand;
        pivotRow = i;
      }
    }
    if (ops.isZeroReal(pivotAbs)) return undefined;
    if (pivotRow !== col) {
      [a[col], a[pivotRow]] = [a[pivotRow] as T[], a[col] as T[]];
      [inv[col], inv[pivotRow]] = [inv[pivotRow] as T[], inv[col] as T[]];
    }

    const aPivot = a[col] as T[];
    const invPivot = inv[col] as T[];
    const diag = aPivot[col] as T;
    for (let j = col; j < n; j++) aPivot[j] = ops.div(aPivot[j] as T, diag);
    for (let j = 0; j < n; j++) invPivot[j] = ops.div(invPivot[j] as T, diag);

    for (let i = 0; i < n; i++) {
      if (i === col) continue;
      const aRow = a[i] as T[];
      const factor = aRow[col] as T;
      if (ops.isZeroReal(ops.abs(factor))) continue;
      const invRow = inv[i] as T[];
      for (let j = col; j < n; j++) {
        aRow[j] = ops.sub(aRow[j] as T, ops.mul(factor, aPivot[j] as T));
      }
      for (let j = 0; j < n; j++) {
        invRow[j] = ops.sub(invRow[j] as T, ops.mul(factor, invPivot[j] as T));
      }
    }
  }
  return inv;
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
