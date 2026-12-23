/**
 * @fileoverview Powers and roots of a Unit under numericType "Fraction", with the
 * value raised by the instance's exact scalar functions.
 * @module services/math/unit-power
 */

import { type BigNumber, type Fraction, isFraction, type MathJsInstance } from 'mathjs';
import { binaryScale, exactFloat, scaled } from './complex-rational.js';
import { FractionResultError } from './fraction-failure.js';
import type { FractionClass, Impl, TypedFunction } from './mathjs-internals.js';

/** The Unit internals a power reads and writes, which math.js's type declarations leave out. */
interface UnitInternals {
  clone(): UnitInternals;
  /** Exponent of each base dimension. */
  dimensions: number[];
  equalBase(base: unknown): boolean;
  pow(exponent: Exponent): unknown;
  skipAutomaticSimplification: boolean;
  units: { power: number }[];
  /** The magnitude in base units, or null for a bare unit such as `m`. */
  value: unknown;
}

type Exponent = number | BigNumber | Fraction;

/** A unit's exponent times a rational one, as the exact float a Unit holds it as. */
function scaledPower(power: number, by: Fraction): number {
  const scale = binaryScale(power);
  const exact = exactFloat(scaled(power, scale) * by.s * by.n, scale * by.d);
  if (exact !== undefined) return exact;
  throw new FractionResultError(
    'fraction_unsupported',
    `A unit raised to ${by.toFraction()} has no exact exponent.`,
  );
}

/**
 * Replace a Fraction instance's `Unit.pow`, which `pow`, `square`, and `cube` of a
 * unit call, and return the signatures that reach it with a Fraction exponent — the
 * type of every literal, which math.js's `pow` takes for no unit — and that take a
 * square or cube root. math.js computes the value with the `pow` its class captured,
 * where a rounded root can read as exact: `sqrt(9007199136250226 m^2)` gives
 * 94906265 m. Here the value goes through the instance's own function, and only the
 * unit's exponents are scaled; one no float holds (`m^(1/3)`) fails. The class belongs
 * to one instance.
 */
export function installUnitPowers(
  math: MathJsInstance,
): Record<'cbrt' | 'pow' | 'sqrt', Record<string, Impl>> {
  const namespace = math as unknown as Record<string, TypedFunction>;
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const UnitType = math.Unit as unknown as {
    BASE_UNITS: Record<'NONE', unknown>;
    prototype: UnitInternals;
  };
  const { convert } = math.typed as unknown as { convert(value: unknown, type: string): unknown };

  const raise = (unit: UnitInternals, by: Fraction, raiseValue: (value: unknown) => unknown) => {
    const value = unit.value === null ? null : raiseValue(unit.value);
    const raised = unit.clone();
    raised.value = value;
    raised.dimensions = raised.dimensions.map((power) => scaledPower(power, by));
    for (const part of raised.units) part.power = scaledPower(part.power, by);
    raised.skipAutomaticSimplification = false;
    // As in math.js, a dimensionless result is its number.
    return value !== null && raised.equalBase(UnitType.BASE_UNITS.NONE) ? value : raised;
  };
  UnitType.prototype.pow = function (this: UnitInternals, exponent: Exponent) {
    const by = isFraction(exponent) ? exponent : convert(Number(exponent.valueOf()), 'Fraction');
    return raise(this, by as Fraction, (value) =>
      (namespace.pow as TypedFunction)(value, exponent),
    );
  };
  const root = (name: 'cbrt' | 'sqrt', degree: bigint): Record<string, Impl> => {
    const by = new FractionType(1n, degree);
    return {
      Unit: (unit: UnitInternals) =>
        raise(unit, by, (value) => (namespace[name] as TypedFunction)(value)),
    };
  };
  return {
    pow: { 'Unit,Fraction': (unit: UnitInternals, exponent: Fraction) => unit.pow(exponent) },
    sqrt: root('sqrt', 2n),
    cbrt: root('cbrt', 3n),
  };
}
