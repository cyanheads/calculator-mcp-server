/**
 * @fileoverview The largest singular value of a square integer matrix M, when it is an
 * integer, for the spectral norm under numericType "Fraction".
 *
 * σ is the largest singular value exactly when σ²·I − MᵀM is positive semidefinite and
 * singular. Floats only pick the integer to test first; the test itself is an elimination
 * over integers, on each connected block of MᵀM by itself.
 * @module services/math/exact-singular-value
 */

import { checkEvaluationDeadline } from './evaluation-deadline.js';
import { absolute, bitLength, dot, integerRootFloor } from './exact-integers.js';

/** A nonzero entry of an integer matrix. */
export type IntegerEntry = readonly [row: number, column: number, value: bigint];

/** A connected block of MᵀM by rows: a symmetric positive semidefinite integer matrix. */
type Block = readonly (readonly bigint[])[];

/** Most exact multiplications that sharpen the estimate of a value longer than a float. */
const MAX_SHARPENING_ROUNDS = 64;

/**
 * The largest singular value of the `size`×`size` matrix with the nonzero `entries`
 * when it is an integer, else `undefined`. For an integer matrix that is every
 * rational case: the value's square is an eigenvalue of MᵀM, an algebraic integer.
 */
export function integerSpectralNorm(
  size: number,
  entries: readonly IntegerEntry[],
): bigint | undefined {
  const blocks = connectedBlocks(gramMatrix(size, entries));
  let candidate = maximum(blocks.map(rootOfLargestEigenvalue));
  let singular = blocks.length === 0;
  for (const block of blocks) {
    if (hasRowSum(block, candidate * candidate)) {
      singular = true;
      continue;
    }
    let rank = semidefiniteRank(block, candidate * candidate);
    if (rank === undefined) {
      // The blocks before this one were bounded by the smaller candidate, so none reaches the new one.
      [candidate, rank] = leastUpperBound(block, candidate);
      singular = false;
    }
    if (rank < block.length) singular = true;
  }
  return singular ? candidate : undefined;
}

/**
 * The least integer c for which c²·I − B is positive semidefinite, with that matrix's
 * rank, given a `below` for which it is not. The estimate falls short when the two
 * largest eigenvalues nearly agree, since it mixes their eigenvectors; the bound holds
 * for every larger integer, so doubling steps and halving the last one find the least.
 */
function leastUpperBound(block: Block, below: bigint): [bound: bigint, rank: number] {
  const rankAt = (c: bigint) => semidefiniteRank(block, c * c);
  let step = 1n;
  let low = below;
  let rank = rankAt(low + step);
  while (rank === undefined) {
    low += step;
    step *= 2n;
    rank = rankAt(low + step);
  }
  while (step > 1n) {
    step /= 2n;
    const lower = rankAt(low + step);
    if (lower === undefined) low += step;
    else rank = lower;
  }
  return [low + step, rank];
}

/**
 * Whether no entry is negative and every row sums to `λ`. Then the all-ones vector has
 * eigenvalue `λ`, and no eigenvalue exceeds the largest row sum. An elimination of a
 * matrix such as `ones(304, 304)` would pass the evaluation timeout.
 */
function hasRowSum(block: Block, lambda: bigint): boolean {
  return block.every(
    (row) => row.every((x) => x >= 0n) && row.reduce((sum, x) => sum + x, 0n) === lambda,
  );
}

function gramMatrix(size: number, entries: readonly IntegerEntry[]): bigint[][] {
  const rows = new Map<number, IntegerEntry[]>();
  for (const entry of entries) {
    const row = rows.get(entry[0]);
    if (row) row.push(entry);
    else rows.set(entry[0], [entry]);
  }
  const gram = Array.from({ length: size }, () => new Array<bigint>(size).fill(0n));
  for (const row of rows.values()) {
    checkEvaluationDeadline();
    for (const [, i, x] of row) {
      const sums = gram[i] as bigint[];
      for (const [, j, y] of row) if (j >= i) sums[j] = (sums[j] as bigint) + x * y;
    }
  }
  return gram.map((row, i) => row.map((x, j) => (j < i ? (gram[j]?.[i] as bigint) : x)));
}

/**
 * The connected blocks of MᵀM, zero rows left out. A diagonal or permuted matrix comes
 * apart into single entries, which an elimination of the whole would multiply together.
 */
function connectedBlocks(gram: Block): Block[] {
  const seen = new Set<number>();
  const blocks: Block[] = [];
  for (const [start, row] of gram.entries()) {
    // A zero on the diagonal of MᵀM is a zero column of M.
    if (seen.has(start) || row[start] === 0n) continue;
    seen.add(start);
    const members = [start];
    for (const i of members) {
      for (const [j, x] of (gram[i] as readonly bigint[]).entries()) {
        if (x === 0n || seen.has(j)) continue;
        seen.add(j);
        members.push(j);
      }
    }
    blocks.push(members.map((i) => members.map((j) => gram[i]?.[j] as bigint)));
  }
  return blocks;
}

/** The largest of the values, or 0 for none. */
function maximum(values: readonly bigint[]): bigint {
  let largest = values[0] ?? 0n;
  for (const value of values) if (value > largest) largest = value;
  return largest;
}

