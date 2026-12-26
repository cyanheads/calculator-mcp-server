/**
 * @fileoverview Exact results for numericType "Fraction" where math.js has no
 * Fraction implementation but the answer is rational: integer combinatorics
 * (`factorial` / `!`, `gamma` at positive integers, `permutations`,
 * `combinations`, `catalan`, `composition`, `multinomial`) and rational roots
 * (`sqrt`, `cbrt`, `nthRoot`, `^` with a non-integer exponent, and `sqrtm`).
 * `^` with an integer exponent replaces math.js's own so that its result is
 * size-checked like the rest. Complex values are kept exact in complex-exact.ts.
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
 * @module services/math/fraction-exact
 */

import {
  all,
  type Complex,
  type FactoryFunctionMap,
  type Fraction,
  isComplex,
  isFraction,
  isMatrix,
  type MathArray,
  type MathJsInstance,
  type Matrix,
} from 'mathjs';
import { installExactComplex } from './complex-exact.js';
import { binaryScale, scaled } from './complex-rational.js';
import { bitLength, exactIntegerRoot, log2, productRange } from './exact-integers.js';
import { lcm } from './exact-matrix.js';
import { exactScalars } from './exact-scalar.js';
import { FractionResultError } from './fraction-failure.js';
import {
  COLLECTION_PARAM,
  type FractionClass,
  type Impl,
  type MathFactory,
  type Typed,
  type TypedFunction,
} from './mathjs-internals.js';
import {
  assertDigits,
  guardBroadcasting,
  MAX_STRING_LENGTH,
  matrixDispatch,
} from './size-guard.js';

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

/**
 * math.js scales by the largest argument before taking the square root, so even
 * an exact inner root cannot certify the result. Sum the original squares over
 * one denominator, using the same simple fractions as norm when all entries qualify.
 */
function checkedHypot(math: MathJsInstance): Record<string, Impl> {
  const { ofReal } = exactScalars(math);
  const { signatures } = (math as unknown as Record<string, TypedFunction>).hypot as TypedFunction;
  const checked: Record<string, Impl> = {};
  for (const [signature, original] of Object.entries(signatures)) {
    const compute = original as (input: MathArray | Matrix) => unknown;
    checked[signature] = (input: MathArray | Matrix) => {
      const result = compute(input);
      if (typeof result !== 'number' || !Number.isSafeInteger(result)) return result;
      const values = flatValues(input);
      const parts = values.map(ofReal);
      const binary = parts.includes(undefined);
      let sum = 0n;
      let scale = 1n;
      for (const [index, value] of values.entries()) {
        let ratio = parts[index];
        if (binary && typeof value === 'number') {
          const d = binaryScale(value);
          ratio = [scaled(value, d), d];
        }
        if (!ratio) throw new FractionResultError('fraction_unsupported', 'Cannot verify hypot.');
        const [n, d] = ratio;
        const common = d === scale ? d : lcm(scale, d);
        sum = sum * (common / scale) ** 2n + (n * (common / d)) ** 2n;
        scale = common;
      }
      if (sum !== (BigInt(result) * scale) ** 2n) {
        throw new FractionResultError('fraction_unsupported', 'hypot rounded to an integer.');
      }
      return result;
    };
  }
  return checked;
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
    const values = flatValues(a);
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
  // An integer power is checked against the per-call limit but not charged to the
  // evaluation budget: charged, an element-wise power over a large matrix would pass
  // it (the cubes in sum(range(1, 10^6) .^ 3) hold 17,133,789 digits).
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

  const { ofFloat } = exactScalars(math);
  /** A whole root must raise back to the input. For negative degrees check the reciprocal. */
  const checkWholeRoot = (input: number, degree: number, result: number) => {
    if (!Number.isSafeInteger(result) || !Number.isInteger(degree) || !Number.isFinite(input))
      return;
    const value = Math.abs(input);
    const candidate = BigInt(Math.abs(result));
    if (degree < 0 && value <= 1) {
      const fraction = ofFloat(value);
      const d = binaryScale(value);
      const reciprocal = fraction?.n === 1n ? fraction.d : scaled(value, d) === 1n ? d : undefined;
      if (reciprocal !== undefined && exactIntegerRoot(reciprocal, BigInt(-degree)) === candidate)
        return;
    } else if (degree > 0 && Number.isInteger(value)) {
      // Raising the candidate directly is cheaper for the fixed, small degrees.
      const n = BigInt(value);
      const k = BigInt(degree);
      if (degree <= 3 ? candidate ** k === n : exactIntegerRoot(n, k) === candidate) return;
    }
    throw new FractionResultError('fraction_unsupported', 'A root rounded to an integer.');
  };
  const floatSqrt = (namespace.sqrt as TypedFunction).signatures.number as (
    x: number,
  ) => number | Complex;
  const floatCbrt = (namespace.cbrt as TypedFunction).signatures.number as (x: number) => number;
  const floatNthRoot = (namespace.nthRoot as TypedFunction).signatures['number,number'] as (
    x: number,
    degree: number,
  ) => number;
  const checkedNthRoot = (x: number, degree = 2) => {
    const result = floatNthRoot(x, degree);
    checkWholeRoot(x, degree, result);
    return result;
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
      cbrt: extend('cbrt', {
        Fraction: cbrt,
        number: (x: number) => {
          const result = floatCbrt(x);
          checkWholeRoot(x, 3, result);
          return result;
        },
      }),
      nthRoot: rebuiltNthRoot(math, {
        number: checkedNthRoot,
        'number,number': checkedNthRoot,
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

  /**
   * Capture hypot after the Fraction sqrt, but before checking plain-number roots.
   * A scaled inner root can round to 1 even when the final hypotenuse is not whole.
   */
  mathImport(
    {
      hypot: extend('hypot', checkedHypot(math)),
      sqrt: extend('sqrt', {
        number: (x: number) => {
          const result = floatSqrt(x);
          checkWholeRoot(x, 2, isComplex(result) ? result.im : result);
          return result;
        },
      }),
    },
    { override: true },
  );
  installExactSqrtm(math, mathImport, extend);
  installExactComplex(math, mathImport, extend);
}

/** Sparse zeros contribute neither a square to hypot nor a factor to multinomial. */
function flatValues(a: MathArray | Matrix): unknown[] {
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
  const fromGroups = (a: MathArray | Matrix) => original(flatValues(a));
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
  const deps = Object.fromEntries(
    createNthRoot.dependencies.map((name) => [name, namespace[name]]),
  );
  const original = createNthRoot(matrixDispatch(deps));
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
