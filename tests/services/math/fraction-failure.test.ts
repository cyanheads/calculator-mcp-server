/**
 * @fileoverview Tests for the failure-reason lookup the service classifies exact Fraction
 * errors with.
 * @module services/math/fraction-failure.test
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { FractionResultError, fractionFailureIn } from '@/services/math/fraction-failure.js';
import { initMathService } from '@/services/math/math-service.js';
import { failure } from '../../helpers/evaluate.js';

beforeAll(() => {
  initMathService(getServerConfig());
});

describe('fractionFailureIn', () => {
  it('reads the reason from the error', () => {
    expect(fractionFailureIn(new FractionResultError('fraction_unsupported', 'sqrt(2)'))).toBe(
      'fraction_unsupported',
    );
    expect(fractionFailureIn(new FractionResultError('undefined_result', 'gamma(0)'))).toBe(
      'undefined_result',
    );
  });

  it('reads the reason from a message that embeds the error', () => {
    const inner = new FractionResultError('undefined_result', 'gamma has a pole at 0.');
    const wrapped = new TypeError(
      `Function map cannot apply callback arguments to function gamma: ${inner.message}`,
    );
    expect(fractionFailureIn(wrapped)).toBe('undefined_result');
  });

  it('returns undefined for any other error', () => {
    expect(fractionFailureIn(new Error('Value must be non-negative'))).toBeUndefined();
    expect(fractionFailureIn('Division by Zero')).toBeUndefined();
  });

  it('is consulted only under numericType "Fraction"', () => {
    expect(failure('number("No exact Fraction result: x")', 'number').reason).toBe(
      'evaluation_failed',
    );
  });
});
