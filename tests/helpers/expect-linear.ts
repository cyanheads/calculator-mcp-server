/** @fileoverview tests/helpers/expect-linear.ts — bound the CPU cost and growth of a synchronous scan. */
import { expect } from 'vitest';

const BASE_SIZE = 5_000;
const SPAN = 64;
/** Characters each measurement covers, so a small input is timed over a batch of calls. */
const MEASURED_CHARACTERS = 16 * BASE_SIZE;
/** Thread CPU milliseconds one call may take at the largest size. */
const LARGEST_CALL_MS = 250;

/** Least thread CPU milliseconds per call of `run`, over `rounds` batches of `calls` calls. */
function cpuMsPerCall(run: () => void, calls: number, rounds = 3): number {
  let least = Number.POSITIVE_INFINITY;
  for (let round = 0; round < rounds; round++) {
    const started = process.threadCpuUsage();
    for (let call = 0; call < calls; call++) run();
    const used = process.threadCpuUsage(started);
    least = Math.min(least, (used.user + used.system) / 1000 / calls);
  }
  return least;
}

/**
 * Time `run` on inputs doubling from {@link BASE_SIZE} to {@link SPAN} times it,
 * timing the base size again beside each larger one. At each size the least
 * growth over three pairs stays under four times the size ratio (below 256
 * across the full span), checked before the next size runs; the largest call
 * stays under {@link LARGEST_CALL_MS} of thread CPU time.
 */
export function expectLinear<T>(make: (size: number) => T, run: (input: T) => void): void {
  const calls = (size: number) => Math.max(1, Math.round(MEASURED_CHARACTERS / size));
  const base = make(BASE_SIZE);
  let largestMs = 0;
  for (let size = 2 * BASE_SIZE; size <= SPAN * BASE_SIZE; size *= 2) {
    const input = make(size);
    let growth = Number.POSITIVE_INFINITY;
    for (let pair = 0; pair < 3; pair++) {
      const baseMs = cpuMsPerCall(() => run(base), calls(BASE_SIZE));
      largestMs = cpuMsPerCall(() => run(input), calls(size));
      growth = Math.min(growth, largestMs / Math.max(baseMs, 1e-6));
    }
    expect(growth, `growth from ${BASE_SIZE} to ${size} characters`).toBeLessThan(
      (4 * size) / BASE_SIZE,
    );
  }
  expect(largestMs).toBeLessThan(LARGEST_CALL_MS);
}
