/**
 * @fileoverview Exact results for numericType "Fraction" where math.js has no
 * Fraction implementation but the answer is rational: integer combinatorics
 * (`factorial` / `!`, `gamma` at positive integers, `permutations`,
 * `combinations`, `catalan`, `composition`, `multinomial`) and rational roots
 * (`sqrt`, `cbrt`, `nthRoot`, `^` with a non-integer exponent, and `sqrtm`).
 * `^` with an integer exponent replaces math.js's own so that its result is
 * size-checked like the rest.
 *
 * Combinatorics run in BigInt over a balanced product tree. Before computing, a
 * call estimates its result's decimal digits and checks them against
 * `MAX_STRING_LENGTH`, charged to the evaluation budget (see `assertDigits` in
 * size-guard.ts) — except an integer power, which is checked only (see `pow`).
 * Roots take an integer root of numerator and denominator with an exact check,
 * and powers raise each separately. A call with no Fraction result throws
 * {@link FractionResultError} — never a 64-bit float stand-in, which can round to
 * a value that reads as exact; invalid arguments throw the errors number mode
 * throws for them.
 *
 * Fraction mode holds a Complex as two 64-bit floats, so complex values are kept
 * exact here too: arithmetic, magnitudes, and norms check each result by cross
 * multiplication (`installComplexArithmetic`); `inv`, `pinv`, `det`, `lup`, and
 * `lusolve` of a matrix up to 32×32, and `expm` of one whose cube is zero,
 * eliminate over exact complex rationals and check only their results
 * (`installExactElimination`);
 * complex powers and roots are verified against Gaussian integers
 * (`installExactComplex`).
 * @module services/math/fraction-exact
 */

import {
  all,
  type Complex,
  type FactoryFunctionMap,
  type Fraction,
  isBigNumber,
  isComplex,
  isDenseMatrix,
  isFraction,
  isMatrix,
  isSparseMatrix,
  type MathArray,
  type MathJsInstance,
  type Matrix,
  factory as mathFactory,
} from 'mathjs';
import { assertDigits, guardBroadcasting, MAX_STRING_LENGTH } from './size-guard.js';

/** The declared failure reason for a Fraction-mode call that has no Fraction result. */
export type FractionFailure = 'fraction_unsupported' | 'undefined_result';

/** Message prefixes that identify each failure, also inside a math.js error that re-wraps the message. */
const FAILURE_PREFIX: Record<FractionFailure, string> = {
  fraction_unsupported: 'No exact Fraction result: ',
  undefined_result: 'Undefined Fraction result: ',
};

/**
 * Thrown when an exact Fraction function's result is not a Fraction: irrational
 * or complex (`fraction_unsupported`), or not defined at all, at a pole of
 * `gamma` or a zero root with a negative degree (`undefined_result`).
 */
export class FractionResultError extends Error {
  constructor(
    readonly reason: FractionFailure,
    detail: string,
  ) {
    super(`${FAILURE_PREFIX[reason]}${detail}`);
    this.name = 'FractionResultError';
  }
}

/**
 * The reason behind a failure raised by an exact Fraction function: from the
 * error itself, or from the message of a math.js error that re-wrapped it —
 * `map`, `forEach`, and `filter` rethrow a callback's error as a new error whose
 * message embeds the original.
 */
export function fractionFailureIn(err: unknown): FractionFailure | undefined {
  if (err instanceof FractionResultError) return err.reason;
  const message = err instanceof Error ? err.message : String(err);
  for (const [reason, prefix] of Object.entries(FAILURE_PREFIX)) {
    if (message.includes(prefix)) return reason as FractionFailure;
  }
  return undefined;
}

// --- BigInt arithmetic ---

/** Product of the integers `lo`..`hi` (1 when `lo > hi`), split in halves so the multiplications stay balanced. */
function productRange(lo: bigint, hi: bigint): bigint {
  if (hi - lo < 32n) {
    let product = 1n;
    for (let i = lo; i <= hi; i++) product *= i;
    return product;
  }
  const mid = (lo + hi) >> 1n;
  return productRange(lo, mid) * productRange(mid + 1n, hi);
}

/** Bits in a positive bigint. */
function bitLength(n: bigint): number {
  const hex = n.toString(16);
  return (hex.length - 1) * 4 + (32 - Math.clz32(Number.parseInt(hex[0] as string, 16)));
}

/** Base-2 logarithm of a positive bigint, as a float. */
function log2(n: bigint, bits: number): number {
  if (bits <= 1000) return Math.log2(Number(n));
  const shift = bits - 64;
  return shift + Math.log2(Number(n >> BigInt(shift)));
}

/**
 * Relative margin added to the float estimate of a root so it starts above the
 * true root. It exceeds the estimate's error for every bigint size: the error of
 * `log2` grows with the bit count, which BigInt caps near 2^30.
 */
const ROOT_ESTIMATE_MARGIN = 2 ** -20;

/** An integer at or above the `degree`-th root of `n`, from a float estimate. */
function rootUpperBound(n: bigint, degree: number, bits: number): bigint {
  const exponent = log2(n, bits) / degree;
  if (exponent < 50) return BigInt(Math.ceil(2 ** exponent * (1 + ROOT_ESTIMATE_MARGIN))) + 1n;
  const shift = Math.floor(exponent) - 50;
  const top = Math.ceil(2 ** (exponent - shift) * (1 + ROOT_ESTIMATE_MARGIN)) + 1;
  return BigInt(top) << BigInt(shift);
}

/**
 * The floor of the `degree`-th root of an `n` with `bits` bits, for `degree < bits`.
 * Integer Newton iteration descends from an upper bound to it.
 */
function integerRootFloor(n: bigint, degree: bigint, bits: number): bigint {
  const k = Number(degree);
  const lower = degree - 1n;
  let x = rootUpperBound(n, k, bits);
  for (;;) {
    const next = (lower * x + n / x ** lower) / degree;
    if (next >= x) break;
    x = next;
  }
  return x;
}

/** The `degree`-th root of `n ≥ 0` when it is an integer, else `undefined`. */
function exactIntegerRoot(n: bigint, degree: bigint): bigint | undefined {
  if (n < 2n || degree === 1n) return n;
  const bits = bitLength(n);
  // 2^bits > n ≥ 2, so a degree of at least `bits` puts the root strictly between 1 and 2.
  if (degree >= BigInt(bits)) return undefined;
  const x = integerRootFloor(n, degree, bits);
  return x ** degree === n ? x : undefined;
}

// --- Gaussian integers ---

/** A complex number with integer parts, as `[re, im]`. */
type Gaussian = readonly [re: bigint, im: bigint];

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Largest exponent at which a power of a Gaussian integer other than 0 and the
 * units ±1, ±i can keep safe-integer parts: its modulus is at least √2, so its
 * k-th power has a part of at least 2^((k − 1)/2), past 2^53 from k = 108.
 */
const MAX_GAUSSIAN_EXPONENT = 107n;

/** A Complex's parts when both are safe integers, the only Complex values a 64-bit float pair holds exactly as integers. */
function gaussianOf(z: Complex): Gaussian | undefined {
  if (!Number.isSafeInteger(z.re) || !Number.isSafeInteger(z.im)) return undefined;
  return [BigInt(z.re), BigInt(z.im)];
}

/**
 * `z ^ k` for an integer `k` when it is a Gaussian integer with safe-integer parts,
 * else `undefined`. A unit's powers cycle with period 4; any other non-zero base
 * has no Gaussian-integer inverse and passes the safe range after
 * {@link MAX_GAUSSIAN_EXPONENT}; a zero base takes only positive exponents.
 */
function gaussianPower(z: Gaussian, k: bigint): Gaussian | undefined {
  const [a, b] = z;
  if (a === 0n && b === 0n) return k > 0n ? z : undefined;
  let exponent = k;
  if (a * a + b * b === 1n) exponent = ((k % 4n) + 4n) % 4n;
  else if (k < 0n || k > MAX_GAUSSIAN_EXPONENT) return undefined;
  let re = 1n;
  let im = 0n;
  for (let i = 0n; i < exponent; i++) [re, im] = [re * a - im * b, re * b + im * a];
  const safe = (part: bigint) => part <= MAX_SAFE && part >= -MAX_SAFE;
  return safe(re) && safe(im) ? [re, im] : undefined;
}

