/**
 * @fileoverview Tests for unit conversions under numericType "Fraction", which read each
 * unit's definition as the decimal it is.
 * @module services/math/unit-values.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { calculateTool } from '@/mcp-server/tools/definitions/calculate.tool.js';
import { initMathService } from '@/services/math/math-service.js';
import { evaluate, textOf } from '../../helpers/evaluate.js';

beforeAll(() => {
  initMathService(getServerConfig());
});

describe('unit conversions under Fraction', () => {
  it.each([
    // US customary units, whose definitions are exact: 640 acres to the square mile, 231 in³ to the gallon.
    ['1 mile^2 to acre', '640/1 acre'],
    ['640 acre to mile^2', '1/1 mile^2'],
    ['1 acre to ft^2', '43560/1 ft^2'],
    ['1 acre to sqft', '43560/1 sqft'],
    ['1 gallon to in^3', '231/1 in^3'],
    ['1 gallon to cuin', '231/1 cuin'],
    ['1 gallon to cm^3', '473176473/125000 cm^3'],
    ['1 floz to mL', '473176473/16000000 mL'],
    ['1 lb to kg', '45359237/100000000 kg'],
    ['1 lb to oz', '16/1 oz'],
    ['2 lb + 3 oz', '35/16 lb'],
    ['3 grain to kg', '19439673/100000000000 kg'],
    ['1 BTU to J', '52752792631/50000000 J'],
    ['1 mmHg to Pa', '26664477483/200000000 Pa'],
    ['1 atm to torr', '760/1 torr'],
    ['1 lb/gallon to kg/L', '2945405/24580596 kg / L'],
    // Too small for a fraction close to the float: these read as zero.
    ['5 nm to m', '1/200000000 m'],
    ['5 nm to um', '1/200 um'],
    ['1 pm to fm', '1000/1 fm'],
    ['1 angstrom to m', '1/10000000000 m'],
    ['1 eV to J', '801088317/5000000000000000000000000000 J'],
    ['1 eV to keV', '1/1000 keV'],
    ['1 drop to mL', '1/20 mL'],
    ['1 sqmil to m^2', '16129/25000000000000 m^2'],
    // A prefix past 2^53, whose float is not the power of ten.
    ['1 Ym to m', '1000000000000000000000000/1 m'],
    ['1 YiB to B', '1208925819614629174706176/1 B'],
    ['(1 acre) / (1 ft^2)', '43560/1'],
    ['1 acre == 43560 ft^2', 'true'],
    ['1 gallon > 231 in^3', 'false'],
    ['unit("5 lb").toNumeric("kg")', '45359237/20000000'],
    // Two temperatures, whose scales have offsets.
    ['50 degF to K', '5663/20 K'],
    ['1 degF to degC', '-155/9 degC'],
  ])('%s → %s', (expression, expected) => {
    expect(evaluate(expression).result).toBe(expected);
  });

  it.each([
    ['1 cycle to deg', '360/1 deg'],
    ['1 deg to arcmin', '60/1 arcmin'],
    ['1 degree to arcseconds', '3600/1 arcseconds'],
    ['1 arcmin to arcsec', '60/1 arcsec'],
    ['90 deg to grad', '100/1 grad'],
    ['1 gradian to cycles', '1/400 cycles'],
    ['1 deg + 30 arcmin', '3/2 deg'],
  ])(
    'converts between angles that are parts of a turn exactly: %s → %s',
    (expression, expected) => {
      expect(evaluate(expression).result).toBe(expected);
    },
  );

  it('keeps a close rational approximation for a factor with no exact value', () => {
    expect(evaluate('30 deg to rad').result).toBe('191068/364913 rad');
    expect(evaluate('180 deg to rad').result).toBe('1146408/364913 rad');
  });

  it('leaves number and BigNumber conversions alone', () => {
    expect(evaluate('5 nm to m', 'number').result).toBe('5e-9 m');
    expect(evaluate('1 cycle to deg', 'number').result).toBe('360 deg');
    expect(evaluate('1 lb to kg', 'BigNumber').result).toBe('0.45359237 kg');
  });

  it('returns a small conversion on both surfaces', async () => {
    const response = await runToolContract(calculateTool, {
      expression: '5 nm to m',
      numericType: 'Fraction',
    });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject({
      result: '1/200000000 m',
      resultType: 'Unit',
    });
    expect(textOf(response)).toContain('Result: 1/200000000 m');
  });
});
