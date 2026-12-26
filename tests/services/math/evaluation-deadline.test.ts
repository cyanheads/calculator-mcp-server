/**
 * @fileoverview Tests for cooperative evaluation-deadline enforcement across exact
 * BigInt loops, callback error re-wrapping, and matrix-power inverse timeout propagation.
 * @module tests/services/math/evaluation-deadline.test
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { all, create, type FactoryFunctionMap } from 'mathjs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { calculateTool } from '@/mcp-server/tools/definitions/calculate.tool.js';
import {
  beginEvaluationDeadline,
  checkEvaluationDeadline,
  clearEvaluationDeadline,
  EvaluationTimeoutError,
  isEvaluationTimeoutError,
} from '@/services/math/evaluation-deadline.js';
import { bitLength, integerRootFloor, productRange } from '@/services/math/exact-integers.js';
import { initMathService, MathService } from '@/services/math/math-service.js';
import { matrixPowerSignatures } from '@/services/math/matrix-power.js';
import { textOf } from '../../helpers/evaluate.js';

const EVALUATION_TIMEOUT_HINT =
  'Simplify the expression or reduce computational complexity to fit within the timeout.';

let normalService: MathService;
let shortTimeoutService: MathService;

function makeService(evaluationTimeoutMs: number): MathService {
  return new MathService({
    maxExpressionLength: 4_000,
    evaluationTimeoutMs,
    maxResultLength: 100_000,
  });
}

/**
 * Step `performance.now()` by `stepMs` on each call so cooperative deadline checks
 * cross the deadline deterministically without relying on wall-clock timing.
 */
function withAdvancingClock<T>(stepMs: number, run: () => T): T {
  let now = 1_000;
  const spy = vi.spyOn(performance, 'now').mockImplementation(() => {
    now += stepMs;
    return now;
  });
  try {
    return run();
  } finally {
    spy.mockRestore();
  }
}

async function withAdvancingClockAsync<T>(stepMs: number, run: () => Promise<T>): Promise<T> {
  let now = 1_000;
  const spy = vi.spyOn(performance, 'now').mockImplementation(() => {
    now += stepMs;
    return now;
  });
  try {
    return await run();
  } finally {
    spy.mockRestore();
  }
}

/**
 * Keep `performance.now()` below the deadline until `triggerCall`, then jump past it.
 * Returns the total number of `performance.now()` calls observed.
 */
function withClockExpiringAtCall(triggerCall: number, run: () => void): number {
  let calls = 0;
  const spy = vi.spyOn(performance, 'now').mockImplementation(() => {
    calls += 1;
    return calls < triggerCall ? 1_000 : 2_000;
  });
  try {
    run();
  } finally {
    spy.mockRestore();
  }
  return calls;
}

function expectTimeoutError(fn: () => unknown): McpError {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(McpError);
  const error = caught as McpError;
  expect(error.code).toBe(JsonRpcErrorCode.Timeout);
  expect(error.data?.reason).toBe('evaluation_timeout');
  return error;
}

beforeAll(() => {
  initMathService(getServerConfig());
  normalService = makeService(5_000);
  shortTimeoutService = makeService(100);
});

afterEach(() => {
  clearEvaluationDeadline();
  vi.restoreAllMocks();
});