/**
 * The `degree`-th root of the Gaussian integer `exact` that a float `approximation`
 * stands for, when that root is a Gaussian integer, else `undefined`: the nearest
 * Gaussian integer, kept only when its power is `exact` again. A Gaussian root lies
 * well within rounding distance of its float approximation, and any other lattice
 * point fails the check, so the root kept is the one math.js approximated.
 */
function rootNear(approximation: Complex, exact: Gaussian, degree: bigint): Gaussian | undefined {
  const candidate: Gaussian = [
    BigInt(Math.round(approximation.re)),
    BigInt(Math.round(approximation.im)),
  ];
  const power = gaussianPower(candidate, degree);
  return power && power[0] === exact[0] && power[1] === exact[1] ? candidate : undefined;
}

// --- Digit estimates ---

/** Below this, `log10Factorial` sums logarithms term by term; above, the Stirling series is exact to well under 1e-6 digits. */
const STIRLING_FROM = 20;

/**
 * Largest `n` whose binomial digit count is taken as a difference of Stirling
 * values: below it the difference stays accurate to a hundredth of a digit.
 */
const STIRLING_DIFFERENCE_LIMIT = 2n ** 40n;

/**
 * Most terms a binomial digit count sums one by one. A binomial C(n, k) with
 * n ≥ {@link STIRLING_DIFFERENCE_LIMIT} and min(k, n − k) past this is at least
 * (n/k)^k, more than `MAX_STRING_LENGTH` digits, so that lower bound stands in.
 */
const BINOMIAL_SUM_TERMS = 200_000n;

/** log10 of a positive bigint. */
function log10Big(n: bigint): number {
  return log2(n, bitLength(n)) * Math.LN2 * Math.LOG10E;
}

/** log10(n!) for `n ≥ 0`; Infinity once `n` passes the float range. */
function log10Factorial(n: number): number {
  if (n < STIRLING_FROM) {
    let sum = 0;
    for (let i = 2; i <= n; i++) sum += Math.log10(i);
    return sum;
  }
  return (n * (Math.log(n) - 1) + 0.5 * Math.log(2 * Math.PI * n) + 1 / (12 * n)) / Math.LN10;
}

/** log10 of C(n, k) for `0 ≤ k ≤ n − k`. */
function log10Binomial(n: bigint, k: bigint): number {
  if (n < STIRLING_DIFFERENCE_LIMIT) {
    const [nf, kf] = [Number(n), Number(k)];
    return log10Factorial(nf) - log10Factorial(kf) - log10Factorial(nf - kf);
  }
  if (k > BINOMIAL_SUM_TERMS) return Number(k) * (log10Big(n) - log10Big(k));
  const [nf, terms] = [Number(n), Number(k)];
  // Past the float range every term n − k + i reads as n.
  if (!Number.isFinite(nf)) return terms * log10Big(n) - log10Factorial(terms);
  let sum = 0;
  for (let i = 1; i <= terms; i++) sum += Math.log10((nf - terms + i) / i);
  return sum;
}

/** Fail `fn` before computing when its result of 10^`log10` would pass the digit limit; charge its digits otherwise. */
function assertResultSize(fn: string, log10: number): void {
  assertDigits(fn, Math.floor(log10) + 1);
}

/** Decimal digits of `n ^ exponent` for positive bigints; Infinity once `exponent` passes the float range. */
function powerDigits(n: bigint, exponent: bigint): number {
  if (n === 1n) return 1;
  return Math.floor(Number(exponent) * log10Big(n)) + 1;
}

// --- Combinatorics ---

/** A whole, non-negative Fraction's numerator; `undefined` for anything else. */
function naturalOf(value: Fraction): bigint | undefined {
  return value.d === 1n && value.s > 0n ? value.n : undefined;
}

/** `n!`, checked against the digit limit as a call to `fn`. */
function factorialBig(fn: string, n: bigint): bigint {
  assertResultSize(fn, log10Factorial(Number(n)));
  return productRange(2n, n);
}

/** min(k, n − k) for `k ≤ n`: the side of C(n, k) its products run over. */
function smallerSide(n: bigint, k: bigint): bigint {
  const rest = n - k;
  if (rest < k) return rest;
  return k;
}

/** C(n, k) for `k ≤ n`, checked against the digit limit as a call to `fn`. */
function binomialBig(fn: string, n: bigint, k: bigint): bigint {
  const small = smallerSide(n, k);
  assertResultSize(fn, log10Binomial(n, small));
  return productRange(n - small + 1n, n) / productRange(2n, small);
}

// --- Installation ---

type Impl = (...args: never[]) => unknown;
interface TypedFunction {
  signatures: Record<string, Impl>;
  (...args: unknown[]): unknown;
}
type Typed = (name: string, signatures: Record<string, Impl>) => TypedFunction;
interface FractionClass {
  readonly prototype: Fraction;
  new (numerator: bigint, denominator?: bigint): Fraction;
}

/**
 * Install the exact Fraction functions on a Fraction instance. Each function
 * keeps every signature it has and gains Fraction ones (`pow` replaces its
 * `Fraction, Fraction` signature), so it must run after the size guards are
 * installed — `nthRoot`, rebuilt instead (see {@link rebuiltNthRoot}), is guarded
 * again — and before `import` is disabled; `mathImport` is the captured original.
 */
