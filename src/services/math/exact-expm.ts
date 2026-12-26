/**
 * @fileoverview `expm` under numericType "Fraction": the finite sum Σ A^k/k! of a
 * nilpotent matrix, in exact arithmetic.
 * @module services/math/exact-expm
 */

import { all, isSparseMatrix, type MathJsInstance, type Matrix } from 'mathjs';
import type { ComplexRationals } from './complex-rational.js';
import { checkEvaluationDeadline } from './evaluation-deadline.js';
import {
  diagonalBlocks,
  type ExactRow,
  entryWriter,
  readMatrix,
  resultKinds,
  rowsDenominator,
  submatrix,
} from './exact-matrix.js';
import { FractionResultError } from './fraction-failure.js';
import { lazyFactory } from './lazy-factory.js';
import type { NamedFactory, Typed } from './mathjs-internals.js';
import { characteristicPolynomial, largePrimes, primeField, residues } from './modular-matrix.js';

/**
 * A factory for an `expm` that sums the exponential series exactly.
 *
 * exp(A) is a matrix of complex rationals only for a nilpotent A, whose series ends
 * before A^n: a nonzero algebraic number, such as a nonzero eigenvalue of A, has a
 * transcendental exponential. Any other matrix fails with `fraction_unsupported`.
 * math.js's own `expm`, a Padé approximant with 64-bit float coefficients, is only
 * called to fail as it does on a matrix that is not square or not numeric.
 */
export function exactExpm(math: MathJsInstance, exact: ComplexRationals): unknown {
  const factory = (all as unknown as Record<string, NamedFactory>).createExpm as NamedFactory;
  return lazyFactory(
    'expm',
    ['typed', 'matrix', ...factory.dependencies],
    (dependencies) => {
      const { matrix, typed } = dependencies as { matrix(rows: unknown[][]): Matrix; typed: Typed };
      const approximate = factory(dependencies);
      return typed('expm', {
        Matrix: (A: Matrix) => {
          const [n, columns, ...rest] = A.size() as [number, number, ...number[]];
          const read =
            n === columns && rest.length === 0
              ? readMatrix(A.toArray() as unknown[][], exact)
              : undefined;
          if (!read) return approximate(A);
          const { kinds } = read;
          const sum = exponentialSum(read.rows);
          // A Fraction entry makes a real result Fractions; plain numbers alone stay numbers.
          const integers = kinds.complex ? 'Complex' : kinds.fraction ? 'Fraction' : 'number';
          const values = sum.re.map((row, i) =>
            row.map((re, j) => ({
              re,
              im: sum.im?.[i]?.[j] ?? 0n,
              denominator: sum.denominator,
            })),
          );
          const write = entryWriter(math, exact, resultKinds(kinds, values.flat()), integers);
          const rows = values.map((row) => row.map(write));
          return isSparseMatrix(A)
            ? (
                A as unknown as { createSparseMatrix(rows: unknown[][]): Matrix }
              ).createSparseMatrix(rows)
            : matrix(rows);
        },
      });
    },
    factory.meta,
  );
}

function notNilpotent(): FractionResultError {
  return new FractionResultError(
    'fraction_unsupported',
    'The matrix is not nilpotent, so its exponential is irrational.',
  );
}

/**
 * Whether A is nilpotent modulo a prime, which every nilpotent A is: whether each
 * irreducible diagonal block has the characteristic polynomial x^m. It tells almost
 * every other matrix apart before any exact product.
 */
function nilpotentModuloPrime(rows: readonly ExactRow[]): boolean {
  for (const block of diagonalBlocks(rows)) {
    const inside = submatrix(rows, block);
    if (inside.length === 1) {
      if (inside[0]?.entries.length) return false;
      continue;
    }
    for (const p of largePrimes()) {
      const field = primeField(p);
      const matrix = residues(inside, field);
      if (!matrix) continue;
      // Monic, so only the lower coefficients can differ from x^m's.
      if (characteristicPolynomial(matrix, field).some((c, k) => c !== 0 && k < inside.length)) {
        return false;
      }
      break;
    }
  }
  return true;
}

/** Σ A^k/k! over one denominator, or a failure when A is not nilpotent. */
function exponentialSum(rows: readonly ExactRow[]): {
  denominator: bigint;
  im: bigint[][] | undefined;
  re: bigint[][];
} {
  if (!nilpotentModuloPrime(rows)) throw notNilpotent();
  const n = rows.length;
  const common = rowsDenominator(rows);
  // D·A in Gaussian integers, so that A^k/k! is (D·A)^k over D^k·k!.
  const part = (which: 're' | 'im'): IntegerRows =>
    rows.map(({ denominator, entries }) =>
      entries.flatMap((entry) =>
        entry[which] === 0n ? [] : [[entry.column, entry[which] * (common / denominator)]],
      ),
    );
  const re = part('re');
  const im = part('im');
  const real = im.every((row) => row.length === 0);
  const zero = () => rows.map(() => new Array<bigint>(n).fill(0n));
  const identity = zero().map((row, i) => row.with(i, 1n));
  // Each step's term (D·A)^k, and the sum so far over `denominator`: [re, im], or [re] when real.
  let power = real ? [identity] : [identity, zero()];
  let sum = power;
  let denominator = 1n;
  for (let k = 1; ; k++) {
    checkEvaluationDeadline();
    const [x, y] = power as [bigint[][], bigint[][] | undefined];
    const step = [zero()];
    addProduct(step[0] as bigint[][], x, re, 1n);
    if (y) {
      step.push(zero());
      addProduct(step[0] as bigint[][], y, im, -1n);
      addProduct(step[1] as bigint[][], x, im, 1n);
      addProduct(step[1] as bigint[][], y, re, 1n);
    }
    power = step;
    if (power.every((m) => m.every((row) => row.every((value) => value === 0n)))) {
      return { denominator, re: sum[0] as bigint[][], im: sum[1] };
    }
    // A nilpotent n×n matrix has A^n = 0.
    if (k === n) throw notNilpotent();
    const scale = common * BigInt(k);
    denominator *= scale;
    sum = sum.map((m, which) =>
      m.map((row, i) => {
        checkEvaluationDeadline();
        const term = power[which]?.[i] as bigint[];
        return row.map((value, j) => (value === 0n ? 0n : value * scale) + (term[j] as bigint));
      }),
    );
  }
}

/** The nonzero entries of each row of an integer matrix, as [column, value]. */
type IntegerRows = readonly (readonly (readonly [column: number, value: bigint])[])[];

/** Add `sign`·x·m to `target`, skipping zeros. */
function addProduct(target: bigint[][], x: bigint[][], m: IntegerRows, sign: bigint): void {
  for (const [i, row] of x.entries()) {
    checkEvaluationDeadline();
    const into = target[i] as bigint[];
    for (let j = 0; j < row.length; j++) {
      if (row[j] === 0n) continue;
      const factor = sign * (row[j] as bigint);
      for (const [column, value] of m[j] as IntegerRows[number]) {
        into[column] = (into[column] as bigint) + factor * value;
      }
    }
  }
}
