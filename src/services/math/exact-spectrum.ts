/**
 * @fileoverview The eigenvalues of a matrix of exact complex rationals, when every one
 * of them is a complex rational: found and proved without floating point.
 * @module services/math/exact-spectrum
 */

import type { Gaussian } from './complex-rational.js';
import { checkEvaluationDeadline } from './evaluation-deadline.js';
import { absolute, bitLength, log2 } from './exact-integers.js';
import {
  diagonalBlocks,
  type ExactRow,
  type GaussianRational,
  reduced,
  rowsDenominator,
  submatrix,
} from './exact-matrix.js';
import { FractionResultError } from './fraction-failure.js';
import {
  characteristicPolynomial,
  largePrimes,
  linearFactors,
  type PrimeField,
  primeField,
  primesFrom,
  residues,
} from './modular-matrix.js';

/**
 * How many primes a characteristic polynomial must factor over before its integer
 * coefficients are computed. A polynomial with an irrational root fails to factor
 * modulo a positive share of all primes (half of them for a quadratic), so an
 * irrational spectrum is refused after a few cheap reductions.
 */
const FACTOR_CHECKS = 3;

/** Entries below this take their residues without a division: the large primes stay above it. */
const SMALL_ENTRY = 2n ** 24n;

function irrationalEigenvalue(): FractionResultError {
  return new FractionResultError(
    'fraction_unsupported',
    'The matrix has an irrational eigenvalue.',
  );
}

/**
 * Every eigenvalue of a square matrix, in lowest terms, repeated by algebraic
 * multiplicity. Fails with `fraction_unsupported` when one of them is not a complex
 * rational.
 */
export function exactEigenvalues(rows: readonly ExactRow[]): GaussianRational[] {
  return diagonalBlocks(rows).flatMap((block) => {
    checkEvaluationDeadline();
    const inside = submatrix(rows, block);
    return inside.length === 1 ? [diagonalEntry(inside[0] as ExactRow)] : blockEigenvalues(inside);
  });
}

function diagonalEntry({ denominator, entries: [entry] }: ExactRow): GaussianRational {
  return entry ? { re: entry.re, im: entry.im, denominator } : { re: 0n, im: 0n, denominator: 1n };
}

/**
 * The eigenvalues of an irreducible block A of two rows or more. With D the common
 * denominator, D·A has Gaussian integer entries, so its characteristic polynomial is
 * monic over the Gaussian integers and a complex rational eigenvalue of it is a
 * Gaussian integer. Such roots reduce to roots modulo every prime p ≡ 1 (mod 4): a
 * polynomial that does not split modulo one has an irrational root, and one that does
 * is split by lifting its roots to powers of p until they fix a Gaussian integer.
 */
function blockEigenvalues(rows: readonly ExactRow[]): GaussianRational[] {
  const denominator = rowsDenominator(rows);
  let polynomial: Gaussian[] | undefined;
  let checks = 0;
  // Past 4n², two of n roots rarely meet modulo p; a prime where they do is skipped.
  for (const p of primesFrom(4 * rows.length ** 2)) {
    checkEvaluationDeadline();
    const field = primeField(p);
    const matrix = residues(rows, field);
    if (!matrix) continue;
    const factors = linearFactors(characteristicPolynomial(matrix, field), field);
    if (!factors) throw irrationalEigenvalue();
    if (++checks < FACTOR_CHECKS) continue;
    polynomial ??= integerCharacteristicPolynomial(rows, denominator);
    const roots = liftRoots(polynomial, rootBound(rows, denominator), factors, denominator, field);
    if (roots) return roots.map(([re, im]) => reduced({ re, im, denominator }));
  }
  throw irrationalEigenvalue();
}

/** A bound on |λ| for every eigenvalue λ of D·A: its largest row sum of |re| + |im|. */
function rootBound(rows: readonly ExactRow[], denominator: bigint): bigint {
  let bound = 0n;
  for (const row of rows) {
    let sum = 0n;
    for (const { re, im } of row.entries) sum += absolute(re) + absolute(im);
    sum *= denominator / row.denominator;
    if (sum > bound) bound = sum;
  }
  return bound;
}

/**
 * Bits that hold twice any coefficient of the characteristic polynomial of D·A. The
 * k-th coefficient is a sum of C(n, k) products of k eigenvalues, so it is at most
 * C(n, k)·m^k for their mean magnitude m, and Schur's inequality bounds m by ‖D·A‖/√n
 * in the Frobenius norm. The sum of those bounds over k is (1 + ‖D·A‖/√n)^n.
 */
