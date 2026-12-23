/**
 * @fileoverview Matrices over a prime field Z/p with p ≡ 1 (mod 4), where i has an
 * image: residues of an exact matrix, its characteristic polynomial, and ranks. Every
 * product stays below 2^53, so 64-bit floats compute it exactly.
 * @module services/math/modular-matrix
 */

import type { ExactRow } from './exact-matrix.js';

/** Primes stay below 2^26, so `a + b·c` of three residues stays below 2^53. */
const PRIME_LIMIT = 2 ** 26;

/** Arithmetic modulo a prime p ≡ 1 (mod 4), on residues held as floats in 0..p-1. */
export interface PrimeField {
  /** The inverse of a nonzero residue. */
  readonly invert: (x: number) => number;
  /** The residue of a bigint. */
  readonly of: (x: bigint) => number;
  readonly p: number;
  /** The residue of an integer 0 ≤ x < 2^53. */
  readonly reduce: (x: number) => number;
  /** A square root of -1, the image of i. */
  readonly unit: number;
}

export function primeField(p: number): PrimeField {
  const reciprocal = 1 / p;
  const modulus = BigInt(p);
  // The float quotient can be off by one either way.
  const reduce = (x: number) => {
    const r = x - Math.floor(x * reciprocal) * p;
    return r < 0 ? r + p : r >= p ? r - p : r;
  };
  const power = (base: number, exponent: number) => {
    let result = 1;
    for (let square = base, rest = exponent; rest > 0; rest = Math.floor(rest / 2)) {
      if (rest % 2 === 1) result = reduce(result * square);
      square = reduce(square * square);
    }
    return result;
  };
  // g^((p-1)/4) squares to g^((p-1)/2), which is -1 for half of all g.
  let unit = 1;
  for (let g = 2; reduce(unit * unit) !== p - 1; g++) unit = power(g, (p - 1) / 4);
  return {
    p,
    unit,
    reduce,
    invert: (x) => power(x, p - 2),
    of: (x) => {
      // A bigint remainder costs several times a float one.
      const float = Number(x);
      const r = Math.abs(Number.isSafeInteger(float) ? float : Number(x % modulus));
      const residue = reduce(r);
      return float < 0 && residue > 0 ? p - residue : residue;
    },
  };
}

function isPrime(n: number): boolean {
  if (n % 2 === 0) return n === 2;
  for (let d = 3; d * d <= n; d += 2) if (n % d === 0) return false;
  return n > 1;
}

/** The primes p ≡ 1 (mod 4) at or above `start`, ascending. */
export function* primesFrom(start: number): Generator<number, never> {
  for (let n = Math.ceil((start - 1) / 4) * 4 + 1; ; n += 4) if (isPrime(n)) yield n;
}

/** The largest primes p ≡ 1 (mod 4) that a {@link PrimeField} takes, descending. */
export function* largePrimes(): Generator<number, void> {
  for (let n = PRIME_LIMIT - 3; n > 1; n -= 4) if (isPrime(n)) yield n;
}

/**
 * The image of a square exact matrix under i ↦ `unit`, or `undefined` when p divides
 * a row's denominator. `unit` is one of the field's two square roots of -1.
 */
export function residues(
  rows: readonly ExactRow[],
  field: PrimeField,
  unit = field.unit,
): Float64Array[] | undefined {
  const matrix: Float64Array[] = [];
  for (const row of rows) {
    const image = rowResidues(row, rows.length, field, unit);
    if (!image) return undefined;
    matrix.push(image);
  }
  return matrix;
}

/** The image of one row of `width` columns, as in {@link residues}. */
export function rowResidues(
  { denominator, entries }: ExactRow,
  width: number,
  field: PrimeField,
  unit = field.unit,
): Float64Array | undefined {
  const divisor = denominator === 1n ? 1 : field.of(denominator);
  if (divisor === 0) return undefined;
  const scale = divisor === 1 ? 1 : field.invert(divisor);
  const image = new Float64Array(width);
  for (const { column, re, im } of entries) {
    const value = im === 0n ? field.of(re) : field.reduce(field.of(re) + field.of(im) * unit);
    image[column] = field.reduce(value * scale);
  }
  return image;
}

/** `target - factor · source` in place, from index `from` on. */
function subtractRow(
  target: Float64Array,
  source: Float64Array,
  factor: number,
  from: number,
  { p, reduce }: PrimeField,
): void {
  const negated = p - factor;
  for (let j = from; j < target.length; j++) {
    const x = source[j] as number;
    if (x !== 0) target[j] = reduce((target[j] as number) + negated * x);
  }
}