export function installFractionExact(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
): void {
  const namespace = math as unknown as Record<string, TypedFunction>;
  const typed = math.typed as unknown as Typed;
  const FractionType = (namespace as unknown as { Fraction: FractionClass }).Fraction;
  const whole = (n: bigint) => new FractionType(n);
  const extend = (name: string, signatures: Record<string, Impl>) =>
    typed(name, { ...(namespace[name] as TypedFunction).signatures, ...signatures });
  const irrational = (call: string) =>
    new FractionResultError('fraction_unsupported', `${call} is irrational.`);
  /**
   * A Fraction from a sign and a numerator and denominator already in lowest terms,
   * built the way fraction.js builds its own results. It skips the reduction the
   * constructor runs — Euclid's algorithm over BigInt, quadratic in the parts' size
   * and the slowest step of a large power by far.
   */
  const reduced = (s: bigint, n: bigint, d: bigint): Fraction =>
    Object.assign(Object.create(FractionType.prototype) as Fraction, { s, n, d });
  /**
   * The real `degree`-th root of a Fraction, with its sign (callers pass a negative
   * `x` only with an odd degree), or `undefined` when it is irrational. Roots of
   * coprime parts are coprime.
   */
  const exactRoot = (x: Fraction, degree: bigint): Fraction | undefined => {
    const n = exactIntegerRoot(x.n, degree);
    const d = n === undefined ? undefined : exactIntegerRoot(x.d, degree);
    return n === undefined || d === undefined ? undefined : reduced(x.s, n, d);
  };
  /**
   * `base ^ exponent` for a non-zero Fraction and an integer exponent, its numerator
   * and denominator digits together checked against the digit limit as a call to
   * `fn` — and, when `charged`, charged to the evaluation budget as the other exact
   * functions' are. Each part is raised on its own; powers of coprime parts are coprime.
   */
  const power = (fn: string, base: Fraction, exponent: bigint, charged: boolean): Fraction => {
    if (exponent === 1n) return base;
    const magnitude = exponent < 0n ? -exponent : exponent;
    const s = base.s < 0n && magnitude % 2n === 1n ? -1n : 1n;
    // A reduced Fraction has n = d only at ±1.
    if (magnitude === 0n || base.n === base.d) return reduced(s, 1n, 1n);
    const denominatorDigits = base.d === 1n ? 0 : powerDigits(base.d, magnitude);
    const digits = powerDigits(base.n, magnitude) + denominatorDigits;
    if (charged || digits > MAX_STRING_LENGTH) assertDigits(fn, digits);
    const n = base.n ** magnitude;
    const d = base.d ** magnitude;
    return exponent < 0n ? reduced(s, d, n) : reduced(s, n, d);
  };

  const factorial = (fn: string) => (x: Fraction) => {
    if (x.s < 0n) throw new Error('Value must be non-negative');
    if (x.d !== 1n) throw irrational(`${fn}(${x.toFraction()})`);
    return whole(factorialBig(fn, x.n));
  };

  const gamma = (x: Fraction) => {
    if (x.d !== 1n) throw irrational(`gamma(${x.toFraction()})`);
    if (x.s < 0n || x.n === 0n) {
      throw new FractionResultError('undefined_result', `gamma has a pole at ${x.toFraction()}.`);
    }
    return whole(factorialBig('gamma', x.n - 1n));
  };

  const permutations = (n: Fraction, k: Fraction) => {
    const total = naturalOf(n);
    const chosen = naturalOf(k);
    if (total === undefined || chosen === undefined) {
      throw new TypeError('Positive integer value expected in function permutations');
    }
    if (chosen > total) {
      throw new TypeError('second argument k must be less than or equal to first argument n');
    }
    // P(n, k) = C(n, k) · k!
    const log10 = log10Binomial(total, smallerSide(total, chosen)) + log10Factorial(Number(chosen));
    assertResultSize('permutations', log10);
    return whole(productRange(total - chosen + 1n, total));
  };

  const combinations = (n: Fraction, k: Fraction) => {
    const total = naturalOf(n);
    const chosen = naturalOf(k);
    if (total === undefined || chosen === undefined) {
      throw new TypeError('Positive integer value expected in function combinations');
    }
    if (chosen > total) throw new TypeError('k must be less than or equal to n');
    return whole(binomialBig('combinations', total, chosen));
  };

  const catalan = (n: Fraction) => {
    const index = naturalOf(n);
    if (index === undefined) {
      throw new TypeError('Non-negative integer value expected in function catalan');
    }
    assertResultSize('catalan', log10Binomial(2n * index, index) - log10Big(index + 1n));
    return whole(productRange(index + 1n, 2n * index) / productRange(2n, index + 1n));
  };

  const composition = (n: Fraction, k: Fraction) => {
    const total = naturalOf(n);
    const parts = naturalOf(k);
    if (!total || !parts) {
      throw new TypeError('Positive integer value expected in function composition');
    }
    if (parts > total) {
      throw new TypeError('k must be less than or equal to n in function composition');
    }
    return whole(binomialBig('composition', total - 1n, parts - 1n));
  };

  const multinomialOriginal = namespace.multinomial as TypedFunction;
  const multinomial = (a: MathArray | Matrix) => {
    const values = groupSizes(a);
    // An empty or mixed collection keeps math.js's own result.
    if (values.length === 0 || !values.every(isFraction)) {
      return multinomialOriginal(values);
    }
    const parts = (values as Fraction[]).map((value) => {
      const part = naturalOf(value);
      if (part === undefined)
        throw new TypeError('Nonnegative integer value expected in function multinomial');
      return part;
    });
    // multinomial(a) = ∏ C(a₁ + … + aⱼ, aⱼ) over the parts in descending order, so
    // each binomial picks the smaller side.
    parts.sort((x, y) => Number(y - x));
    let log10 = 0;
    let sum = parts[0] as bigint;
    for (const part of parts.slice(1)) {
      sum += part;
      log10 += log10Binomial(sum, part);
    }
    assertResultSize('multinomial', log10);
    let result = 1n;
    sum = parts[0] as bigint;
    for (const part of parts.slice(1)) {
      sum += part;
      result *= productRange(sum - part + 1n, sum) / productRange(2n, part);
    }
    return whole(result);
  };

  const sqrt = (x: Fraction) => {
    if (x.s < 0n) {
      throw new FractionResultError('fraction_unsupported', `sqrt(${x.toFraction()}) is complex.`);
    }
    const root = exactRoot(x, 2n);
    if (!root) throw irrational(`sqrt(${x.toFraction()})`);
    return root;
  };

  const cbrt = (x: Fraction) => {
    const root = exactRoot(x, 3n);
    if (!root) throw irrational(`cbrt(${x.toFraction()})`);
    return root;
  };

  // Validation and the zero cases follow number mode's nthRoot; the root of degree
  // ±p/q is the p-th root raised to ±q.
  const nthRoot = (a: Fraction, root: Fraction) => {
    if (root.n === 0n) throw new Error('Root must be non-zero');
    if (a.s < 0n && !(root.d === 1n && root.n % 2n === 1n)) {
      throw new Error('Root must be odd when a is negative.');
    }
    if (a.n === 0n) {
      if (root.s < 0n) {
        throw new FractionResultError('undefined_result', 'nthRoot(0, r < 0) divides by zero.');
      }
      return a;
    }
    const base = exactRoot(a, root.n);
    if (!base) throw irrational(`nthRoot(${a.toFraction()}, ${root.toFraction()})`);
    return power('nthRoot', base, root.s * root.d, true);
  };
  // math.js's conversion, as dispatch applies it to a number beside a Fraction.
  const { convert } = math.typed as unknown as { convert(value: unknown, type: string): unknown };
  const nthRootOfNumber = (a: Fraction, root: number) =>
    nthRoot(a, convert(root, 'Fraction') as Fraction);

  // An integer exponent raises the base directly; a non-integer one p/q takes the
  // exact q-th root, then raises it to p. With no exact root the power fails like
  // sqrt(2): its value is irrational, or complex for a negative base. math.js would
  // return a 64-bit float of it instead, which can round to a value that reads as
  // exact — 2^(1/10^30) is exactly 1. A zero base keeps math.js's own results: 0^0
  // is 1, a positive power 0, and a negative power divides by zero.
  //
  // An integer power, math.js's own before this override, is checked against the
  // per-call limit but not charged to the evaluation budget, which it never was:
  // charged, an element-wise power over a large matrix that fit the budget before
  // would pass it (the cubes in sum(range(1, 10^6) .^ 3) hold 17,133,789 digits).
  const fractionPow = (namespace.pow as TypedFunction).signatures['Fraction,Fraction'] as (
    x: Fraction,
    y: Fraction,
  ) => unknown;
  const pow = (x: Fraction, y: Fraction) => {
    if (x.n === 0n) return fractionPow(x, y);
    const exponent = y.s * y.n;
    if (y.d === 1n) return power('pow', x, exponent, false);
    if (x.s < 0n) {
      throw new FractionResultError(
        'fraction_unsupported',
        `(${x.toFraction()})^(${y.toFraction()}) is complex.`,
      );
    }
    const root = exactRoot(x, y.d);
    if (!root) throw irrational(`(${x.toFraction()})^(${y.toFraction()})`);
    return power('pow', root, exponent, true);
  };

  mathImport(
    {
      factorial: extend('factorial', { Fraction: factorial('factorial') }),
      gamma: extend('gamma', { Fraction: gamma }),
      permutations: extend('permutations', {
        Fraction: factorial('permutations'),
        'Fraction,Fraction': permutations,
      }),
      combinations: extend('combinations', { 'Fraction,Fraction': combinations }),
      catalan: extend('catalan', { Fraction: catalan }),
      composition: extend('composition', { 'Fraction,Fraction': composition }),
      multinomial: extend('multinomial', {
        Array: multinomial,
        Matrix: multinomial,
        '...number|BigNumber|bigint|Fraction': multinomial,
      }),
      sqrt: extend('sqrt', { Fraction: sqrt }),
      cbrt: extend('cbrt', { Fraction: cbrt }),
      nthRoot: rebuiltNthRoot(math, {
        Fraction: (a: Fraction) => nthRoot(a, new FractionType(2n)),
        // math.js's one-argument collection forms pass the default degree 2 as a number.
        'Fraction,number': nthRootOfNumber,
        'Fraction,Fraction': nthRoot,
      }),
      // Replaces math.js's own `Fraction,Fraction` signature (the key must match its spelling).
      pow: extend('pow', { 'Fraction,Fraction': pow }),
    },
    { override: true },
  );

  installExactSqrtm(math, mathImport, extend);
  installExactComplex(math, mathImport, extend);
}

