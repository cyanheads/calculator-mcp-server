/**
 * @fileoverview `pinv` under numericType "Fraction": the Moore–Penrose inverse of a
 * matrix of exact entries, computed over integers.
 * @module services/math/exact-pinv
 */

import { all, isComplex, isMatrix, type MathJsInstance } from 'mathjs';
import type { ComplexRationals } from './complex-rational.js';
import { dot } from './exact-integers.js';
import {
  complexWriter,
  EXACT_COMPLEX_MAX_SIZE,
  type ExactMatrix,
  entryWriter,
  type GaussianRational,
  readMatrix,
  rowsDenominator,
} from './exact-matrix.js';
import { lazyFactory } from './lazy-factory.js';
import type { NamedFactory, Typed, TypedFunction } from './mathjs-internals.js';

/**
 * A factory for a `pinv` that is exact for every matrix and vector of exact entries.
 *
 * math.js's own compares entries with zero in floating point, to a tolerance, and takes
 * the leading columns for the independent ones, so in this mode it returns
 * [1/2^45, 0; 0, 0] as its own pseudoinverse and fails for most singular matrices. It
 * still answers for entries with no exact value here (a BigNumber, a rounded float) and
 * for a complex matrix past {@link EXACT_COMPLEX_MAX_SIZE} on a side. A square matrix of
 * full rank takes the instance's exact `inv`, so both give its inverse the same types.
 */
export function exactPinv(math: MathJsInstance, exact: ComplexRationals): unknown {
  const floatPinv = (all as unknown as Record<string, NamedFactory>).createPinv as NamedFactory;
  return lazyFactory('pinv', floatPinv.dependencies, (dependencies) => {
    const { divideScalar, inv, matrix, typed } = dependencies as unknown as {
      divideScalar: TypedFunction;
      inv: TypedFunction;
      matrix(items: unknown[], storage: string): unknown;
      typed: Typed;
    };
    const own = floatPinv(dependencies);
    const pinv = (x: unknown): unknown => {
      const items = (isMatrix(x) ? x.toArray() : x) as unknown[];
      const rows = rowsOf(items);
      const read = rows && readMatrix(rows, exact);
      if (!read || !supported(read, rows)) return own(x);
      const values = pseudoinverse(read, (rows[0] as unknown[]).length);
      if (!values) return inv(x);
      const { kinds } = read;
      // A complex matrix keeps Complex entries, as in `inv`.
      const write = kinds.complex
        ? complexWriter(math, exact)
        : entryWriter(math, exact, kinds, kinds.fraction ? 'Fraction' : 'number');
      const entries = values.map((row) => row.map(write));
      const result = Array.isArray(items[0]) ? entries : (entries[0] as unknown[]);
      return isMatrix(x) ? matrix(result, x.storage()) : result;
    };
    return typed('pinv', {
      'Array | Matrix': pinv,
      // math.js takes a Complex within a float tolerance of zero for zero. A signature for
      // one would also catch a Fraction, which converts to it.
      any: (x: unknown) =>
        isComplex(x) && !(x.re === 0 && x.im === 0) ? divideScalar(1, x) : own(x),
    });
  });
}

/** The rows of a matrix, or of a vector as one column; `undefined` for an empty or ragged array, or more dimensions. */
function rowsOf(items: readonly unknown[]): unknown[][] | undefined {
  const isScalar = (item: unknown) => !Array.isArray(item);
  if (items.length > 0 && items.every(isScalar)) return items.map((item) => [item]);
  const width = Array.isArray(items[0]) ? items[0].length : 0;
  const isRow = (row: unknown) => Array.isArray(row) && row.length === width && row.every(isScalar);
  return width > 0 && items.every(isRow) ? (items as unknown[][]) : undefined;
}

function supported({ kinds }: ExactMatrix, rows: readonly (readonly unknown[])[]): boolean {
  if (kinds.big || kinds.rounded) return false;
  const side = Math.max(rows.length, (rows[0] as unknown[]).length);
  return !kinds.nonreal || side <= EXACT_COMPLEX_MAX_SIZE;
}

/**
 * The pseudoinverse of a nonempty matrix `width` columns wide, or `undefined` when it
 * is square with full rank, so that its inverse is the pseudoinverse.
 *
 * With C a basis of A's column space and R one of its row space, A⁺ is
 * Rᵀ·(Cᵀ·A·Rᵀ)⁻¹·Cᵀ for a real A. Independent columns and rows of A are such bases, and
 * they stay integers when A is one, so only the inverse divides. A complex A + Bi takes
 * the real matrix [A, −B; B, A], whose pseudoinverse has the same form.
 */