function coefficientBits(rows: readonly ExactRow[], denominator: bigint): number {
  let squares = 0n;
  for (const row of rows) {
    let sum = 0n;
    for (const { re, im } of row.entries) sum += re * re + im * im;
    squares += sum * (denominator / row.denominator) ** 2n;
  }
  const mean = (log2(squares, bitLength(squares)) - Math.log2(rows.length)) / 2;
  // log2(1 + 2^x) is x to within a float's precision past 60; the margin covers rounding.
  const bits = rows.length * (mean > 60 ? mean : Math.log2(1 + 2 ** mean));
  return bits * (1 + 2 ** -40) + 3;
}

/**
 * det(x·I - D·A) over the Gaussian integers, constant term first, by the Chinese
 * remainder theorem from its residues modulo enough large primes to exceed twice
 * every coefficient ({@link coefficientBits}).
 */
function integerCharacteristicPolynomial(
  rows: readonly ExactRow[],
  denominator: bigint,
): Gaussian[] {
  const n = rows.length;
  const real = rows.every(({ entries }) => entries.every(({ im }) => im === 0n));
  const re = new Array<bigint>(n + 1).fill(0n);
  const im = new Array<bigint>(n + 1).fill(0n);
  const bits = coefficientBits(rows, denominator);
  const integers = smallIntegers(rows);
  let modulus = 1n;
  /** Move `parts`, known modulo `modulus`, to the residues `next` modulo p as well. */
  const extend = (parts: bigint[], next: (k: number) => number, inverse: number, f: PrimeField) => {
    for (let k = 0; k <= n; k++) {
      const known = parts[k] as bigint;
      const gap = f.reduce(f.reduce(next(k) + f.p - f.of(known)) * inverse);
      if (gap !== 0) parts[k] = known + modulus * BigInt(gap);
    }
  };
  let covered = 0;
  for (const p of largePrimes()) {
    checkEvaluationDeadline();
    const field = primeField(p);
    const { reduce } = field;
    const matrix =
      integers?.map((row) => row.map((x) => (x < 0 ? x + p : x))) ?? residues(rows, field);
    if (!matrix) continue;
    // Coefficient k of D·A's polynomial is D^(n-k) times A's.
    const scales = new Float64Array(n + 1).fill(1);
    const scale = field.of(denominator);
    for (let k = n - 1; k >= 0; k--) scales[k] = reduce((scales[k + 1] as number) * scale);
    const coefficients = (image: Float64Array[]) =>
      characteristicPolynomial(image, field).map((c, k) => reduce(c * (scales[k] as number)));
    const first = coefficients(matrix);
    const inverse = field.invert(field.of(modulus));
    if (real) {
      extend(re, (k) => first[k] as number, inverse, field);
    } else {
      // The images under i ↦ u and i ↦ -u are re + u·im and re - u·im.
      const second = coefficients(residues(rows, field, p - field.unit) as Float64Array[]);
      const half = field.invert(2);
      const halfUnit = field.invert(reduce(2 * field.unit));
      const sum = (k: number) => reduce((first[k] as number) + (second[k] as number));
      const difference = (k: number) => reduce((first[k] as number) + p - (second[k] as number));
      extend(re, (k) => reduce(sum(k) * half), inverse, field);
      extend(im, (k) => reduce(difference(k) * halfUnit), inverse, field);
    }
    modulus *= BigInt(p);
    covered += Math.log2(p);
    if (covered > bits) break;
  }
  const centered = (x: bigint) => (2n * x > modulus ? x - modulus : x);
  return re.map((part, k) => [centered(part), centered(im[k] as bigint)]);
}

/**
 * The entries as floats, when they are integers smaller than every prime
 * {@link integerCharacteristicPolynomial} takes: residues up to a sign.
 */
function smallIntegers(rows: readonly ExactRow[]): Float64Array[] | undefined {
  const small = rows.every(
    ({ denominator, entries }) =>
      denominator === 1n &&
      entries.every(({ re, im }) => im === 0n && re > -SMALL_ENTRY && re < SMALL_ENTRY),
  );
  if (!small) return undefined;
  return rows.map(({ entries }) => {
    const row = new Float64Array(rows.length);
    for (const { column, re } of entries) row[column] = Number(re);
    return row;
  });
}

/** `x` modulo `m > 0`, in 0..m-1. */
function mod(x: bigint, m: bigint): bigint {
  const r = x % m;
  return r < 0n ? r + m : r;
}