/** Preserve multidimensional group lists from math.js 15.2. Sparse zero groups contribute no factors. */
function groupSizes(a: MathArray | Matrix): unknown[] {
  if (!isMatrix(a)) return (a as unknown[]).flat(Infinity);
  const values: unknown[] = [];
  a.forEach((value) => {
    values.push(value);
  }, true);
  return values;
}

/** Keep matrix arguments working in non-Fraction modes after math.js 15.3 restricted multinomial to vectors. */
export function installMatrixMultinomial(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
): void {
  const original = (math as unknown as Record<string, TypedFunction>).multinomial as TypedFunction;
  const fromGroups = (a: MathArray | Matrix) => original(groupSizes(a));
  mathImport(
    {
      multinomial: (math.typed as unknown as Typed)('multinomial', {
        ...original.signatures,
        Array: fromGroups,
        Matrix: fromGroups,
      }),
    },
    { override: true },
  );
}

function inexactComplex(): never {
  throw new FractionResultError(
    'fraction_unsupported',
    'A complex component or magnitude lost precision.',
  );
}

/** Complex intermediates proved exact by cross multiplication, e.g. i / 2. */
const verifiedParts = new WeakSet<Complex>();

/** Non-integer parts are only allowed between operations that verified them. */
export function isVerifiedComplex(z: Complex): boolean {
  return (Number.isSafeInteger(z.re) && Number.isSafeInteger(z.im)) || verifiedParts.has(z);
}

/** Smallest binary scale that makes each component integral, including subnormals. */
function binaryScale(...parts: number[]): bigint {
  let scale = 1n;
  for (let value of parts) {
    if (!(Math.abs(value) <= Number.MAX_SAFE_INTEGER)) inexactComplex();
    let denominator = 1n;
    while (!Number.isInteger(value)) {
      value *= 2;
      denominator *= 2n;
    }
    if (denominator > scale) scale = denominator;
  }
  return scale;
}

/** Exact numerator of a binary float whose denominator divides scale. */
function scaled(value: number, scale: bigint): bigint {
  if (Number.isInteger(value)) return BigInt(value) * scale;
  while (!Number.isInteger(value)) {
    value *= 2;
    scale /= 2n;
  }
  return BigInt(value) * scale;
}

/**
 * `n / d` for `d > 0` as the 64-bit float equal to it, when one is: checked by
 * cross multiplication, including when the nearest float looks integral.
 */
function exactFloat(n: bigint, d: bigint): number | undefined {
  const value = Number(n) / Number(d);
  if (!(Math.abs(value) <= Number.MAX_SAFE_INTEGER)) return undefined;
  const scale = binaryScale(value);
  return scaled(value, scale) * d === n * scale ? value : undefined;
}

/** `n / d` as an exact float, or a failure: division by zero or a value no float holds. */
function checkedPart(n: bigint, d: bigint): number {
  if (!d) throw new FractionResultError('undefined_result', 'Complex division by zero.');
  return exactFloat(n, d) ?? inexactComplex();
}

/** A nearby perfect square can fool even a correctly rounded hypot. */
export function complexMagnitude(z: Complex): number {
  const scale = binaryScale(z.re, z.im);
  const root = exactIntegerRoot(scaled(z.re, scale) ** 2n + scaled(z.im, scale) ** 2n, 2n);
  if (root === undefined) inexactComplex();
  return checkedPart(root, scale);
}

// --- Complex rationals held exactly ---

/** A complex number with exact rational parts. */
interface ComplexRational {
  readonly im: Fraction;
  readonly re: Fraction;
}

/**
 * The exact value of each held Complex, whose float parts only approximate it and
 * are never read. Only the linear-algebra functions that eliminate over complex
 * rationals create held values (see {@link installExactElimination}), and each
 * settles its result to plain float parts before returning, so none outlives the
 * call. Inside one, arithmetic with a held operand reads its parts here and holds
 * its own result.
 */
const heldParts = new WeakMap<Complex, ComplexRational>();

/** Relative precision, in bits, of a magnitude the ranking `abs` rounds (see `rank`). */
const RANKING_BITS = 64n;

/** Exact complex-rational arithmetic over one Fraction instance's number types. */
function complexRationals(math: MathJsInstance) {
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const ComplexType = (math as unknown as { Complex: ComplexClass }).Complex;
  const zero = new FractionType(0n);
  const fromFloat = (value: number): Fraction => {
    const scale = binaryScale(value);
    return new FractionType(scaled(value, scale), scale);
  };
  const toFloat = (x: Fraction): number => exactFloat(x.s * x.n, x.d) ?? inexactComplex();
  /** A Complex with exact float parts; non-integer parts are recorded as verified. */
  const verified = (re: number, im: number): Complex => {
    const z = new ComplexType(re, im);
    if (!Number.isInteger(re) || !Number.isInteger(im)) verifiedParts.add(z);
    return z;
  };
  /** A Complex's exact value: its held parts, or its float parts read exactly. */
  const rational = (z: Complex): ComplexRational =>
    heldParts.get(z) ?? { re: fromFloat(z.re), im: fromFloat(z.im) };
  const hold = (value: ComplexRational): Complex => {
    const z = new ComplexType(value.re.valueOf(), value.im.valueOf());
    heldParts.set(z, value);
    return z;
  };
  type Operation = (x: ComplexRational, y: ComplexRational) => ComplexRational;
  const operations: Record<'add' | 'subtract' | 'multiply' | 'divide', Operation> = {
    add: (x, y) => ({ re: x.re.add(y.re), im: x.im.add(y.im) }),
    subtract: (x, y) => ({ re: x.re.sub(y.re), im: x.im.sub(y.im) }),
    multiply: (x, y) => ({
      re: x.re.mul(y.re).sub(x.im.mul(y.im)),
      im: x.re.mul(y.im).add(x.im.mul(y.re)),
    }),
    divide: (x, y) => {
      const norm = y.re.mul(y.re).add(y.im.mul(y.im));
      if (norm.n === 0n) {
        throw new FractionResultError('undefined_result', 'Complex division by zero.');
      }
      return {
        re: x.re.mul(y.re).add(x.im.mul(y.im)).div(norm),
        im: x.im.mul(y.re).sub(x.re.mul(y.im)).div(norm),
      };
    },
  };
  return {
    verified,
    rational,
    hold,
    operations,
    real: (x: Fraction): ComplexRational => ({ re: x, im: zero }),
    /** A float read exactly, as the complex arithmetic reads a Complex part. */
    float: (x: number): ComplexRational => ({ re: fromFloat(x), im: zero }),
    negate: (x: ComplexRational): ComplexRational => ({ re: x.re.neg(), im: x.im.neg() }),
    isZero: (x: ComplexRational) => x.re.n === 0n && x.im.n === 0n,
    equals: (x: ComplexRational, y: ComplexRational) => x.re.equals(y.re) && x.im.equals(y.im),
    /** A held value as a Complex with exact float parts; fails when no float pair holds it. */
    settle: (z: Complex): Complex => {
      const value = heldParts.get(z);
      return value ? verified(toFloat(value.re), toFloat(value.im)) : z;
    },
    /**
     * A stand-in for `|z|` that orders magnitudes, for math.js code that compares
     * them (see {@link installExactElimination}): the exact magnitude when it is
     * rational — a number when a float holds it, so a zero is the number 0 — and
     * otherwise the magnitude rounded down, by less than 2^-64 of its value, to a
     * Fraction, so magnitudes more than a factor 1 + 2^-63 apart compare as they
     * would exactly.
     */
    rank: (z: Complex): number | Fraction => {
      const { re, im } = rational(z);
      const square = re.mul(re).add(im.mul(im));
      // |z| = √(n·d) / d for |z|² = n/d.
      const product = square.n * square.d;
      const root = exactIntegerRoot(product, 2n);
      if (root !== undefined) return exactFloat(root, square.d) ?? new FractionType(root, square.d);
      // √(product · 4^k) ≥ 2^k, so its floor is less than 2^-k of its value below it.
      const shifted = product << (2n * RANKING_BITS);
      const floor = integerRootFloor(shifted, 2n, bitLength(shifted));
      return new FractionType(floor, square.d << RANKING_BITS);
    },
  };
}