describe('evaluation-deadline lifecycle primitives', () => {
  it('short-circuits without reading performance.now when no deadline is active', () => {
    const spy = vi.spyOn(performance, 'now');
    checkEvaluationDeadline();
    expect(spy).not.toHaveBeenCalled();
  });

  it('throws EvaluationTimeoutError once performance.now reaches the deadline and resets on clear', () => {
    let now = 5_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    beginEvaluationDeadline(100);
    now = 5_099;
    expect(() => checkEvaluationDeadline()).not.toThrow();

    now = 5_100;
    let thrown: unknown;
    try {
      checkEvaluationDeadline();
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(EvaluationTimeoutError);
    expect((thrown as EvaluationTimeoutError).code).toBe('ERR_SCRIPT_EXECUTION_TIMEOUT');
    expect(isEvaluationTimeoutError(thrown)).toBe(true);

    // Callback re-wrapping embeds the message in a new TypeError without preserving class/code.
    const rewrapped = new TypeError(
      `Function map cannot apply callback arguments: ${(thrown as Error).message}`,
    );
    expect(isEvaluationTimeoutError(rewrapped)).toBe(true);

    // Clearing removes both the active deadline and the recorded timeout error.
    clearEvaluationDeadline();
    expect(() => checkEvaluationDeadline()).not.toThrow();
    expect(isEvaluationTimeoutError(rewrapped)).toBe(false);
  });

  it('handles zero, negative, and non-finite timeout bounds cleanly', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1_000);

    beginEvaluationDeadline(0);
    expect(() => checkEvaluationDeadline()).toThrow(EvaluationTimeoutError);

    beginEvaluationDeadline(-50);
    expect(() => checkEvaluationDeadline()).toThrow(EvaluationTimeoutError);

    beginEvaluationDeadline(Number.POSITIVE_INFINITY);
    expect(() => checkEvaluationDeadline()).not.toThrow();

    beginEvaluationDeadline(Number.NaN);
    expect(() => checkEvaluationDeadline()).not.toThrow();
  });

  it('recognizes vm timeout errors and rejects unrelated errors', () => {
    const vmByCode = Object.assign(new Error('timeout'), { code: 'ERR_SCRIPT_EXECUTION_TIMEOUT' });
    const vmRewrapped = new TypeError(
      'Function filter cannot apply callback arguments: Script execution timed out after 100ms',
    );
    expect(isEvaluationTimeoutError(vmByCode)).toBe(true);
    expect(isEvaluationTimeoutError(vmRewrapped)).toBe(true);
    expect(isEvaluationTimeoutError(new Error('Evaluation deadline exceeded.'))).toBe(false);
    expect(isEvaluationTimeoutError(new RangeError('Invalid matrix dimensions'))).toBe(false);
    expect(isEvaluationTimeoutError('plain string error')).toBe(false);
  });
});

describe('exact evaluations within the configured timeout (characterization)', () => {
  it.each([
    ['norm([3, 4; 4, 3])', '7'],
    ['pinv([1, 2; 3, 4; 5, 6])', '[[-4/3, -1/3, 2/3], [13/12, 1/3, -5/12]]'],
    ['expm([0, 1, 2; 0, 0, 3; 0, 0, 0])', '[[1/1, 1/1, 7/2], [0/1, 1/1, 3/1], [0/1, 0/1, 1/1]]'],
    ['eigs([1, 2; 2, 1]).values', '[-1, 3]'],
    ['sqrt(10^40)', '100000000000000000000/1'],
    ['1200! / 1199!', '1200/1'],
    ['[1, 2; 3, 4]^(-2)', '[[11/2, -5/2], [-15/4, 7/4]]'],
  ])('returns the exact result for %s', (expression, expected) => {
    expect(
      normalService.evaluateExpression(expression, undefined, undefined, 'Fraction').result,
    ).toBe(expected);
  });
});

