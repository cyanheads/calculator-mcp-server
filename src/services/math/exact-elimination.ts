/**
 * @fileoverview Linear algebra over exact complex rationals under numericType
 * "Fraction": `inv`, `det`, `lup`, and `lusolve` of a complex matrix up to 32×32, or of
 * plain numbers at any size, hold their intermediates exactly and check only their
 * results. Also installs the exact `eigs`, `expm`, and `pinv`.
 * @module services/math/exact-elimination
 */

import {
  all,
  type Complex,
  isComplex,
  isDenseMatrix,
  isFraction,
  isMatrix,
  isSparseMatrix,
  type MathJsInstance,
} from 'mathjs';
import type { ComplexRational, ComplexRationals, Provenance } from './complex-rational.js';
import { exactEigs } from './exact-eigs.js';
import { exactExpm } from './exact-expm.js';
import { EXACT_COMPLEX_MAX_SIZE } from './exact-matrix.js';
import { exactPinv } from './exact-pinv.js';
import { lazyFactory } from './lazy-factory.js';
import type { Impl, NamedFactory, Typed, TypedFunction } from './mathjs-internals.js';
import { type NumberOperation, numberArithmetic, numberUse } from './number-arithmetic.js';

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
  lsolve: ['createLsolve'],
  lsolveAll: ['createLsolveAll'],
  usolve: ['createUsolve'],
  usolveAll: ['createUsolveAll'],
  lusolve: ['createLup', 'createLsolve', 'createUsolve', 'createLusolve'],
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
 * Rebuild `det`, `lup`, `inv`, and `lusolve` from math.js's own factories to eliminate
 * exactly, and install {@link exactEigs}, {@link exactExpm}, and {@link exactPinv}.
 *
 * Fraction mode holds a Complex as two 64-bit floats, so an intermediate such as the
 * pivot reciprocal 1/(3 − i) = (3 + i)/10, or a product past 2^53, has no exact value
 * there even when every entry of the result has one. These functions run on scalar
 * functions that compute a complex result exactly and hold it (see {@link heldParts}),
 * and settle each entry of their result on return: a float pair holds it, or the call
 * fails with `fraction_unsupported`. A matrix past {@link EXACT_COMPLEX_MAX_SIZE} on a
 * side holds nothing: each step needs a float pair, as in the instance's own
 * arithmetic.
 *
 * Plain numbers have the same gap: a product past 2^53 or a quotient rounds, and the
 * result can still land on an integer, which reads as exact. Two safe integers
 * therefore combine to a number only when a safe integer is the exact result, and to a
 * Fraction otherwise, whatever the matrix's size. A matrix with a rounded float such as
 * `pi`, or a BigNumber, keeps math.js's arithmetic.
 *
 * Running math.js's own algorithms keeps their pivot choices, so a result's row
 * order and entry types do not depend on whether an intermediate needed holding.
 * `inv` and `lup` pick the candidate with the largest `abs`, which ranks complex
 * magnitudes (`rank`) instead of refusing an irrational one such as |1+i| = √2.
 */