type ComplexRationals = ReturnType<typeof complexRationals>;

/** Install before math.js builds matrix arithmetic around its scalar functions. */
export function installComplexArithmetic(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
): void {
  const namespace = math as unknown as Record<string, TypedFunction>;
  const exact = complexRationals(math);
  const { verified } = exact;
  const typed = math.typed as unknown as Typed & {
    addConversion(
      conversion: { from: string; to: string; convert: Impl },
      options: { override: true },
    ): void;
  };
  const extend = (name: string, signatures: Record<string, Impl>) =>
    typed(name, { ...(namespace[name] as TypedFunction).signatures, ...signatures });
  const part = (x: unknown): number => {
    if (isFraction(x)) return checkedPart(x.s * x.n, x.d);
    if (isBigNumber(x)) {
      const value = x.toNumber();
      const scale = binaryScale(value);
      // Decimal's comparison accepts a string without rounding to configured precision.
      const places = BigInt(bitLength(scale) - 1);
      if (!x.eq(`${scaled(value, scale) * 5n ** places}e-${places}`)) inexactComplex();
      return value;
    }
    if (typeof x !== 'number' || !Number.isSafeInteger(x)) inexactComplex();
    return x;
  };
  const cartesian = (re: unknown, im: unknown = 0) => verified(part(re), part(im));
  for (const from of ['Fraction', 'BigNumber']) {
    typed.addConversion(
      { from, to: 'Complex', convert: (x: unknown) => cartesian(x) },
      { override: true },
    );
  }
  const complex = namespace.complex as TypedFunction;
  const parse = (s: string) => {
    /**
     * Let complex.js validate its own syntax (including i3, 3i and repeated
     * signs) with one digit per run. Only the exact pass needs the magnitudes.
     */
    const input = s.replaceAll('_', '');
    complex(input.replace(/\d+/g, '1'));
    let re = 0;
    let im = 0;
    let sign = 1;
    for (const [token] of input.matchAll(/[+-]|i?(?:\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+)i?|i/gi)) {
      if (token === '-') {
        sign = -sign;
        continue;
      }
      if (token === '+') continue;
      const digits = token.replace(/i/i, '');
      const value = sign * (digits ? part(math.bignumber(digits)) : 1);
      const imaginary = digits !== token;
      const previous = imaginary ? im : re;
      const scale = binaryScale(previous, value);
      const sum = checkedPart(scaled(previous, scale) + scaled(value, scale), scale);
      if (imaginary) im = sum;
      else re = sum;
      sign = 1;
    }
    return verified(re, im);
  };
  typed.addConversion(
    {
      from: 'string',
      to: 'Complex',
      convert: (input: string) => {
        try {
          return parse(input);
        } catch (cause) {
          if (!(cause instanceof SyntaxError)) throw cause;
          throw new TypeError(`Cannot convert "${input}" to Complex`, { cause });
        }
      },
    },
    { override: true },
  );
  const arithmetic =
    (op: 'add' | 'subtract' | 'multiply' | 'divide') => (x: Complex, y: Complex) => {
      // Inside an exact elimination, a held operand keeps the result exact and held.
      if (heldParts.has(x) || heldParts.has(y)) {
        return exact.hold(exact.operations[op](exact.rational(x), exact.rational(y)));
      }
      const scale = binaryScale(x.re, x.im, y.re, y.im);
      const a = scaled(x.re, scale);
      const b = scaled(x.im, scale);
      const c = scaled(y.re, scale);
      const d = scaled(y.im, scale);
      const pair = (re: bigint, im: bigint, den: bigint) =>
        verified(checkedPart(re, den), checkedPart(im, den));
      switch (op) {
        case 'add':
          return pair(a + c, b + d, scale);
        case 'subtract':
          return pair(a - c, b - d, scale);
        case 'multiply':
          return pair(a * c - b * d, a * d + b * c, scale * scale);
        case 'divide':
          return pair(a * c + b * d, b * c - a * d, c * c + d * d);
      }
    };
  const multiply = arithmetic('multiply');
  const complexEquals = (namespace.equalScalar as TypedFunction).signatures['Complex,Complex'] as (
    x: Complex,
    y: Complex,
  ) => boolean;
  const norm = namespace.norm as TypedFunction;
  let realNorm: TypedFunction | undefined;
  const collectionNorm = (input: MathArray | Matrix, order?: unknown) => {
    const matrix = isMatrix(input) ? input : math.matrix(input);
    let complexEntry = false;
    matrix.forEach((entry) => {
      if (isComplex(entry)) complexEntry = true;
    }, true);
    if (!complexEntry) {
      // Bind the real norm after the exact Fraction pow and sqrt signatures are installed.
      const createNorm = (all as FactoryFunctionMap).createNorm as unknown as MathFactory;
      realNorm ??= createNorm(
        Object.fromEntries(createNorm.dependencies.map((name) => [name, namespace[name]])),
      );
      return order === undefined ? realNorm(input) : realNorm(input, order);
    }
    const result = order === undefined ? norm(input) : norm(input, order);

    /**
     * math.js captures its own abs and pow inside norm. Verify the combined
     * sum of squares for Euclidean and Frobenius norms: [1+i,1+i] has
     * length 2 even though neither entry has a rational magnitude.
     */
    const euclidean = matrix.size().length === 1 && (order === undefined || order === 2);
    if (euclidean || order === 'fro') {
      const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
      let sum = new FractionType(0n);
      matrix.forEach((entry) => {
        if (isFraction(entry)) {
          sum = sum.add(entry.mul(entry));
          return;
        }
        const [re, im] = isComplex(entry) ? [entry.re, entry.im] : [part(entry), 0];
        const scale = binaryScale(re, im);
        sum = sum.add(
          new FractionType(scaled(re, scale) ** 2n + scaled(im, scale) ** 2n, scale ** 2n),
        );
      }, true);
      const n = exactIntegerRoot(sum.n, 2n);
      const d = exactIntegerRoot(sum.d, 2n);
      if (n === undefined || d === undefined) inexactComplex();
      return isFraction(result) ? new FractionType(n, d) : checkedPart(n, d);
    }
    if (order === undefined || order === 2) {
      verifySpectralNorm(matrix, typeof result === 'number' ? result : part(result), part);
    } else {
      matrix.forEach((entry) => {
        if (isComplex(entry)) complexMagnitude(entry);
      }, true);
    }
    return result;
  };
  const normSignatures: Record<string, Impl> = { Complex: complexMagnitude };
  for (const signature of Object.keys(norm.signatures)) {
    if (COLLECTION_PARAM.test(signature)) normSignatures[signature] = collectionNorm;
  }
  /** The cubic formula uses irrational complex intermediates even for integer roots.
   * Keep its internal arithmetic private and inspect the roots it exposes. */
  const polynomialRoot = math.polynomialRoot;
  mathImport(
    {
      addScalar: extend('addScalar', { 'Complex,Complex': arithmetic('add') }),
      subtractScalar: extend('subtractScalar', { 'Complex,Complex': arithmetic('subtract') }),
      multiplyScalar: extend('multiplyScalar', { 'Complex,Complex': multiply }),
      divideScalar: extend('divideScalar', { 'Complex,Complex': arithmetic('divide') }),
      square: extend('square', { Complex: (z: Complex) => multiply(z, z) }),
      cube: extend('cube', { Complex: (z: Complex) => multiply(multiply(z, z), z) }),
      abs: extend('abs', { Complex: complexMagnitude }),
      // Exact for a held operand: matrix multiply and construction skip entries equal to zero.
      equalScalar: extend('equalScalar', {
        'Complex,Complex': (x: Complex, y: Complex) =>
          heldParts.has(x) || heldParts.has(y)
            ? exact.equals(exact.rational(x), exact.rational(y))
            : complexEquals(x, y),
      }),
      norm: extend('norm', normSignatures),
      arg: extend('arg', {
        Complex: (z: Complex) => (z.im === 0 && z.re >= 0 ? 0 : inexactComplex()),
      }),
      complex: extend('complex', {
        number: cartesian,
        Fraction: cartesian,
        'number,number': cartesian,
        'BigNumber,BigNumber': cartesian,
        'Fraction,Fraction': cartesian,
        string: parse,
        Object: (x: Record<string, unknown>) => {
          if ('re' in x && 'im' in x) return cartesian(x.re, x.im);
          const z = complex(x) as Complex;
          if (z.im !== 0 || part(x.phi ?? x.arg) !== 0) inexactComplex();
          return cartesian(x.r ?? x.abs);
        },
      }),
    },
    { override: true },
  );
  mathImport({ polynomialRoot }, { override: true });
  /**
   * Capturing norm and polynomialRoot resolved their dependencies against
   * math.js's float scalars and its sqrt, which has no Fraction signature.
   * Size guards rebuild add, subtract and multiply. Re-import the rest of the
   * arithmetic so each resolves on first use against the final functions.
   */
  const factories = all as FactoryFunctionMap;
  mathImport(
    [
      factories.createDivide,
      factories.createDot,
      factories.createQr,
      factories.createUsolve,
      factories.createUsolveAll,
    ] as never,
    { override: true },
  );
  installExactElimination(math, mathImport, exact);
}

