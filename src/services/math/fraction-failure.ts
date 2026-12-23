/**
 * @fileoverview The failure an exact numericType "Fraction" function raises when it
 * has no Fraction result, and the lookup that reads its reason back off an error.
 * @module services/math/fraction-failure
 */

/** The declared failure reason for a Fraction-mode call that has no Fraction result. */
type FractionFailure = 'fraction_unsupported' | 'undefined_result';

/** Message prefixes that identify each failure, also inside a math.js error that re-wraps the message. */
const FAILURE_PREFIX: Record<FractionFailure, string> = {
  fraction_unsupported: 'No exact Fraction result: ',
  undefined_result: 'Undefined Fraction result: ',
};

/**
 * Thrown when an exact Fraction function's result is not a Fraction: irrational
 * or complex (`fraction_unsupported`), or not defined at all, at a pole of
 * `gamma` or a zero root with a negative degree (`undefined_result`).
 */
export class FractionResultError extends Error {
  constructor(
    readonly reason: FractionFailure,
    detail: string,
  ) {
    super(`${FAILURE_PREFIX[reason]}${detail}`);
    this.name = 'FractionResultError';
  }
}

/**
 * The reason behind a failure raised by an exact Fraction function: from the
 * error itself, or from the message of a math.js error that re-wrapped it —
 * `map`, `forEach`, and `filter` rethrow a callback's error as a new error whose
 * message embeds the original.
 */
export function fractionFailureIn(err: unknown): FractionFailure | undefined {
  if (err instanceof FractionResultError) return err.reason;
  const message = err instanceof Error ? err.message : String(err);
  for (const [reason, prefix] of Object.entries(FAILURE_PREFIX)) {
    if (message.includes(prefix)) return reason as FractionFailure;
  }
  return undefined;
}
