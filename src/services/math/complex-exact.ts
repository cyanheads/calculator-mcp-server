/**
 * @fileoverview Installs exact Complex arithmetic, powers, and roots on a numericType
 * "Fraction" instance: arithmetic, magnitudes, and text conversions that check each
 * result (`installComplexArithmetic`), and powers and roots that return the exact
 * value or fail (`installExactComplex`).
 * @module services/math/complex-exact
 */

import {
  all,
  type Complex,
  type FactoryFunctionMap,
  type Fraction,
  isMatrix,
  type MathArray,
  type MathJsInstance,
  type Matrix,
} from 'mathjs';
import { checkedArithmetic } from './checked-arithmetic.js';
import {
  binaryScale,
  carryExactness,
  checkedPart,
  complexRationals,
  exactPart,
  heldParts,
  inexactComplex,
  isVerifiedComplex,
  provenanceOf,
  scaled,
} from './complex-rational.js';
import {
  type DyadicComplex,
  dyadicOf,
  dyadicPower,
  dyadicRoot,
  floatPair,
} from './dyadic-power.js';
import {
  type Comparison,
  exactOnWholeNumbers,
  exactOrderingSignatures,
  ORDERINGS,
} from './exact-comparison.js';
import { installExactElimination } from './exact-elimination.js';
import { exactNormSignatures } from './exact-norm.js';
import { exactPolynomialRoot } from './exact-polynomial.js';
import { exactScalars } from './exact-scalar.js';
import { FractionResultError } from './fraction-failure.js';
import type {
  ComplexClass,
  ComplexValue,
  FractionClass,
  Impl,
  Typed,
  TypedFunction,
} from './mathjs-internals.js';
import { matrixPowerSignatures } from './matrix-power.js';
import { installUnitPowers } from './unit-power.js';

/**
 * Magnitude where IEEE 754 binary64 has at most 3 fractional bits (ULP >= 1/8), so
 * fractional parts of non-integer sums, products and powers (such as half-integer squares/cubes)
 * round onto safe integers. Normal-scale cancellations like `(1/pi) * pi`, `1.5 * (2/3)`,
 * and `cube(cbrt(2))` remain below this threshold.
 */
const ROUNDED_INTEGER_FLOOR = 2 ** 49;

/**
 * A non-integral binary float has an odd numerator over a power of two. A product
 * is integral only if the other factor cancels that full denominator. For a sum,
 * subtracting the larger-magnitude addend recovers the smaller one exactly iff
 * there was no rounding (FastTwoSum).
 */
function isExactInteger(
  name: 'addScalar' | 'subtractScalar' | 'multiplyScalar',
  x: number,
  y: number,
  result: number,
): boolean {
  if (name === 'multiplyScalar') {
    if (Number.isInteger(x)) return BigInt(x) % binaryScale(y) === 0n;
    return Number.isInteger(y) && BigInt(y) % binaryScale(x) === 0n;
  }
  const addend = name === 'subtractScalar' ? -y : y;
  return Math.abs(x) >= Math.abs(addend) ? result - x === addend : result - addend === x;
}

/** Minimal Unit shape used when forwarding Unit scalar addition/subtraction. */
interface UnitScalar {
  clone(): UnitScalar;
  equalBase(other: UnitScalar): boolean;
  fixPrefix: boolean;
  value: unknown;
}