describe('cooperative evaluation-deadline enforcement', () => {
  it.each([
    ['pinv(fraction([3, 4]))', '[3/25, 4/25]'],
    ['pinv(fraction([1, 2; 3, 4; 5, 6]))', '[[-4/3, -1/3, 2/3], [13/12, 1/3, -5/12]]'],
  ])('checks explicit Fraction deadlines for %s', async (expression, expected) => {
    for (const numericType of ['number', 'BigNumber'] as const) {
      const result = await withAdvancingClockAsync(6_000, () =>
        runToolContract(calculateTool, { expression, numericType }),
      );
      expect(result.structuredContent).toMatchObject({
        error: {
          data: { reason: 'evaluation_timeout', recovery: { hint: EVALUATION_TIMEOUT_HINT } },
        },
      });
      expect(textOf(result)).toContain('evaluation_timeout');
      expect(
        normalService.evaluateExpression(expression, undefined, undefined, numericType).result,
      ).toBe(expected);
    }
  });

  it('continues checking during explicit Fraction matrix products and solves', () => {
    const expression = 'pinv(fraction([1,2;3,4;5,6]))';
    withClockExpiringAtCall(9, () => {
      expectTimeoutError(() => shortTimeoutService.evaluateExpression(expression));
    });
  });

  it.each([
    ['exact-singular-value (norm)', 'norm([3, 4; 4, 3])'],
    ['exact-pinv (pinv)', 'pinv([1, 2; 3, 4; 5, 6])'],
    ['exact-expm (expm)', 'expm([0, 1, 2; 0, 0, 3; 0, 0, 0])'],
    ['exact-spectrum (eigs)', 'eigs([1, 2; 2, 1]).values'],
    ['exact-integers (integerRootFloor)', 'sqrt(10^40)'],
    ['exact-integers (productRange)', '1200!'],
  ])(
    'aborts %s with evaluation_timeout once the monotonic deadline passes',
    (_label, expression) => {
      withAdvancingClock(150, () => {
        const error = expectTimeoutError(() =>
          shortTimeoutService.evaluateExpression(expression, undefined, undefined, 'Fraction'),
        );
        expect(error.message).toContain('0.1 seconds');
        expect(error.message).not.toContain('Evaluation deadline exceeded');
      });
      // The deadline must be cleared in finally so later evaluations succeed.
      expect(
        shortTimeoutService.evaluateExpression('1 + 1', undefined, undefined, 'Fraction').result,
      ).toBe('2/1');
      expect(
        shortTimeoutService.evaluateExpression(
          'norm([3, 4; 4, 3])',
          undefined,
          undefined,
          'Fraction',
        ).result,
      ).toBe('7');
    },
  );

  it.each([
    // Deep nested checks past the first iteration in each guarded module.
    ['semidefiniteRank inner elimination', 'norm([3, 1, 2; 1, 4, 1; 2, 1, 5])', 8],
    ['exact-pinv second elimination pass', 'pinv([1, 2, 3; 4, 5, 7; 7, 8, 10; 2, 1, 3])', 12],
    ['exact-expm higher power steps', 'expm([0, 1, 2, 3; 0, 0, 4, 5; 0, 0, 0, 6; 0, 0, 0, 0])', 8],
    ['exact-spectrum CRT and root lifting', 'eigs([1, 2, 0; 2, 1, 0; 0, 0, 5]).values', 6],
  ])(
    'checks the deadline across nested loop iterations in %s',
    (_label, expression, triggerCall) => {
      const observedCalls = withClockExpiringAtCall(triggerCall, () => {
        expectTimeoutError(() =>
          shortTimeoutService.evaluateExpression(expression, undefined, undefined, 'Fraction'),
        );
      });
      expect(observedCalls).toBe(triggerCall);
    },
  );

  it('checks the deadline across nested Newton iterations and balanced productRange splits', () => {
    const bigSquare = 10n ** 80n;
    const bits = bitLength(bigSquare);
    const rootCalls = withClockExpiringAtCall(3, () => {
      beginEvaluationDeadline(100);
      expect(() => integerRootFloor(bigSquare, 2n, bits)).toThrow(EvaluationTimeoutError);
    });
    expect(rootCalls).toBe(3);

    clearEvaluationDeadline();
    const productCalls = withClockExpiringAtCall(4, () => {
      beginEvaluationDeadline(100);
      expect(() => productRange(1n, 4096n)).toThrow(EvaluationTimeoutError);
    });
    expect(productCalls).toBe(4);
  });

  it('clears the deadline after non-timeout failures so direct helper calls stay unaffected', () => {
    expect(() =>
      shortTimeoutService.evaluateExpression('sqrt(2)', undefined, undefined, 'Fraction'),
    ).toThrow(McpError);
    expect(() =>
      shortTimeoutService.evaluateExpression('1 / 0', undefined, undefined, 'Fraction'),
    ).toThrow(McpError);
    expect(() => shortTimeoutService.evaluateExpression('5 kg + 3')).toThrow(McpError);

    const spy = vi.spyOn(performance, 'now');
    checkEvaluationDeadline();
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ['direct evaluation', 'norm([3, 4; 4, 3])'],
    ['map callback re-wrapping', 'map([1, 2], f(x) = norm([3, 4; 4, 3]))'],
    ['filter callback re-wrapping', 'filter([1, 2], f(x) = norm([3, 4; 4, 3]) > 0)'],
  ])(
    'maps %s timeout on both structuredContent and content with contract hint',
    async (_label, expression) => {
      initMathService({
        maxExpressionLength: 4_000,
        evaluationTimeoutMs: 100,
        maxResultLength: 100_000,
      });
      try {
        const result = await withAdvancingClockAsync(150, () =>
          runToolContract(calculateTool, {
            expression,
            numericType: 'Fraction',
          }),
        );
        expect(result.isError).toBe(true);
        const error = (
          result.structuredContent as {
            error?: {
              code: number;
              data?: { reason?: string; recovery?: { hint?: string }; retryable?: boolean };
              message: string;
            };
          }
        ).error;
        expect(error?.code).toBe(JsonRpcErrorCode.Timeout);
        expect(error?.data?.reason).toBe('evaluation_timeout');
        expect(error?.data?.retryable).toBe(false);
        expect(error?.data?.recovery?.hint).toBe(EVALUATION_TIMEOUT_HINT);
        expect(error?.message).not.toContain('Evaluation deadline exceeded');
        const text = textOf(result);
        expect(text).toContain('timed out');
        expect(text).toContain(EVALUATION_TIMEOUT_HINT);
        expect(text).toContain('evaluation_timeout');
        expect(text).not.toContain('Evaluation deadline exceeded');
      } finally {
        initMathService(getServerConfig());
      }
    },
  );
});