/** A math.js factory with its function name, as `all` lists it. */
type NamedFactory = MathFactory & { fn: string; meta?: unknown };

/** math.js's `factory`: a lazy factory that resolves `dependencies` on first use. */
const lazyFactory = mathFactory as unknown as (
  name: string,
  dependencies: string[],
  build: (dependencies: Record<string, unknown>) => unknown,
  meta?: unknown,
) => unknown;

/**
 * Most rows or columns of a matrix whose elimination holds exact values. Exact
 * complex rationals cost an order of magnitude more time and memory than a float
 * pair, so past this a call keeps the float-pair check on each step (a 1000×1000
 * inverse held exactly passes 4 GB within a 30-second timeout), and a complex
 * `expm` argument fails before any exact work.
 */
const EXACT_COMPLEX_MAX_SIZE = 32;

/**
 * The linear-algebra functions that eliminate over complex rationals, each with
 * the math.js factories it is built from, in order: the last builds the function,
 * the others the functions it calls, built alongside it so that their results stay
 * held for it rather than settled.
 */
const EXACT_ELIMINATION: Record<string, readonly string[]> = {
  det: ['createDet'],
  lup: ['createLup'],
  inv: ['createDet', 'createInv'],
  lusolve: ['createLup', 'createLsolve', 'createUsolve', 'createLusolve'],
  expm: ['createDet', 'createInv', 'createExpm'],
};

/** The scalar functions an exact elimination runs on held versions of. */
const HELD_SCALARS = [
  'abs',
  'addScalar',
  'divideScalar',
  'isZero',
  'multiply',
  'multiplyScalar',
  'subtractScalar',
  'unaryMinus',
];

/**
 * Rebuild `det`, `lup`, `inv` (and `pinv`, which calls it), `lusolve`, and `expm`
 * from math.js's own factories to eliminate over complex rationals. Fraction mode
 * holds a Complex as two 64-bit floats, so an intermediate such as the pivot
 * reciprocal 1/(3 − i) = (3 + i)/10, or a product past 2^53, has no exact value
 * there even when every entry of the result has one. These functions run on
 * scalar functions that compute a complex result exactly and hold it (see
 * {@link heldParts}), and settle each entry of their result on return: a float
 * pair holds it, or the call fails with `fraction_unsupported`. A matrix past
 * {@link EXACT_COMPLEX_MAX_SIZE} on a side holds nothing: each step needs a float
 * pair, as in the instance's own arithmetic. Real Fraction arguments reach
 * math.js's own signatures, as before.
 *
 * Running math.js's own algorithms keeps their pivot choices, so a result's row
 * order and entry types do not depend on whether an intermediate needed holding.
 * `inv` and `lup` pick the candidate with the largest `abs`, and `expm` sizes its
 * Padé approximant from a row sum of `abs`; their `abs` ranks complex magnitudes
 * (`rank`) instead of refusing an irrational one such as |1+i| = √2. `expm` takes a
 * complex argument only when its cube is zero, and holds it (see `expmArgument`).
 *
 * `eigs` gets only the ranking `abs`: it sorts, balances, and deflates by
 * comparing magnitudes with a tolerance, and computes eigenvectors by inverse
 * iteration from `Math.random()` vectors normalized by a square root, values no
 * exact arithmetic keeps rational.
 */
