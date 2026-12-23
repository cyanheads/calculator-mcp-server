/**
 * @fileoverview The value of each unit and prefix under numericType "Fraction", read as
 * the decimal math.js defines it by.
 * @module services/math/unit-values
 */

import type { Fraction, MathJsInstance } from 'mathjs';
import type { FractionClass } from './mathjs-internals.js';

/** The math.js `Unit` statics a conversion reads its factors from. */
interface UnitFactors {
  BASE_UNITS: { ANGLE: unknown };
  typeConverters: { Fraction(value: unknown): Fraction };
  UNITS: Record<string, { base?: unknown; value: unknown }>;
}

/** Significant digits a decimal can have and still be the shortest text of its float. */
const DECIMAL_DIGITS = 15;

const ARCSECONDS_PER_DEGREE = 3600;

/** Significant digits of a float's shortest round-trip decimal. */
function significantDigits(x: number): number {
  return Math.abs(x)
    .toExponential()
    .replace(/e.*|\./g, '').length;
}

/**
 * Replace a Fraction instance's reading of the floats in math.js's unit table: factors,
 * prefixes, and powers. Its own takes a fraction near the float with a denominator of at
 * most 10^7, which puts a pound at 2807065/6188519 kg and a nanometer at 0 m. `decimal`
 * reads a float's shortest decimal exactly, which is the definition of a unit whose float
 * has at most {@link DECIMAL_DIGITS} digits.
 *
 * A longer float is a computed one: a quotient such as a torr's 101325/760 Pa, which the
 * nearby fraction recovers, or an angle's multiple of π, which has no exact value. The
 * angles are read as exact parts of one approximate degree, so that only a conversion to
 * or from radians is approximate. The class belongs to one instance.
 */
export function installExactUnitValues(
  math: MathJsInstance,
  decimal: (value: number) => Fraction,
): void {
  const { BASE_UNITS, typeConverters, UNITS } = math.Unit as unknown as UnitFactors;
  const FractionType = (math as unknown as { Fraction: FractionClass }).Fraction;
  const nearby = typeConverters.Fraction;
  const degree = UNITS.deg?.value as number;
  const angles = new Map<unknown, Fraction>();
  for (const { base, value } of Object.values(UNITS)) {
    if (base !== BASE_UNITS.ANGLE || typeof value !== 'number') continue;
    const arcseconds = (value / degree) * ARCSECONDS_PER_DEGREE;
    const whole = Math.round(arcseconds);
    // A radian is not a whole number of arcseconds.
    if (Math.abs(arcseconds - whole) > 1e-6) continue;
    const part = new FractionType(BigInt(whole), BigInt(ARCSECONDS_PER_DEGREE));
    angles.set(value, nearby(degree).mul(part));
  }
  typeConverters.Fraction = (value) => {
    const angle = angles.get(value);
    if (angle) return angle;
    const isDefinition = typeof value === 'number' && significantDigits(value) <= DECIMAL_DIGITS;
    return isDefinition ? decimal(value) : nearby(value);
  };
}