/**
 * The coefficients of det(x·I - A) over the field, constant term first. Reduces `a`
 * to Hessenberg form in place by similarity transforms, then expands the determinant
 * along its last column for each leading block.
 */
export function characteristicPolynomial(a: Float64Array[], field: PrimeField): Float64Array {
  const { reduce, invert } = field;
  const n = a.length;
  for (let k = 0; k + 2 < n; k++) {
    let pivot = k + 1;
    while (pivot < n && (a[pivot] as Float64Array)[k] === 0) pivot++;
    if (pivot === n) continue;
    if (pivot !== k + 1) {
      [a[pivot], a[k + 1]] = [a[k + 1] as Float64Array, a[pivot] as Float64Array];
      for (const row of a) [row[pivot], row[k + 1]] = [row[k + 1] as number, row[pivot] as number];
    }
    const source = a[k + 1] as Float64Array;
    const inverse = invert(source[k] as number);
    const factors = new Float64Array(n);
    for (let i = k + 2; i < n; i++) {
      const target = a[i] as Float64Array;
      if (target[k] === 0) continue;
      const factor = reduce((target[k] as number) * inverse);
      factors[i] = factor;
      subtractRow(target, source, factor, k, field);
    }
    // The inverse transform on the columns: column k+1 gains factor · column i.
    for (const row of a) {
      let sum = row[k + 1] as number;
      for (let i = k + 2; i < n; i++) {
        const x = row[i] as number;
        if (x !== 0) sum = reduce(sum + (factors[i] as number) * x);
      }
      row[k + 1] = sum;
    }
  }
  const polynomials: Float64Array[] = [Float64Array.of(1)];
  for (let k = 0; k < n; k++) {
    const previous = polynomials[k] as Float64Array;
    const next = new Float64Array(k + 2);
    next.set(previous, 1);
    let product = 1;
    for (let i = k; i >= 0 && product !== 0; i--) {
      const entry = (a[i] as Float64Array)[k] as number;
      if (entry !== 0) {
        subtractRow(
          next.subarray(0, i + 1),
          polynomials[i] as Float64Array,
          reduce(entry * product),
          0,
          field,
        );
      }
      if (i > 0) product = reduce(product * ((a[i] as Float64Array)[i - 1] as number));
    }
    polynomials.push(next);
  }
  return polynomials[n] as Float64Array;
}

/**
 * The roots of a monic polynomial over the field with their multiplicities, when it is
 * a product of linear factors, else `undefined`. Tries every residue, so `p` is small.
 */
export function linearFactors(
  polynomial: Float64Array,
  { p, reduce }: PrimeField,
): Map<number, number> | undefined {
  const roots = new Map<number, number>();
  let rest = polynomial;
  for (let x = 0; x < p && rest.length > 1; x++) {
    for (;;) {
      // Horner's scheme leaves the quotient by (X - x) above the value at x.
      let value = 0;
      for (let k = rest.length - 1; k >= 0; k--) value = reduce(value * x + (rest[k] as number));
      if (value !== 0 || rest.length === 1) break;
      const quotient = new Float64Array(rest.length - 1);
      let carry = 0;
      for (let k = rest.length - 1; k > 0; k--) {
        carry = reduce(carry * x + (rest[k] as number));
        quotient[k - 1] = carry;
      }
      rest = quotient;
      roots.set(x, (roots.get(x) ?? 0) + 1);
    }
  }
  return rest.length === 1 ? roots : undefined;
}

/**
 * Vectors in echelon form over the field. Vectors independent modulo p come from
 * vectors independent over the complex rationals, so `add` never reports a dependent
 * one as independent.
 */
export function echelon(field: PrimeField): { add(vector: Float64Array): boolean } {
  const basis: { pivot: number; vector: Float64Array }[] = [];
  return {
    /** Add a vector, reduced in place, and report whether it is independent of the earlier ones. */
    add(vector) {
      for (const { pivot, vector: earlier } of basis) {
        const factor = vector[pivot] as number;
        if (factor !== 0) subtractRow(vector, earlier, factor, pivot, field);
      }
      const pivot = vector.findIndex((x) => x !== 0);
      if (pivot === -1) return false;
      const inverse = field.invert(vector[pivot] as number);
      for (let j = pivot; j < vector.length; j++) {
        vector[j] = field.reduce((vector[j] as number) * inverse);
      }
      basis.push({ pivot, vector });
      return true;
    },
  };
}
