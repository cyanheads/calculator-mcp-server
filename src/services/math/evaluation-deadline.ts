/**
 * @fileoverview Cooperative monotonic evaluation-deadline tracking for synchronous
 * BigInt loops that run inside MathService's timed evaluation window.
 * @module services/math/evaluation-deadline
 */

/** Message of the vm timeout error (`ERR_SCRIPT_EXECUTION_TIMEOUT`), also when re-wrapped. */
const VM_TIMEOUT_ERROR = /Script execution timed out after/;

/** Thrown when a synchronous evaluation passes its configured monotonic deadline. */
export class EvaluationTimeoutError extends Error {
  readonly code = 'ERR_SCRIPT_EXECUTION_TIMEOUT';

  constructor() {
    super('Evaluation deadline exceeded.');
    this.name = 'EvaluationTimeoutError';
  }
}

/**
 * Per-evaluation deadline state. Evaluation is synchronous, so one module-level
 * record serves every math.js instance; {@link beginEvaluationDeadline} arms it
 * and {@link clearEvaluationDeadline} resets it in `finally`.
 */
const state = {
  deadlineMs: Number.POSITIVE_INFINITY,
  timeoutError: undefined as EvaluationTimeoutError | undefined,
};

/** Arm the monotonic evaluation deadline for the next synchronous evaluation. */
export function beginEvaluationDeadline(timeoutMs: number): void {
  state.deadlineMs = Number.isFinite(timeoutMs)
    ? performance.now() + Math.max(0, timeoutMs)
    : Number.POSITIVE_INFINITY;
  state.timeoutError = undefined;
}

/** Clear the active evaluation deadline and any recorded timeout error. */
export function clearEvaluationDeadline(): void {
  state.deadlineMs = Number.POSITIVE_INFINITY;
  state.timeoutError = undefined;
}

/** Throw {@link EvaluationTimeoutError} once the active monotonic deadline has passed. */
export function checkEvaluationDeadline(): void {
  if (state.deadlineMs !== Number.POSITIVE_INFINITY && performance.now() >= state.deadlineMs) {
    const error = new EvaluationTimeoutError();
    state.timeoutError = error;
    throw error;
  }
}

/**
 * Whether `err` is an evaluation timeout: a cooperative {@link EvaluationTimeoutError},
 * a vm `ERR_SCRIPT_EXECUTION_TIMEOUT`, or a math.js callback error (`map`, `forEach`,
 * `filter`) that re-wrapped either one.
 */
export function isEvaluationTimeoutError(err: unknown): boolean {
  if (err instanceof EvaluationTimeoutError) return true;
  if (err instanceof Error && 'code' in err && err.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
    return true;
  }
  const message = err instanceof Error ? err.message : String(err);
  if (state.timeoutError && message.includes(state.timeoutError.message)) return true;
  return VM_TIMEOUT_ERROR.test(message);
}