function installExactElimination(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
  exact: ComplexRationals,
): void {
  const typed = math.typed as unknown as Typed;
  const factories = all as unknown as Record<string, NamedFactory>;
  type Unary = (x: unknown) => unknown;
  type Binary = (x: unknown, y: unknown) => unknown;
  /**
   * The value of a scalar operand when it meets a Complex: a number or Fraction
   * as a real one. A typed signature for each pair would also catch a number beside
   * a Fraction, through math.js's number-to-Complex conversion, which typed-function
   * prefers to the number-to-Fraction one; plain wrappers leave every other pair to
   * the instance's own function.
   */
  const operand = (x: unknown): ComplexRational | undefined => {
    if (isComplex(x)) return exact.rational(x);
    if (isFraction(x)) return exact.real(x);
    if (typeof x === 'number') return exact.float(x);
    return undefined;
  };
  const held =
    (op: (x: ComplexRational, y: ComplexRational) => ComplexRational) =>
    (base: unknown): Binary =>
    (x, y) => {
      const [a, b] = isComplex(x) || isComplex(y) ? [operand(x), operand(y)] : [];
      return a && b ? exact.hold(op(a, b)) : (base as Binary)(x, y);
    };
  const ofComplex =
    (complex: (z: Complex) => unknown) =>
    (base: unknown): Unary =>
    (x) =>
      isComplex(x) ? complex(x) : (base as Unary)(x);
  const ranking = ofComplex(exact.rank);
  const { add, subtract, multiply, divide } = exact.operations;
  /** The scalar functions an elimination calls, computing each complex result exactly and holding it. */
  const heldScalars = (deps: Record<string, unknown>) => ({
    abs: ranking(deps.abs),
    addScalar: held(add)(deps.addScalar),
    divideScalar: held(divide)(deps.divideScalar),
    isZero: ofComplex((z) => exact.isZero(exact.rational(z)))(deps.isZero),
    multiply: held(multiply)(deps.multiply),
    multiplyScalar: held(multiply)(deps.multiplyScalar),
    subtractScalar: held(subtract)(deps.subtractScalar),
    unaryMinus: ofComplex((z) => exact.hold(exact.negate(exact.rational(z))))(deps.unaryMinus),
  });
  /** Whether a call's first argument is within {@link EXACT_COMPLEX_MAX_SIZE} on a side; a scalar or lusolve's `{ L, U, p }` holds at most a vector. */
  const withinExactSize = (x: unknown): boolean => {
    if (isMatrix(x)) return x.size().every((side) => side <= EXACT_COMPLEX_MAX_SIZE);
    if (!Array.isArray(x)) return true;
    return (
      x.length <= EXACT_COMPLEX_MAX_SIZE &&
      x.every((row) => !Array.isArray(row) || row.length <= EXACT_COMPLEX_MAX_SIZE)
    );
  };

  /** Settle every held entry of a result in place: a Complex, a collection, or lup's `{ L, U, p }`. */
  const settle = (value: unknown): unknown => {
    if (isComplex(value)) return exact.settle(value);
    if (Array.isArray(value)) {
      for (const [i, entry] of value.entries()) value[i] = settle(entry);
    } else if (isDenseMatrix(value)) {
      settle(value.valueOf());
    } else if (isSparseMatrix(value)) {
      settle((value as unknown as { _values?: unknown[] })._values ?? []);
    } else if (
      typeof value === 'object' &&
      value !== null &&
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) record[key] = settle(record[key]);
    }
    return value;
  };
  const zero = exact.float(0);
  const product = (x: ComplexRational[][], y: ComplexRational[][]) =>
    x.map((row) =>
      (y[0] ?? []).map((_, j) =>
        row.reduce((sum, a, k) => add(sum, multiply(a, y[k]?.[j] ?? zero)), zero),
      ),
    );
  /**
   * `expm`'s argument when it has a complex entry: every entry held, so that the
   * steps math.js runs through the instance's own matrix `multiply` and `add` stay
   * exact, and real entries never meet math.js's Padé coefficients, which it
   * computes as 64-bit floats. exp(A) is rational only for a nilpotent A, and from
   * those coefficients the result comes out exact only when A³ = 0, where their
   * rounding cancels; any other complex argument fails here, before exact
   * squarings whose entries double in size each time.
   */
  const expmArgument = (A: Matrix): Matrix => {
    const [rows, columns] = A.size();
    const entries = A.toArray() as unknown[][];
    if (rows !== columns || !entries.some((row) => row.some(isComplex))) return A;
    if ((rows ?? 0) > EXACT_COMPLEX_MAX_SIZE) {
      throw new FractionResultError(
        'fraction_unsupported',
        `expm of a complex matrix is exact only up to ${EXACT_COMPLEX_MAX_SIZE}×${EXACT_COMPLEX_MAX_SIZE}.`,
      );
    }
    const exactEntries = entries.map((row) => row.map(operand));
    if (exactEntries.some((row) => row.some((entry) => entry === undefined))) return A;
    const matrix = exactEntries as ComplexRational[][];
    if (product(product(matrix, matrix), matrix).some((row) => row.some((x) => !exact.isZero(x)))) {
      throw new FractionResultError(
        'fraction_unsupported',
        'expm of a complex matrix is exact only when its cube is zero.',
      );
    }
    return A.map((entry: unknown) => exact.hold(operand(entry) as ComplexRational));
  };
  /**
   * `holding`, its result settled, for an argument within the size limit, and
   * `plain` past it; for `expm`, its argument prepared first. Both are built from
   * the same factories, so they share their signatures.
   */
  const settled = (name: string, holding: TypedFunction, plain: TypedFunction) => {
    const signatures: Record<string, Impl> = {};
    for (const [signature, impl] of Object.entries(holding.signatures)) {
      const holdingCall = impl as (...args: unknown[]) => unknown;
      const plainCall = plain.signatures[signature] as (...args: unknown[]) => unknown;
      signatures[signature] = (...args: unknown[]) => {
        const input = name === 'expm' ? (args as Matrix[]).map(expmArgument) : args;
        return withinExactSize(args[0]) ? settle(holdingCall(...input)) : plainCall(...input);
      };
    }
    return typed(name, signatures);
  };

  const pick = (from: Record<string, unknown>, names: string[]) =>
    Object.fromEntries(names.map((name) => [name, from[name]]));
  const eliminations = Object.entries(EXACT_ELIMINATION).map(([name, parts]) => {
    const chain = parts.map((part) => factories[part] as NamedFactory);
    const built = new Set(chain.map((factory) => factory.fn));
    const dependencies = [
      ...new Set([...HELD_SCALARS, ...chain.flatMap((factory) => factory.dependencies)]),
    ].filter((dependency) => !built.has(dependency));
    return lazyFactory(
      name,
      dependencies,
      (deps) => {
        const build = (scalars: Record<string, unknown>) => {
          const scope: Record<string, unknown> = { ...deps, ...scalars };
          for (const factory of chain)
            scope[factory.fn] = factory(pick(scope, factory.dependencies));
          return scope[name] as TypedFunction;
        };
        return settled(name, build(heldScalars(deps)), build({ abs: ranking(deps.abs) }));
      },
      chain.at(-1)?.meta,
    );
  });
  const eigs = factories.createEigs as NamedFactory;
  const rankedEigs = lazyFactory(
    eigs.fn,
    eigs.dependencies,
    (deps) => eigs({ ...deps, abs: ranking(deps.abs) }),
    eigs.meta,
  );
  mathImport([...eliminations, rankedEigs] as never, { override: true });
}

/**
 * Verify a candidate largest singular value without accepting a rounded
 * eigenvalue. Scale the entries and candidate into Gaussian integers.
 * For a 2×2 matrix, A* A has trace Σ|aᵢⱼ|² and determinant |det A|².
 */
function verifySpectralNorm(matrix: Matrix, value: number, part: (x: unknown) => number): void {
  let scale = binaryScale(value);
  const pair = (entry: unknown): [number, number] =>
    isComplex(entry) ? [entry.re, entry.im] : [part(entry), 0];
  matrix.forEach((entry) => {
    const denominator = binaryScale(...pair(entry));
    if (denominator > scale) scale = denominator;
  }, true);
  const lambda = scaled(value, scale) ** 2n;
  let trace = 0n;
  let maximum = 0n;
  const rows = new Set<number>();
  const columns = new Set<number>();
  let permutedDiagonal = true;
  matrix.forEach((entry, index) => {
    const [row, col] = index as [number, number];
    const [re, im] = pair(entry);
    const square = scaled(re, scale) ** 2n + scaled(im, scale) ** 2n;
    if (square === 0n) return;
    if (rows.has(row) || columns.has(col)) permutedDiagonal = false;
    rows.add(row);
    columns.add(col);
    if (square > maximum) maximum = square;
    trace += square;
  }, true);
  if (permutedDiagonal) {
    if (lambda !== maximum) inexactComplex();
    return;
  }
  if (matrix.size()[0] !== 2) inexactComplex();
  const at = (row: number, col: number): Gaussian => {
    const [re, im] = pair(matrix.get([row, col]));
    return [scaled(re, scale), scaled(im, scale)];
  };
  const [a, b] = at(0, 0);
  const [c, d] = at(0, 1);
  const [e, f] = at(1, 0);
  const [g, h] = at(1, 1);
  const re = a * g - b * h - c * e + d * f;
  const im = a * h + b * g - c * f - d * e;
  if (2n * lambda < trace || lambda * (trace - lambda) !== re ** 2n + im ** 2n) inexactComplex();
}

/** A math.js factory, with the dependency names it is called with. */
type MathFactory = ((dependencies: Record<string, unknown>) => TypedFunction) & {
  dependencies: string[];
};

/** A collection parameter of a typed-function signature. */
const COLLECTION_PARAM = /Array|Matrix/;

/**
 * `nthRoot` with the exact Fraction `scalars`, rebuilt from math.js's own factory.
 * math.js builds the collection forms to take each element's root with the
 * function they belong to (`typed.referToSelf`), and a typed function built from
 * them binds that reference to itself, so a collection of Fractions reaches the
 * Fraction signatures. Extending the installed `nthRoot` would not: its broadcast
 * guard (size-guard.ts) rebuilt the collection forms around math.js's original,
 * which takes each root with itself and has no Fraction signature. Each form that
 * pairs a collection with a `number` gains a `Fraction` counterpart, and the
 * rebuilt function is guarded again.
 */
function rebuiltNthRoot(math: MathJsInstance, scalars: Record<string, Impl>): unknown {
  const namespace = math as unknown as Record<string, unknown>;
  const createNthRoot = (all as FactoryFunctionMap).createNthRoot as unknown as MathFactory;
  const original = createNthRoot(
    Object.fromEntries(createNthRoot.dependencies.map((name) => [name, namespace[name]])),
  );
  const signatures: Record<string, Impl> = { ...original.signatures, ...scalars };
  for (const [signature, impl] of Object.entries(original.signatures)) {
    const params = signature.split(',');
    if (params.length !== 2 || !params.includes('number')) continue;
    if (!params.some((param) => COLLECTION_PARAM.test(param))) continue;
    signatures[params.map((param) => (param === 'number' ? 'Fraction' : param)).join(',')] = impl;
  }
  const typed = math.typed as unknown as Typed;
  return guardBroadcasting(math, 'nthRoot', typed('nthRoot', signatures));
}

/**
 * Tolerance for reading an exact root off math.js's `sqrtm` result: the simplest
 * rational within it is the candidate checked.
 */