export function installExactElimination(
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
  const numbers = numberArithmetic(math);
  type Scalars = Record<string, unknown>;
  /** The scalar functions an elimination calls, computing each complex result exactly and holding it. */
  const heldScalars = (deps: Scalars): Scalars => ({
    abs: ranking(deps.abs),
    addScalar: held(add)(deps.addScalar),
    divideScalar: held(divide)(deps.divideScalar),
    isZero: ofComplex((z) => exact.isZero(exact.rational(z)))(deps.isZero),
    multiply: held(multiply)(deps.multiply),
    multiplyScalar: held(multiply)(deps.multiplyScalar),
    subtractScalar: held(subtract)(deps.subtractScalar),
    unaryMinus: ofComplex((z) => exact.hold(exact.negate(exact.rational(z))))(deps.unaryMinus),
  });
  /** The arithmetic among them, exact on two plain numbers. */
  const numberScalars = (deps: Scalars, integers: boolean): Scalars => {
    const on = (op: NumberOperation) => numbers.operation(op, integers);
    return {
      addScalar: on('add')(deps.addScalar),
      divideScalar: on('divide')(deps.divideScalar),
      multiply: on('multiply')(deps.multiply),
      multiplyScalar: on('multiply')(deps.multiplyScalar),
      subtractScalar: on('subtract')(deps.subtractScalar),
    };
  };
  /** Whether a call's first argument is within {@link EXACT_COMPLEX_MAX_SIZE} on a side; a scalar or lusolve's `{ L, U, p }` holds at most a vector. */
  const withinExactSize = (x: unknown): boolean => {
    if (isMatrix(x)) return x.size().every((side) => side <= EXACT_COMPLEX_MAX_SIZE);
    if (!Array.isArray(x)) return true;
    return (
      x.length <= EXACT_COMPLEX_MAX_SIZE &&
      x.every((row) => !Array.isArray(row) || row.length <= EXACT_COMPLEX_MAX_SIZE)
    );
  };

  /** Settle every Complex of a result in place: of a collection, or of lup's `{ L, U, p }`. */
  const settle = (value: unknown, provenance: Provenance): unknown => {
    if (isComplex(value)) return exact.settle(value, provenance);
    if (Array.isArray(value)) {
      for (const [i, entry] of value.entries()) value[i] = settle(entry, provenance);
    } else if (isDenseMatrix(value)) {
      settle(value.valueOf(), provenance);
    } else if (isSparseMatrix(value)) {
      settle((value as unknown as { _values?: unknown[] })._values ?? [], provenance);
    } else if (
      typeof value === 'object' &&
      value !== null &&
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) record[key] = settle(record[key], provenance);
    }
    return value;
  };

  /** One of the functions, built from its factories over the scalar functions a call needs. */
  const eliminate = (name: string, build: (scalars: Scalars) => TypedFunction, deps: Scalars) => {
    const variants = new Map<string, TypedFunction>();
    /** Built on first use, since most calls need only one or two. */
    const variant = (key: string, scalars: () => Scalars) => {
      const known = variants.get(key);
      if (known) return known;
      const made = build(scalars());
      variants.set(key, made);
      return made;
    };
    const pair = () => ({ abs: ranking(deps.abs) });
    const mixed = () => ({ ...deps, ...numberScalars(deps, false) });
    const run = (signature: string, args: unknown[]): unknown => {
      const use = numberUse(args);
      const exactNumbers = use.numbers && !use.other;
      if (exactNumbers && !use.exact) {
        // Only plain numbers, whose whole results are plain numbers again.
        const plain = variant('plain', () => numberScalars(deps, true));
        return call(plain, signature, args);
      }
      if (withinExactSize(args[0])) {
        const holding = exactNumbers
          ? variant('held numbers', () => heldScalars(mixed()))
          : variant('held', () => heldScalars(deps));
        return settle(call(holding, signature, args), use.rounded ? 'rounded' : 'exact');
      }
      return exactNumbers
        ? call(
            variant('pair numbers', () => ({ ...mixed(), ...pair() })),
            signature,
            args,
          )
        : call(variant('pair', pair), signature, args);
    };
    const signatures: Record<string, Impl> = {};
    for (const signature of Object.keys(variant('pair', pair).signatures)) {
      signatures[signature] = (...args: unknown[]) => run(signature, args);
    }
    return typed(name, signatures);
  };
  const call = (fn: TypedFunction, signature: string, args: unknown[]): unknown =>
    (fn.signatures[signature] as (...args: unknown[]) => unknown)(...args);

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
        return eliminate(name, build, deps);
      },
      chain.at(-1)?.meta,
    );
  });
  const others = [exactEigs(math, exact), exactExpm(math, exact), exactPinv(math, exact)];
  mathImport([...eliminations, ...others] as never, { override: true });
}
