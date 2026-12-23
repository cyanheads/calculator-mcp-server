/**
 * @fileoverview `eigs` (and `eigenvalues`, which calls it) under numericType
 * "Fraction": exact eigenvalues, and those of math.js's eigenvectors that satisfy
 * A·v = λ·v exactly.
 * @module services/math/exact-eigs
 */

import {
  create,
  eigsDependencies,
  isComplex,
  isFraction,
  isMatrix,
  type MathJsInstance,
} from 'mathjs';
import type { ComplexRationals } from './complex-rational.js';
import {
  type ExactRow,
  entryWriter,
  type GaussianRational,
  readMatrix,
  reduced,
  resultKinds,
} from './exact-matrix.js';
import { exactEigenvalues } from './exact-spectrum.js';
import { FractionResultError } from './fraction-failure.js';
import { lazyFactory } from './lazy-factory.js';
import type { Typed } from './mathjs-internals.js';
import { echelon, largePrimes, primeField, residues, rowResidues } from './modular-matrix.js';

/** What math.js's `eigs` returns; `eigenvectors` is absent when the options turn it off. */
interface EigsResult {
  eigenvectors?: { value: unknown; vector: unknown }[];
  values: unknown;
}

type Eigs = (x: unknown, options: Record<string, unknown>) => EigsResult;

/** An entry of the `eigenvectors` list: `vector` is absent when it is not proved exact. */
interface Eigenvector {
  readonly value: GaussianRational;
  readonly vector: ExactRow | undefined;
}

/**
 * A factory for an `eigs` that returns exact values only.
 *
 * math.js iterates in floating point until entries fall under a tolerance, so its
 * eigenvalues are approximations, and they can land on integers: it finds 1 twice for
 * [1, 2^-50; 2^-50, 1]. Here the eigenvalues are the roots of the exact characteristic
 * polynomial ({@link exactEigenvalues}). math.js's own result, computed in plain
 * floats, supplies the order of eigenvalues of equal magnitude and the eigenvectors
 * to check. It normalizes most vectors by a square root, so most are not exact; the
 * entry of one keeps its eigenvalue and fails when its vector is read or printed
 * ({@link unprovedEigenvector}), which leaves the values and other vectors usable.
 */
export function exactEigs(math: MathJsInstance, exact: ComplexRationals): unknown {
  const floatEigs = create(eigsDependencies as never, { number: 'number' }).eigs as unknown as Eigs;
  return lazyFactory('eigs', ['typed', 'matrix'], (dependencies) => {
    const { matrix, typed } = dependencies as { matrix(items: unknown[]): unknown; typed: Typed };
    const eigs: Eigs = (x, options) => {
      const result = approximateEigs(floatEigs, x, options);
      const read = readMatrix(arrayOf(x) as unknown[][], exact);
      if (!read) throw new FractionResultError('undefined_result', 'An entry is not finite.');
      const { rows, kinds } = read;
      // `valueOf` keeps the element objects, which the eigenvector entries share.
      const approximations = (result.values as { valueOf(): unknown[] }).valueOf();
      const values = matchedValues(approximations, exactEigenvalues(rows));
      // The entries of a vector proved below are floats, which all have finite decimals.
      const integers = kinds.nonreal ? 'Complex' : 'number';
      const write = entryWriter(math, exact, resultKinds(kinds, values), integers);
      const collect = (items: unknown[]) => (options.matricize ? matrix(items) : items);
      if (result.eigenvectors) {
        const candidates = result.eigenvectors.map(({ value, vector }): Eigenvector => {
          const row = readMatrix([arrayOf(vector)], exact)?.rows[0];
          const proved = row && eigenvalueOf(rows, row);
          if (proved) return { value: proved, vector: row };
          // An overflowed NaN is not found; it still stands for one of the eigenvalues.
          const index = Math.max(approximations.indexOf(value), 0);
          return { value: values[index] as GaussianRational, vector: undefined };
        });
        result.eigenvectors = independentVectors(rows, values, candidates).map((entry) => {
          const value = write(entry.value);
          return entry.vector
            ? { value, vector: collect(writeVector(entry.vector, rows.length, write)) }
            : unprovedEigenvector(value);
        });
      }
      result.values = collect(byMagnitude(values).map(write));
      return result;
    };
    const options = (x: unknown) => ({ matricize: isMatrix(x) });
    return typed('eigs', {
      'Array | Matrix': (x: unknown) => eigs(x, options(x)),
      'Array | Matrix, number | BigNumber | Fraction': (x: unknown, precision: unknown) =>
        eigs(x, { ...options(x), precision }),
      'Array | Matrix, Object': (x: unknown, given: Record<string, unknown>) =>
        eigs(x, { ...options(x), ...given }),
    });
  });
}