const SQRTM_RECOVERY_TOLERANCE = 1e-9;

/**
 * math.js computes `sqrtm` of a matrix by Denman–Beavers iteration, stopping once
 * successive iterates differ by at most 1e-6, so under numericType "Fraction" it
 * returns a rational close to the root rather than the root. The exact version
 * replaces each entry with the simplest rational within
 * {@link SQRTM_RECOVERY_TOLERANCE} and returns that matrix only when it squares
 * back to the argument exactly; otherwise the root is not one it can find exactly.
 * A one-element argument goes through the exact `sqrt`, installed first.
 */
function installExactSqrtm(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
  extend: (name: string, signatures: Record<string, Impl>) => TypedFunction,
): void {
  const namespace = math as unknown as Record<string, TypedFunction>;
  const approximate = namespace.sqrtm as TypedFunction;
  const { deepEqual, map, multiply } = math as unknown as Record<
    'deepEqual' | 'map' | 'multiply',
    (...args: unknown[]) => unknown
  >;
  const sqrtm = (A: MathArray | Matrix) => {
    const approximation = approximate(A);
    if ((math.size(A) as unknown as { valueOf(): number[] }).valueOf().length !== 2) {
      return approximation;
    }
    const candidate = map(approximation, (entry: unknown) =>
      isFraction(entry) ? entry.simplify(SQRTM_RECOVERY_TOLERANCE) : entry,
    );
    if (deepEqual(multiply(candidate, candidate), A) === true) return candidate;
    throw new FractionResultError(
      'fraction_unsupported',
      'sqrtm found no exact rational square root of the matrix.',
    );
  };
  mathImport({ sqrtm: extend('sqrtm', { Array: sqrtm, Matrix: sqrtm }) }, { override: true });
}

/** A math.js Complex, with the complex.js power its type declarations leave out. */
type ComplexValue = Complex & { pow(re: number, im: number): Complex };
type ComplexClass = new (re: number, im: number) => ComplexValue;

/**
 * Fraction mode holds a Complex as two 64-bit floats, and math.js takes its powers
 * and roots in floating point, whose parts can land on integers that read as exact:
 * `(2+0i)^(1/10^30)` comes out as exactly 1, `sqrt(9007199136250226 + 0i)` as
 * 94906265, and `(-60-6i)^9` as -6575858790128649 - 8236061563332085i, wrong in its
 * last digits. Reject unverifiable roots and powers here, before a subsequent
 * operation can turn them into plausible integers. Zero keeps math.js's result.
 */
function installExactComplex(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
  extend: (name: string, signatures: Record<string, Impl>) => TypedFunction,
): void {
  const namespace = math as unknown as Record<string, TypedFunction>;
  const ComplexType = (namespace as unknown as { Complex: ComplexClass }).Complex;
  const isZero = (z: Complex) => z.re === 0 && z.im === 0;
  /** Keep nonfinite failures distinct from unsupported finite approximations. */
  const settle = (call: () => string, approximation: Complex, exact: Gaussian | undefined) => {
    if (exact) return new ComplexType(Number(exact[0]), Number(exact[1]));
    if (gaussianOf(approximation)) {
      throw new FractionResultError(
        'fraction_unsupported',
        `${call()} has no exact value its 64-bit float result can stand for.`,
      );
    }
    if (!Number.isFinite(approximation.re) || !Number.isFinite(approximation.im)) {
      throw new FractionResultError('undefined_result', 'Complex power or root overflow.');
    }
    return inexactComplex();
  };
  /** Every root math.js found, each settled against `z`. */
  const settleRoots = (call: () => string, z: Complex, roots: MathArray | Matrix) => {
    const list = (isMatrix(roots) ? roots.valueOf() : roots) as Complex[];
    const exact = gaussianOf(z);
    const degree = BigInt(list.length);
    const settled = list.map((root) => settle(call, root, exact && rootNear(root, exact, degree)));
    return isMatrix(roots) ? math.matrix(settled) : settled;
  };

  const powSignatures = (namespace.pow as TypedFunction).signatures;
  const complexPow = powSignatures['Complex,Complex'] as (x: Complex, y: Complex) => Complex;
  const fractionPow = powSignatures['Fraction,Fraction'] as (x: Fraction, y: Fraction) => unknown;
  const bigNumberPow = powSignatures['BigNumber,BigNumber'] as (x: unknown, y: unknown) => unknown;
  const typed = math.typed as unknown as { convert(value: unknown, type: string): unknown };
  const convert = typed.convert.bind(typed);
  // `z ^ (p/q)` for a Fraction exponent: the exact q-th root that complex.js's
  // principal root stands for, raised to p.
  const powComplexFraction = (x: ComplexValue, y: Fraction) => {
    const approximation = complexPow(x, new ComplexType(y.valueOf(), 0));
    if (isZero(x)) return approximation;
    const exact = gaussianOf(x);
    const root = exact && (y.d === 1n ? exact : rootNear(x.pow(1 / Number(y.d), 0), exact, y.d));
    const call = () => `(${x.toString()})^(${y.toFraction()})`;
    return settle(call, approximation, root && gaussianPower(root, y.s * y.n));
  };
  // A Complex exponent arrives as floats: only a real integer one can be checked.
  const powComplexComplex = (x: Complex, y: Complex) => {
    const approximation = complexPow(x, y);
    if (isZero(x)) return approximation;
    if (y.im !== 0) {
      if (x.re === 1 && x.im === 0) return new ComplexType(1, 0);
      return inexactComplex();
    }
    const exact = Number.isInteger(y.re) ? gaussianOf(x) : undefined;
    const call = () => `(${x.toString()})^(${y.toString()})`;
    return settle(call, approximation, exact && gaussianPower(exact, BigInt(y.re)));
  };

  const complexRoot = (fn: 'sqrt' | 'cbrt', degree: bigint) => {
    const original = (namespace[fn] as TypedFunction).signatures.Complex as (z: Complex) => Complex;
    return (z: Complex) => {
      const approximation = original(z);
      const exact = gaussianOf(z);
      const call = () => `${fn}(${z.toString()})`;
      return settle(call, approximation, exact && rootNear(approximation, exact, degree));
    };
  };
  const cbrt = complexRoot('cbrt', 3n);
  const allCubeRoots = (namespace.cbrt as TypedFunction).signatures['Complex,boolean'] as (
    z: Complex,
    all: boolean,
  ) => MathArray | Matrix;

  const nthRoots: Record<string, Impl> = {};
  for (const [signature, impl] of Object.entries(
    (namespace.nthRoots as TypedFunction).signatures,
  )) {
    if (!signature.startsWith('Complex')) continue;
    const original = impl as (z: Complex, ...rest: unknown[]) => MathArray | Matrix;
    nthRoots[signature] = (z: Complex, ...rest: unknown[]) =>
      settleRoots(() => `nthRoots(${z.toString()})`, z, original(z, ...rest));
  }

  mathImport(
    {
      // Each replaces math.js's own Complex signature or adds one for a Fraction
      // exponent. A number or BigNumber base converts to Complex, so the new
      // `Complex,Fraction` would take it over: its two signatures keep the conversion
      // math.js chose before (`number(4)^2` is 16/1, `pi^2` a float precision error).
      pow: extend('pow', {
        'Complex,Fraction': powComplexFraction,
        'Complex,Complex': powComplexComplex,
        'number,Fraction': (x: number, y: Fraction) =>
          fractionPow(convert(x, 'Fraction') as Fraction, y),
        'BigNumber,Fraction': (x: unknown, y: Fraction) => bigNumberPow(x, convert(y, 'BigNumber')),
      }),
      sqrt: extend('sqrt', { Complex: complexRoot('sqrt', 2n) }),
      cbrt: extend('cbrt', {
        Complex: cbrt,
        'Complex,boolean': (z: Complex, all: boolean) =>
          all
            ? settleRoots(() => `cbrt(${z.toString()}, true)`, z, allCubeRoots(z, true))
            : cbrt(z),
      }),
      nthRoots: extend('nthRoots', nthRoots),
    },
    { override: true },
  );
}
