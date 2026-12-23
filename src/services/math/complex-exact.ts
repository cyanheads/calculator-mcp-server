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
import { FractionResultError } from './fraction-failure.js';
import type { ComplexClass, ComplexValue, Impl, Typed, TypedFunction } from './mathjs-internals.js';
import { matrixPowerSignatures } from './matrix-power.js';
import { installUnitPowers } from './unit-power.js';

/** Install before math.js builds matrix arithmetic around its scalar functions. */
export function installComplexArithmetic(
  math: MathJsInstance,
  mathImport: MathJsInstance['import'],
): void {
  const namespace = math as unknown as Record<string, TypedFunction>;
  carryExactness((math as unknown as { Complex: ComplexClass }).Complex);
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
        'number,number': exactOnWholeNumbers('equalScalar', ofNumbers('equalScalar')),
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
  // Both capture math.js's own functions, so they are built before the import below.
  const normSignatures = exactNormSignatures(math, exact);
  const polynomialRoot = exactPolynomialRoot(math);
  mathImport(
    {
      addScalar: extend('addScalar', { 'Complex,Complex': add }),
      subtractScalar: extend('subtractScalar', { 'Complex,Complex': subtract }),
      multiplyScalar: extend('multiplyScalar', { 'Complex,Complex': multiply }),
      divideScalar: extend('divideScalar', { 'Complex,Complex': divide }),
      square: extend('square', { Complex: (z: Complex) => multiply(z, z) }),
      cube: extend('cube', { Complex: (z: Complex) => multiply(multiply(z, z), z) }),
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
      factories.createQr,
      factories.createUsolve,
      factories.createUsolveAll,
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
  const complexPow = powSignatures['Complex,Complex'] as (x: Complex, y: Complex) => Complex;
  const fractionPow = powSignatures['Fraction,Fraction'] as (x: Fraction, y: Fraction) => unknown;
  const bigNumberPow = powSignatures['BigNumber,BigNumber'] as (x: unknown, y: unknown) => unknown;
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