describe('matrix-power inverse timeout propagation', () => {
  function setupMatrixPowWithFailingInv(invError: Error) {
    const math = create(all as FactoryFunctionMap);
    const detSpy = vi.fn(() => 0);
    const invSpy = vi.fn(() => {
      throw invError;
    });
    math.import({ inv: invSpy, det: detSpy }, { override: true });
    const signatures = matrixPowerSignatures(math);
    return {
      arrayPow: signatures['Array,number'] as (x: number[][], y: number) => unknown,
      detSpy,
      invSpy,
    };
  }

  it('rethrows a vm timeout error from inv() without calling det()', () => {
    const timeoutErr = Object.assign(new Error('Script execution timed out after 100ms'), {
      code: 'ERR_SCRIPT_EXECUTION_TIMEOUT',
    });
    const { arrayPow, detSpy, invSpy } = setupMatrixPowWithFailingInv(timeoutErr);

    expect(() =>
      arrayPow(
        [
          [1, 2],
          [3, 4],
        ],
        -1,
      ),
    ).toThrow(timeoutErr);
    expect(invSpy).toHaveBeenCalledTimes(1);
    expect(detSpy).not.toHaveBeenCalled();
  });

  it('rethrows an EvaluationTimeoutError from inv() without calling det()', () => {
    const timeoutErr = new EvaluationTimeoutError();
    const { arrayPow, detSpy, invSpy } = setupMatrixPowWithFailingInv(timeoutErr);

    expect(() =>
      arrayPow(
        [
          [1, 2],
          [3, 4],
        ],
        -2,
      ),
    ).toThrow(timeoutErr);
    expect(invSpy).toHaveBeenCalledTimes(1);
    expect(detSpy).not.toHaveBeenCalled();
  });

  it('still falls through to det() for a genuine singular-matrix failure', () => {
    const { arrayPow, detSpy, invSpy } = setupMatrixPowWithFailingInv(
      new Error('Cannot calculate inverse, determinant is zero'),
    );

    expect(() =>
      arrayPow(
        [
          [1, 2],
          [2, 4],
        ],
        -1,
      ),
    ).toThrow(TypeError);
    expect(invSpy).toHaveBeenCalledTimes(1);
    expect(detSpy).toHaveBeenCalledTimes(1);
  });
});
