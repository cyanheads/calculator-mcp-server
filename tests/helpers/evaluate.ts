/**
 * @fileoverview Evaluate an expression through the real MathService, or expect it to
 * fail, for the numericType "Fraction" test files.
 * @module tests/helpers/evaluate
 */

import { McpError } from '@cyanheads/mcp-ts-core/errors';
import type { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect } from 'vitest';
import { getMathService, type MathService } from '@/services/math/math-service.js';
import { markdownText } from './markdown.js';

export type NumericType = 'number' | 'BigNumber' | 'Fraction';

/** The text surface of a tool result, read as a CommonMark client would. */
export function textOf(result: Awaited<ReturnType<typeof runToolContract>>): string {
  return markdownText(
    result.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n'),
  );
}

export function evaluate(
  expression: string,
  numericType: NumericType = 'Fraction',
  scope?: Record<string, number>,
  service: MathService = getMathService(),
) {
  return service.evaluateExpression(expression, scope, undefined, numericType);
}

/** Evaluate expecting a failure; also measure the executing thread's CPU time. */
export function failure(
  expression: string,
  numericType: NumericType = 'Fraction',
  service: MathService = getMathService(),
) {
  const started = process.threadCpuUsage();
  let caught: unknown;
  try {
    evaluate(expression, numericType, undefined, service);
  } catch (err) {
    caught = err;
  }
  const usage = process.threadCpuUsage(started);
  expect(caught, `expected "${expression}" to fail`).toBeInstanceOf(McpError);
  const error = caught as McpError;
  return {
    reason: error.data?.reason,
    message: error.message,
    cpuMs: (usage.user + usage.system) / 1000,
  };
}