const arrayOf = (x: unknown) => (isMatrix(x) ? x.toArray() : x) as unknown[];

/**
 * math.js's result, with no values and no vectors where its iteration finds none: it
 * does not converge, a rounded eigenvalue makes the system it solves for a vector
 * singular, or a BigNumber matrix has complex eigenvalues, which it cannot compare. The
 * exact eigenvalues do not depend on it.
 */
function approximateEigs(
  floatEigs: Eigs,
  x: unknown,
  { precision, ...options }: Record<string, unknown>,
): EigsResult {
  try {
    // A literal is a Fraction in this mode, which math.js does not take for a precision.
    return floatEigs(x, {
      ...options,
      precision: isFraction(precision) ? precision.valueOf() : precision,
    });
  } catch (err) {
    if (
      !(
        err instanceof Error &&
        /failed to converge|matrix is singular|digits to BigNumber/.test(err.message)
      )
    )
      throw err;
    return { values: [], ...((options.eigenvectors ?? true) && { eigenvectors: [] }) };
  }
}

/** A row as an array of `width` math.js values. */
function writeVector(
  { denominator, entries }: ExactRow,
  width: number,
  write: (value: GaussianRational) => unknown,
): unknown[] {
  const vector = new Array<unknown>(width).fill(write({ re: 0n, im: 0n, denominator: 1n }));
  for (const { column, re, im } of entries) vector[column] = write({ re, im, denominator });
  return vector;
}

/**
 * The exact eigenvalues in the order of math.js's approximations, each matched to its
 * nearest, then those past the last approximation.
 */
function matchedValues(
  approximations: readonly unknown[],
  eigenvalues: readonly GaussianRational[],
): GaussianRational[] {
  const left = eigenvalues.map((value) => {
    const denominator = Number(value.denominator);
    return { value, re: Number(value.re) / denominator, im: Number(value.im) / denominator };
  });
  const matched = approximations.map((x) => {
    const [re, im] = isComplex(x) ? [x.re, x.im] : [Number(x), 0];
    let nearest = 0;
    let least = Number.POSITIVE_INFINITY;
    for (const [index, at] of left.entries()) {
      const distance = (at.re - re) ** 2 + (at.im - im) ** 2;
      if (distance < least) [nearest, least] = [index, distance];
    }
    return (left.splice(nearest, 1)[0] as (typeof left)[number]).value;
  });
  return [...matched, ...left.map(({ value }) => value)];
}

/** Ascending by exact magnitude, as math.js orders eigenvalues; equal ones keep their order. */
function byMagnitude(values: readonly GaussianRational[]): GaussianRational[] {
  return values
    .map((value) => ({
      value,
      square: value.re ** 2n + value.im ** 2n,
      scale: value.denominator ** 2n,
    }))
    .sort((a, b) => {
      const difference = a.square * b.scale - b.square * a.scale;
      return difference < 0n ? -1 : difference > 0n ? 1 : 0;
    })
    .map(({ value }) => value);
}

/** The λ with A·v = λ·v exactly, or `undefined` when there is none or v is zero. */
function eigenvalueOf(
  rows: readonly ExactRow[],
  { entries }: ExactRow,
): GaussianRational | undefined {
  const [first] = entries;
  if (!first) return undefined;
  const v = new Array<{ im: bigint; re: bigint } | undefined>(rows.length).fill(undefined);
  for (const entry of entries) v[entry.column] = entry;
  /** (A·v) at a row, times the row's denominator. */
  const product = (row: ExactRow): [re: bigint, im: bigint] => {
    let [re, im] = [0n, 0n];
    for (const { column, re: a, im: b } of row.entries) {
      const x = v[column];
      if (!x) continue;
      re += a * x.re - b * x.im;
      im += a * x.im + b * x.re;
    }
    return [re, im];
  };
  const pivot = rows[first.column] as ExactRow;
  const [x, y] = product(pivot);
  const { re, im, denominator } = reduced({
    re: x * first.re + y * first.im,
    im: y * first.re - x * first.im,
    denominator: pivot.denominator * (first.re ** 2n + first.im ** 2n),
  });
  const holds = rows.every((row, r) => {
    const [s, t] = product(row);
    const { re: a, im: b } = v[r] ?? { re: 0n, im: 0n };
    return (
      s * denominator === (re * a - im * b) * row.denominator &&
      t * denominator === (re * b + im * a) * row.denominator
    );
  });
  return holds ? { re, im, denominator } : undefined;
}