/** The smallest integer whose square is at least `n / d`. */
function rootCeiling(n: bigint, d: bigint): bigint {
  const quotient = n / d;
  let root = quotient < 4n ? 0n : integerRootFloor(quotient, 2n, bitLength(quotient));
  while (root * root * d < n) root++;
  return root;
}

/**
 * An estimate of the square root of the block's largest eigenvalue, rounded up. It is
 * read off a Rayleigh quotient vᵀBv / vᵀv, which never exceeds the eigenvalue, taken
 * exactly at a float eigenvector v, so that its error is the square of the error in v.
 */
function rootOfLargestEigenvalue(block: Block): bigint {
  let vector = floatEigenvector(block);
  let previous = -1n;
  for (let round = 0; ; round++) {
    checkEvaluationDeadline();
    const image = block.map((row) => dot(row, vector));
    const root = rootCeiling(dot(vector, image), dot(vector, vector));
    if (Number.isSafeInteger(Number(root)) || root === previous || round === MAX_SHARPENING_ROUNDS)
      return root;
    // Multiplying by the block turns v further toward the eigenvector.
    previous = root;
    const excess = bitLength(maximum(image.map(absolute))) - 2 * bitLength(root) - 64;
    vector = excess > 0 ? image.map((x) => x >> BigInt(excess)) : image;
  }
}

/**
 * An eigenvector of the block's largest eigenvalue, in floats scaled to integers. The
 * block is shifted by a lower bound on its eigenvalues, so that values close together
 * for their size keep apart, then squared until only the largest one is left: a column
 * of the result is the eigenvector.
 */
function floatEigenvector(block: Block): bigint[] {
  const n = block.length;
  // Each disc of Gershgorin's theorem reaches this far down.
  const shift = -maximum(
    block.map((row, i) => row.reduce((sum, x, j) => (i === j ? sum - x : sum + absolute(x)), 0n)),
  );
  const shifted = block.map((row, i) => row.map((x, j) => (i === j ? x - shift : x)));
  // No entry of a positive semidefinite matrix exceeds its largest diagonal entry.
  const largest = maximum(shifted.map((row, i) => row[i] as bigint));
  const excess = BigInt(Math.max(0, bitLength(largest) - 60));
  const scale = Number(largest >> excess) || 1;
  let power = shifted.map((row) => Float64Array.from(row, (x) => Number(x >> excess) / scale));
  // Each squaring doubles the exponent: 64 separate any two values a float tells apart.
  for (let round = 0, change = 1; round < 64 && change > 1e-15; round++) {
    checkEvaluationDeadline();
    const square = power.map(() => new Float64Array(n));
    let trace = 0;
    for (let i = 0; i < n; i++) {
      const x = power[i] as Float64Array;
      for (let j = i; j < n; j++) {
        const y = power[j] as Float64Array;
        let sum = 0;
        for (let k = 0; k < n; k++) sum += (x[k] as number) * (y[k] as number);
        (square[i] as Float64Array)[j] = sum;
        (square[j] as Float64Array)[i] = sum;
        if (i === j) trace += sum;
      }
    }
    if (trace === 0) break;
    change = 0;
    for (const [i, row] of square.entries()) {
      for (let j = 0; j < n; j++) {
        row[j] = (row[j] as number) / trace;
        change = Math.max(change, Math.abs((row[j] as number) - (power[i]?.[j] as number)));
      }
    }
    power = square;
  }
  const diagonal = power.map((row, i) => row[i] as number);
  const top = Math.max(...diagonal);
  const column = power[diagonal.indexOf(top)] as Float64Array;
  return top === 0 ? block.map(() => 1n) : Array.from(column, (x) => toInteger(x / top));
}

/** A float of magnitude 1 or less as an integer over 2^52. */
const toInteger = (x: number): bigint => BigInt(Math.round(x * 2 ** 52));

/**
 * The rank of `λI − B` when it is positive semidefinite, else `undefined`: a symmetric
 * fraction-free elimination, whose pivots are leading minors, up to the first negative
 * one. A zero pivot is allowed only in a row that is zero from there on, which leaves
 * the other minors as they are.
 */
function semidefiniteRank(block: Block, lambda: bigint): number | undefined {
  const rows = block.map((row, i) => row.map((x, j) => (i === j ? lambda - x : -x)));
  let rank = 0;
  let previous = 1n;
  for (const [k, source] of rows.entries()) {
    checkEvaluationDeadline();
    const pivot = source[k] as bigint;
    if (pivot < 0n) return undefined;
    if (pivot === 0n) {
      for (let j = k + 1; j < source.length; j++) if (source[j] !== 0n) return undefined;
      continue;
    }
    rank++;
    for (let i = k + 1; i < rows.length; i++) {
      checkEvaluationDeadline();
      const target = rows[i] as bigint[];
      const factor = source[i] as bigint;
      // Only the upper triangle is kept up.
      for (let j = i; j < target.length; j++) {
        target[j] = ((target[j] as bigint) * pivot - factor * (source[j] as bigint)) / previous;
      }
    }
    previous = pivot;
  }
  return rank;
}
