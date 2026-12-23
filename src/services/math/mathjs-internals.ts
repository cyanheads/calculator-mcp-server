/**
 * @fileoverview Types for the math.js internals the exact Fraction modules build on,
 * which its type declarations leave out: typed-function signatures, number-class
 * constructors, and function factories.
 * @module services/math/mathjs-internals
 */

import type { BigNumber, Complex, Fraction } from 'mathjs';

/** The decimal.js constructor a math.js instance makes its BigNumbers with. */
export type DecimalClass = (new (
  value: number | string,
) => BigNumber) & {
  precision: number;
  rounding: number;
};

export type Impl = (...args: never[]) => unknown;
export interface TypedFunction {
  signatures: Record<string, Impl>;
  (...args: unknown[]): unknown;
}
export type Typed = (name: string, signatures: Record<string, Impl>) => TypedFunction;
export interface FractionClass {
  readonly prototype: Fraction;
  new (numerator: bigint, denominator?: bigint): Fraction;
}

/** A math.js Complex, with the complex.js power its type declarations leave out. */
export type ComplexValue = Complex & { pow(re: number, im: number): Complex };
export type ComplexClass = new (re: number, im: number) => ComplexValue;

/** A math.js factory, with the dependency names it is called with. */
export type MathFactory = ((dependencies: Record<string, unknown>) => TypedFunction) & {
  dependencies: string[];
};

/** A collection parameter of a typed-function signature. */
export const COLLECTION_PARAM = /Array|Matrix/;

/** A math.js factory with its function name, as `all` lists it. */
export type NamedFactory = MathFactory & { fn: string; meta?: unknown };