/** Install before math.js builds matrix arithmetic around its scalar functions. */
export function installComplexArithmetic(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
): void {
  const namespace = math as unknown as Record<string, TypedFunction>;
  carryExactness((math as unknown as { Complex: ComplexClass }).Complex);
  const exact = complexRationals(math);
  const { verified } = exact;
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const { ofFloat } = exactScalars(math);
  const typed = math.typed as unknown as Typed & {
    addConversion(
      conversion: { from: string; to: string; convert: Impl },
      options: { override: true },
    ): void;
  };
  /**
   * Implicit `number -> Fraction` conversion accepts only safe integers and simple
   * fractions (`n * d <= 2^26`), rejecting coincidental denominators such as √1803 and
   * unsafe integers past 2^53. Installed first so every function built below picks it up.
   */
  typed.addConversion(
    {
      from: 'number',
      to: 'Fraction',
      convert: (x: number) => {
        const value = ofFloat(x);
        if (value) return value;
        throw new TypeError(
          `Cannot implicitly convert a number to a Fraction when there will be a loss of precision (value: ${x}). Use function fraction(x) to convert to Fraction.`,
        );
      },
    },
    { override: true },
  );
  const extend = (name: string, signatures: Record<string, Impl>) =>
    typed(name, { ...(namespace[name] as TypedFunction).signatures, ...signatures });
  /**
   * Complex equality without math.js's float tolerance: a sparse matrix leaves out every
   * entry equal to zero, and matrix multiply skips it. Imported before anything else reads
   * `matrix`, since the sparse class keeps the zero test it was built with.
   */
  const equal = (x: Complex, y: Complex) =>
    heldParts.has(x) || heldParts.has(y)
      ? exact.equals(exact.rational(x), exact.rational(y))
      : x.re === y.re && x.im === y.im;
  const ofNumbers = (name: string) =>
    (namespace[name] as TypedFunction).signatures['number,number'] as Comparison;
  mathImport(
    {
      equalScalar: extend('equalScalar', {
        'Complex,Complex': equal,
        'number,number': exactOnWholeNumbers(math, 'equalScalar', ofNumbers('equalScalar')),
      }),
    },
    { override: true },
  );
  // Before the functions that keep them; the size guards correct the ones they rebuild.
  const orderings = ORDERINGS.map((name) => [
    name,
    extend(name, exactOrderingSignatures(math, name, ofNumbers(name))),
  ]);
  mathImport(Object.fromEntries(orderings), { override: true });
  const cartesian = (re: unknown, im: unknown = 0) => verified(exactPart(re), exactPart(im));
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
      const value = sign * (digits ? exactPart(math.bignumber(digits)) : 1);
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
  const { add, subtract, multiply, divide } = checkedArithmetic(math, exact);
  /**
   * Promote safe-integer plain-number arithmetic to Fraction only when the exact integer
   * result passes 2^53. Callers that pre-resolve `'number,number'` via `typed.find` (`dot`,
   * `multiply`, `matAlgo*`) can feed a promoted Fraction back into these implementations, so
   * any non-number operand delegates back to the full typed function.
   *
   * At magnitudes >= 2^49 (ULP >= 1/8), non-integer float results lose fractional bits and
   * can round onto a safe integer (e.g. `67108864.5 * 67108864.5` rounding `.25` to
   * `4503599694479360`), which downstream arithmetic would promote as exact. Reject those
   * while leaving normal-scale products like `(1/pi) * pi` and `1.5 * (2/3)` intact.
   */
  const safeBinary = (
    name: 'addScalar' | 'subtractScalar' | 'multiplyScalar',
    floatOp: (x: number, y: number) => number,
    bigOp: (x: bigint, y: bigint) => bigint,
  ): Impl =>
    ((x: unknown, y: unknown) => {
      if (typeof x !== 'number' || typeof y !== 'number') {
        return (namespace[name] as TypedFunction)(x, y);
      }
      const result = floatOp(x, y);
      if (Number.isSafeInteger(x) && Number.isSafeInteger(y)) {
        return Number.isSafeInteger(result)
          ? result
          : new FractionType(bigOp(BigInt(x), BigInt(y)));
      }
      if (
        Math.abs(result) >= ROUNDED_INTEGER_FLOOR &&
        Number.isSafeInteger(result) &&
        !isExactInteger(name, x, y, result)
      ) {
        throw new FractionResultError(
          'fraction_unsupported',
          `${name} rounded a non-integer value to a safe integer.`,
        );
      }
      return result;
    }) as Impl;
  const safeUnary = (
    name: 'square' | 'cube',
    floatOp: (x: number) => number,
    bigOp: (x: bigint) => bigint,
  ): Impl =>
    ((x: unknown) => {
      if (typeof x !== 'number') return (namespace[name] as TypedFunction)(x);
      const result = floatOp(x);
      if (Number.isSafeInteger(x)) {
        return Number.isSafeInteger(result) ? result : new FractionType(bigOp(BigInt(x)));
      }
      if (
        Math.abs(result) >= ROUNDED_INTEGER_FLOOR &&
        Number.isSafeInteger(result) &&
        Number.isFinite(x) &&
        !Number.isInteger(x)
      ) {
        throw new FractionResultError(
          'fraction_unsupported',
          `${name} rounded a non-integer float to a safe integer.`,
        );
      }
      return result;
    }) as Impl;
  /** Rebind `Unit,Unit` so `unit(number(n), ...)` reaches the promoted scalar implementation. */
  const unitBinary = (name: 'addScalar' | 'subtractScalar'): Impl =>
    ((x: UnitScalar, y: UnitScalar) => {
      if (x.value == null) throw new Error('Parameter x contains a unit with undefined value');
      if (y.value == null) throw new Error('Parameter y contains a unit with undefined value');
      if (!x.equalBase(y)) throw new Error('Units do not match');
      const res = x.clone();
      res.value = (namespace[name] as TypedFunction)(res.value, y.value);
      res.fixPrefix = false;
      return res;
    }) as Impl;
  // Both capture math.js's own functions, so they are built before the import below.
  const { normSignatures, schur } = exactNormSignatures(math, exact);
  const polynomialRoot = exactPolynomialRoot(math);
  mathImport(
    {
      addScalar: extend('addScalar', {
        'Complex,Complex': add,
        'number,number': safeBinary(
          'addScalar',
          (x, y) => x + y,
          (x, y) => x + y,
        ),
        'Unit,Unit': unitBinary('addScalar'),
      }),
      subtractScalar: extend('subtractScalar', {
        'Complex,Complex': subtract,
        'number,number': safeBinary(
          'subtractScalar',
          (x, y) => x - y,
          (x, y) => x - y,
        ),
        'Unit,Unit': unitBinary('subtractScalar'),
      }),
      multiplyScalar: extend('multiplyScalar', {
        'Complex,Complex': multiply,
        'number,number': safeBinary(
          'multiplyScalar',
          (x, y) => x * y,
          (x, y) => x * y,
        ),
      }),
      divideScalar: extend('divideScalar', { 'Complex,Complex': divide }),
      square: extend('square', {
        Complex: (z: Complex) => multiply(z, z),
        number: safeUnary(
          'square',
          (x) => x * x,
          (x) => x * x,
        ),
      }),
      cube: extend('cube', {
        Complex: (z: Complex) => multiply(multiply(z, z), z),
        number: safeUnary(
          'cube',
          (x) => x * x * x,
          (x) => x * x * x,
        ),
      }),
      abs: extend('abs', { Complex: exact.magnitude }),
      re: extend('re', { Complex: exact.re }),
      im: extend('im', { Complex: exact.im }),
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
          if (z.im !== 0 || exactPart(x.phi ?? x.arg) !== 0) inexactComplex();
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
   * Re-import that arithmetic so each function resolves on first use against the
   * checked scalars above. The size guards rebuild add, subtract, and multiply again,
   * but `divide` can resolve before they do and would keep an unchecked multiply.
   */
  const factories = all as FactoryFunctionMap;
  mathImport(
    [
      factories.createAdd,
      factories.createSubtract,
      factories.createMultiply,
      factories.createDivide,
      factories.createDot,
      // Replacing schur resolves the old schur and its qr. Rebuild qr last so
      // it picks up the Fraction sqrt when the new schur first runs.
      schur,
      factories.createQr,
    ] as never,
    { override: true },
  );
  installExactElimination(math, mathImport, exact);
}

/**
 * Fraction mode holds a Complex as two 64-bit floats, and math.js takes its powers
 * and roots in floating point, whose parts can land on integers that read as exact:
 * `(2+0i)^(1/10^30)` comes out as exactly 1, `sqrt(9007199136250226 + 0i)` as
 * 94906265, and `(-60-6i)^9` as -6575858790128649 - 8236061563332085i, wrong in its
 * last digits. Compute each power exactly, and a root as the exact value its float
 * stands for, or reject it here, before a subsequent operation can turn it into a
 * plausible integer. Zero keeps math.js's result. A matrix base takes a whole-number
 * exponent (see {@link matrixPowerSignatures}), and a unit raises its value through
 * these functions (see {@link installUnitPowers}).
 */
export function installExactComplex(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
  extend: (name: string, signatures: Record<string, Impl>) => TypedFunction,
): void {
  const namespace = math as unknown as Record<string, TypedFunction>;
  const ComplexType = (namespace as unknown as { Complex: ComplexClass }).Complex;
  const { verified } = complexRationals(math);
  const isZero = (z: Complex) => z.re === 0 && z.im === 0;
  /**
   * `exact`, computed from `operands`, as a Complex, or the failure of a call that has
   * no exact float pair. Keep nonfinite failures distinct from unsupported finite
   * approximations.
   */
  const settle = (
    call: () => string,
    approximation: Complex,
    exact: DyadicComplex | undefined,
    ...operands: Complex[]
  ): Complex => {
    const pair = exact && floatPair(exact);
    if (pair) return verified(...pair, provenanceOf(...operands));
    if (isVerifiedComplex(approximation)) {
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
    const exact = dyadicOf(z);
    const degree = BigInt(list.length);
    const settled = list.map((root) =>
      settle(call, root, exact && dyadicRoot(root, exact, degree), z),
    );
    return isMatrix(roots) ? math.matrix(settled) : settled;
  };

  const powSignatures = (namespace.pow as TypedFunction).signatures;
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const numberPow = powSignatures['number,number'] as (x: number, y: number) => unknown;
  const complexPow = powSignatures['Complex,Complex'] as (x: Complex, y: Complex) => Complex;
  const fractionPow = powSignatures['Fraction,Fraction'] as (x: Fraction, y: Fraction) => unknown;
  const bigNumberPow = powSignatures['BigNumber,BigNumber'] as (x: unknown, y: unknown) => unknown;
  const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
  /**
   * Promote non-negative safe-integer powers to Fraction past 2^53 via `fractionPow` so
   * digit limits apply. Negative/non-integer exponents stay floats, while a non-integer
   * float raised to a positive integer exponent never has an exact integer value and is
   * rejected if float rounding lands it on a non-zero safe integer.
   */
  const powNumberNumber = (x: unknown, y: unknown): unknown => {
    if (typeof x !== 'number' || typeof y !== 'number') {
      return (namespace.pow as TypedFunction)(x, y);
    }
    if (!(Number.isSafeInteger(x) && Number.isSafeInteger(y) && y >= 0)) {
      const result = numberPow(x, y);
      if (
        typeof result === 'number' &&
        Math.abs(result) >= ROUNDED_INTEGER_FLOOR &&
        Number.isSafeInteger(result) &&
        Number.isFinite(x) &&
        !Number.isInteger(x) &&
        Number.isSafeInteger(y) &&
        y > 0
      ) {
        throw new FractionResultError(
          'fraction_unsupported',
          'pow rounded a non-integer float power to a safe integer.',
        );
      }
      return result;
    }
    if (y === 0 || y === 1 || x === 0 || x === 1 || x === -1) return numberPow(x, y);
    const result = numberPow(x, y);
    if (
      y <= 52 &&
      typeof result === 'number' &&
      Math.abs(result) <= Number.MAX_SAFE_INTEGER + 1024
    ) {
      const exactPower = BigInt(x) ** BigInt(y);
      if (exactPower >= -MAX_SAFE_BIGINT && exactPower <= MAX_SAFE_BIGINT) {
        return Number(exactPower);
      }
    }
    return fractionPow(new FractionType(BigInt(x)), new FractionType(BigInt(y)));
  };
  const typed = math.typed as unknown as { convert(value: unknown, type: string): unknown };
  const convert = typed.convert.bind(typed);
  // `z ^ (p/q)`: the exact q-th root that complex.js's principal root stands for, raised to p.
  const rationalPower = (x: ComplexValue, p: bigint, q: bigint): DyadicComplex | undefined => {
    const exact = dyadicOf(x);
    const root = exact && (q === 1n ? exact : dyadicRoot(x.pow(1 / Number(q), 0), exact, q));
    return root && dyadicPower(root, p);
  };
  const powComplexFraction = (x: ComplexValue, y: Fraction) => {
    const approximation = complexPow(x, new ComplexType(y.valueOf(), 0));
    if (isZero(x)) return approximation;
    const call = () => `(${x.toString()})^(${y.toFraction()})`;
    return settle(call, approximation, rationalPower(x, y.s * y.n, y.d), x);
  };
  // A Complex exponent is a real one, exact when its float is, or has no exact power.
  const powComplexComplex = (x: ComplexValue, y: Complex) => {
    const approximation = complexPow(x, y);
    if (isZero(x)) return approximation;
    if (y.im !== 0) {
      if (x.re === 1 && x.im === 0) return new ComplexType(1, 0);
      return inexactComplex();
    }
    const exponent = dyadicOf(y);
    const call = () => `(${x.toString()})^(${y.toString()})`;
    return settle(
      call,
      approximation,
      exponent && rationalPower(x, exponent.re, 1n << exponent.shift),
      x,
      y,
    );
  };

  const complexRoot = (fn: 'sqrt' | 'cbrt', degree: bigint) => {
    const original = (namespace[fn] as TypedFunction).signatures.Complex as (z: Complex) => Complex;
    return (z: Complex) => {
      const approximation = original(z);
      const exact = dyadicOf(z);
      const call = () => `${fn}(${z.toString()})`;
      return settle(call, approximation, exact && dyadicRoot(approximation, exact, degree), z);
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

  const unitPowers = installUnitPowers(math);
  mathImport(
    {
      // Each replaces a signature of math.js's own or adds one for a Fraction
      // exponent. A number or BigNumber base converts to Complex, so the new
      // `Complex,Fraction` would take it over: its two signatures keep the conversion
      // math.js chose before (`number(4)^2` is 16/1, `pi^2` a float precision error).
      pow: extend('pow', {
        ...matrixPowerSignatures(math, true),
        ...unitPowers.pow,
        'number,number': powNumberNumber,
        'Complex,Fraction': powComplexFraction,
        'Complex,Complex': powComplexComplex,
        'number,Fraction': (x: number, y: Fraction) =>
          fractionPow(convert(x, 'Fraction') as Fraction, y),
        'BigNumber,Fraction': (x: unknown, y: Fraction) => bigNumberPow(x, convert(y, 'BigNumber')),
      }),
      sqrt: extend('sqrt', { ...unitPowers.sqrt, Complex: complexRoot('sqrt', 2n) }),
      cbrt: extend('cbrt', {
        ...unitPowers.cbrt,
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