/** The inverse of `x` modulo `m`, for coprime `x` and `m`. */
function modularInverse(x: bigint, m: bigint): bigint {
  let [r, next] = [m, mod(x, m)];
  let [t, u] = [0n, 1n];
  while (next) {
    const q = r / next;
    [r, next] = [next, r - q * next];
    [t, u] = [u, t - q * u];
  }
  return mod(t, m);
}

/** `n / d` rounded to a nearest integer, for `d > 0`. */
function roundedQuotient(n: bigint, d: bigint): bigint {
  const doubled = 2n * n + d;
  const q = doubled / (2n * d);
  return doubled < 0n && q * 2n * d !== doubled ? q - 1n : q;
}

/**
 * The Gaussian-integer roots of a monic polynomial, repeated by multiplicity, from
 * its linear `factors` modulo p (those of A; a root of D·A is D times one). Returns
 * `undefined` unless the product of (x - root) over the result is the polynomial.
 *
 * Z[i] modulo a Gaussian prime of norm p is Z/p, and modulo its power γ of norm N it
 * is Z/N, so Newton's method over Z/N lifts each root modulo p to a residue modulo γ.
 * A Gaussian integer smaller than √N/2 is the smallest one with its residue.
 */
function liftRoots(
  polynomial: readonly Gaussian[],
  bound: bigint,
  factors: ReadonlyMap<number, number>,
  denominator: bigint,
  { p, unit }: PrimeField,
): Gaussian[] | undefined {
  let [c, d] = gaussianPrime(p, unit);
  let norm = BigInt(p);
  let doublings = 0;
  while (norm <= 4n * bound * bound) {
    checkEvaluationDeadline();
    [c, d] = [c * c - d * d, 2n * c * d];
    norm *= norm;
    doublings++;
  }
  // c + d·i ≡ 0 modulo γ gives i its image in Z/N.
  const i = mod(-c * modularInverse(d, norm), norm);
  const images = polynomial.map(([re, im]) => mod(re + im * i, norm));
  const roots: Gaussian[] = [];
  let rest = polynomial;
  for (const [factor, multiplicity] of factors) {
    checkEvaluationDeadline();
    // A root of multiplicity m is a simple root of the (m-1)-th derivative.
    const simple = hasseDerivative(images, multiplicity - 1);
    const slope = hasseDerivative(simple, 1);
    let x = mod(BigInt(factor) * denominator, norm);
    for (let step = 0; step < doublings; step++) {
      checkEvaluationDeadline();
      const correction = valueAt(simple, x, norm) * modularInverse(valueAt(slope, x, norm), norm);
      x = mod(x - correction, norm);
    }
    const [q, r] = [roundedQuotient(x * c, norm), roundedQuotient(-x * d, norm)];
    const root: Gaussian = [x - c * q + d * r, -(c * r + d * q)];
    for (let count = 0; count < multiplicity; count++) {
      const quotient = divideOut(rest, root);
      if (!quotient) return undefined;
      rest = quotient;
      roots.push(root);
    }
  }
  return roots;
}

/** A Gaussian integer c + d·i of norm p that is zero under i ↦ `unit` modulo p. */
function gaussianPrime(p: number, unit: number): [c: bigint, d: bigint] {
  for (let d = 1; ; d++) {
    const c = Math.round(Math.sqrt(p - d * d));
    if (c * c + d * d !== p) continue;
    return [BigInt(c), BigInt((c + d * unit) % p === 0 ? d : -d)];
  }
}

/** The `order`-th derivative over `order`!, which keeps integer coefficients: Σ C(k, order)·c_k·x^(k-order). */
function hasseDerivative(coefficients: readonly bigint[], order: number): bigint[] {
  let binomial = 1n;
  return coefficients.slice(order).map((c, j) => {
    if (j > 0) binomial = (binomial * BigInt(j + order)) / BigInt(j);
    return c * binomial;
  });
}

function valueAt(coefficients: readonly bigint[], x: bigint, modulus: bigint): bigint {
  return coefficients.reduceRight((value, c) => mod(value * x + c, modulus), 0n);
}

/** The quotient of a polynomial by (x - root), or `undefined` when the root is not one. */
function divideOut(polynomial: readonly Gaussian[], root: Gaussian): Gaussian[] | undefined {
  const quotient: Gaussian[] = [];
  let [re, im] = [0n, 0n];
  for (let k = polynomial.length - 1; k >= 0; k--) {
    const [a, b] = polynomial[k] as Gaussian;
    [re, im] = [re * root[0] - im * root[1] + a, re * root[1] + im * root[0] + b];
    if (k > 0) quotient[k - 1] = [re, im];
  }
  return re === 0n && im === 0n ? quotient : undefined;
}