function pseudoinverse(
  { kinds, rows }: ExactMatrix,
  width: number,
): GaussianRational[][] | undefined {
  const denominator = rowsDenominator(rows);
  const { nonreal } = kinds;
  const height = rows.length;
  const a = Array.from({ length: nonreal ? 2 * height : height }, () =>
    new Array<bigint>(nonreal ? 2 * width : width).fill(0n),
  );
  for (const [i, row] of rows.entries()) {
    const scale = denominator / row.denominator;
    const [upper, lower] = [a[i] as bigint[], a[i + height]];
    for (const { column, re, im } of row.entries) {
      upper[column] = re * scale;
      if (!lower) continue;
      upper[column + width] = -im * scale;
      lower[column] = im * scale;
      lower[column + width] = re * scale;
    }
  }
  const pivots = eliminate(
    a.map((row) => [...row]),
    (a[0] as bigint[]).length,
    'below',
  );
  if (width === height && pivots.rows.length === a.length) return undefined;
  const basis = pivots.rows.map((i) => a[i] as bigint[]);
  const columns = pivots.columns.map((j) => a.map((row) => row[j] as bigint));
  // Row i is [(Cᵀ·A·Rᵀ)ᵢ | (Cᵀ)ᵢ], which elimination turns into [pivot·I | pivot·(Cᵀ·A·Rᵀ)⁻¹·Cᵀ].
  const system = columns.map((column) => {
    const image = combination(column, a);
    return [...basis.map((row) => dot(image, row)), ...column];
  });
  const { pivot } = eliminate(system, basis.length, 'all');
  const solution = system.map((row) => row.slice(basis.length));
  /** Row j of A⁺, times pivot / denominator, up to the first `height` columns. */
  const numerators = (j: number): bigint[] =>
    combination(
      basis.map((row) => row[j] as bigint),
      solution,
      height,
    );
  const factor = pivot < 0n ? -denominator : denominator;
  const divisor = pivot < 0n ? -pivot : pivot;
  return Array.from({ length: width }, (_, j) => {
    const re = numerators(j);
    const im = nonreal ? numerators(j + width) : undefined;
    return re.map((part, i) => ({
      re: part * factor,
      im: (im?.[i] ?? 0n) * factor,
      denominator: divisor,
    }));
  });
}

/** `Σ weights[k] · rows[k]`, over the first `width` columns. */
function combination(
  weights: readonly bigint[],
  rows: readonly (readonly bigint[])[],
  width = rows[0]?.length ?? 0,
): bigint[] {
  const sum = new Array<bigint>(width).fill(0n);
  for (const [k, weight] of weights.entries()) {
    if (weight === 0n) continue;
    const row = rows[k] as readonly bigint[];
    for (let j = 0; j < width; j++) {
      const value = row[j] as bigint;
      if (value !== 0n) sum[j] = (sum[j] as bigint) + weight * value;
    }
  }
  return sum;
}

/**
 * Eliminate an integer matrix in place on its first `width` columns, without
 * fractions: each step's division by the previous pivot is exact (Bareiss). `rows` and
 * `columns` are the original positions of a largest independent set of each. With
 * `all`, rows above a pivot are cleared too, which leaves the last `pivot` in every
 * pivot position.
 */
function eliminate(
  matrix: bigint[][],
  width: number,
  cleared: 'all' | 'below',
): { columns: number[]; pivot: bigint; rows: number[] } {
  const order = matrix.map((_, i) => i);
  const columns: number[] = [];
  let previous = 1n;
  for (let column = 0; column < width && columns.length < matrix.length; column++) {
    const r = columns.length;
    const found = matrix.findIndex((row, i) => i >= r && row[column] !== 0n);
    if (found === -1) continue;
    [matrix[r], matrix[found]] = [matrix[found] as bigint[], matrix[r] as bigint[]];
    [order[r], order[found]] = [order[found] as number, order[r] as number];
    const source = matrix[r] as bigint[];
    const pivot = source[column] as bigint;
    for (let i = cleared === 'all' ? 0 : r + 1; i < matrix.length; i++) {
      const target = matrix[i] as bigint[];
      const factor = target[column] as bigint;
      if (i === r || (factor === 0n && pivot === previous)) continue;
      for (let j = 0; j < target.length; j++) {
        const x = target[j] as bigint;
        const y = source[j] as bigint;
        if (x === 0n && (y === 0n || factor === 0n)) continue;
        target[j] = (pivot * x - factor * y) / previous;
      }
    }
    previous = pivot;
    columns.push(column);
  }
  return { columns, pivot: previous, rows: order.slice(0, columns.length) };
}