const keyOf = ({ re, im, denominator }: GaussianRational) => `${re} ${im} ${denominator}`;

/**
 * The eigenvectors to list: as many entries per eigenvalue as it has independent
 * eigenvectors. math.js can return too few, or repeat one under another eigenvalue's
 * count, since it compares floats with a tolerance. Of its candidates this keeps the
 * proved ones that are independent, then unproved ones up to that count, and appends
 * an unproved entry for each it did not return.
 */
function independentVectors(
  rows: readonly ExactRow[],
  values: readonly GaussianRational[],
  candidates: readonly Eigenvector[],
): Eigenvector[] {
  const [prime] = largePrimes();
  const field = primeField(prime as number);
  interface Group {
    algebraic: number;
    readonly basis: ReturnType<typeof echelon>;
    readonly proved: Set<Eigenvector>;
    readonly value: GaussianRational;
  }
  const groups = new Map<string, Group>();
  for (const value of values) {
    const group = groups.get(keyOf(value));
    if (group) group.algebraic++;
    else
      groups.set(keyOf(value), { algebraic: 1, basis: echelon(field), proved: new Set(), value });
  }
  const groupOf = ({ value }: Eigenvector) => groups.get(keyOf(value)) as Group;
  for (const candidate of candidates) {
    const image = candidate.vector && rowResidues(candidate.vector, rows.length, field);
    const { basis, proved } = groupOf(candidate);
    if (image && basis.add(image)) proved.add(candidate);
  }
  /** How many unproved entries each eigenvalue still gets. */
  const open = new Map<Group, number>();
  for (const group of groups.values()) {
    const { algebraic, proved, value } = group;
    // No eigenvalue has more independent eigenvectors than its algebraic multiplicity.
    const settled = algebraic === 1 || algebraic === proved.size;
    open.set(group, (settled ? algebraic : geometricMultiplicity(rows, value)) - proved.size);
  }
  const listed = candidates.filter((candidate) => {
    const group = groupOf(candidate);
    if (candidate.vector) return group.proved.has(candidate);
    const count = open.get(group) as number;
    open.set(group, Math.max(count - 1, 0));
    return count > 0;
  });
  const absent = [...open].flatMap(([{ value }, count]) =>
    Array.from({ length: count }, () => ({ value, vector: undefined })),
  );
  return [...listed, ...absent];
}

/**
 * The dimension of the kernel of A - λ·I. Reducing modulo a prime can only enlarge a
 * kernel, so this is the smaller of the dimensions modulo two primes.
 */
function geometricMultiplicity(rows: readonly ExactRow[], value: GaussianRational): number {
  const dimensions: number[] = [];
  for (const p of largePrimes()) {
    const field = primeField(p);
    const matrix = residues(rows, field);
    const shift = rowResidues(
      { denominator: value.denominator, entries: [{ column: 0, re: value.re, im: value.im }] },
      1,
      field,
    )?.[0];
    if (!matrix || shift === undefined) continue;
    const basis = echelon(field);
    let rank = 0;
    for (const [i, row] of matrix.entries()) {
      row[i] = field.reduce((row[i] as number) + p - shift);
      if (basis.add(row)) rank++;
    }
    dimensions.push(rows.length - rank);
    if (dimensions.length === 2) break;
  }
  return Math.min(...dimensions);
}

/**
 * An `eigenvectors` entry whose vector is not proved exact. Its eigenvalue reads as
 * usual. Reading the vector, or printing the entry or a result that holds it, fails
 * with `fraction_unsupported`. The failing members are not enumerable, so walking the
 * result, as the evaluator does after every call, leaves its other values usable;
 * `clone` keeps them on the copy math.js makes when it reads an element of a matrix.
 */
function unprovedEigenvector(value: unknown): { value: unknown; vector: unknown } {
  const refuse = () => {
    throw new FractionResultError('fraction_unsupported', 'An eigenvector is not proved exact.');
  };
  return Object.defineProperties({ value } as { value: unknown; vector: unknown }, {
    vector: { get: refuse },
    format: { value: refuse },
    clone: { value: () => unprovedEigenvector(value) },
  });
}
