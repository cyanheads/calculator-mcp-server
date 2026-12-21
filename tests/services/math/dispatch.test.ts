/**
 * @fileoverview Arithmetic dispatch and lazy transform errors on both calculate surfaces.
 * @module tests/services/math/dispatch
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { calculateTool } from '@/mcp-server/tools/definitions/calculate.tool.js';
import { initMathService } from '@/services/math/math-service.js';
import { markdownText } from '../../helpers/markdown.js';

beforeAll(() => initMathService(getServerConfig()));

function textOf(output: Awaited<ReturnType<typeof runToolContract>>) {
  return markdownText(
    output.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n'),
  );
}

it.each([
  ['mod(5,0)', '5'],
  ['mod(1,0.1)', '0'],
  ['erf(3)', '0.9999779095030014'],
  ['rightLogShift(3,2)', '0'],
  ['16 >>> 2', '4'],
  ['bitAnd(0,missing)', '0'],
  ['bitOr(-1,missing)', '-1'],
  ['and(false,missing)', 'false'],
  ['or(true,missing)', 'true'],
  ['nullish(1,missing)', '1'],
  ['mod(2^100,7)', '2', 'BigNumber'],
  ['mod(5/2,2)', '1/2', 'Fraction'],
  ['mod(2^100,7)', '2'],
  ['mod(9007199254740991,7)', '3'],
  ['mod(2^53,7)', '4'],
  ['mod(2^100,0.75)', '0.25'],
  ['mod(-2^100,2)', '0'],
  ['2^54 % 7', '1'],
  ['2^100 mod -7', '-5'],
  ['mod(-2^100,7)', '5'],
  ['mod(-2^100,-7)', '-2'],
  ['mod([2^100,2^54],7)', '[2, 1]'],
  ['mod([2^100;2^54],[7,-7])', '[[2, -5], [1, -6]]'],
  ['map([54,100],f(n)=mod(2^n,7))', '[1, 2]'],
] as const)('evaluates %s', async (...[expression, result, numericType]) => {
  const output = await runToolContract(calculateTool, { expression, numericType });
  expect(output.structuredContent).toMatchObject({ result });
  expect(textOf(output)).toContain(result);
});

it.each([
  ['mod(2^100,Infinity)', 'undefined_result'],
  ['mod(transpose([range(1,1e4)]),range(1,1e4))', 'result_too_large'],
])('preserves the error for %s', async (expression, reason) => {
  const output = await runToolContract(calculateTool, { expression });
  expect(output.structuredContent).toMatchObject({ error: { data: { reason } } });
  expect(textOf(output)).toContain(`reason ${reason}`);
});

it.each([
  ['erf(x)', 'erf'],
  ['erf([3])', 'erf'],
  ['rightLogShift(3,2)', 'rightLogShift'],
  ['3 >>> 2', 'rightLogShift'],
  ['[3] >>> 2', 'rightLogShift'],
])('names the unsupported BigNumber operation in %s', async (expression, name) => {
  const output = await runToolContract(calculateTool, {
    expression,
    numericType: 'BigNumber',
    scope: { x: 3 },
  });
  expect(output.structuredContent).toMatchObject({
    error: {
      message: expect.stringContaining(name),
      data: {
        reason: 'type_mismatch',
        recovery: { hint: expect.stringContaining('retry with numericType "number"') },
      },
    },
  });
  expect(textOf(output)).toContain(name);
  expect(textOf(output)).toContain('retry with numericType "number"');
  expect(textOf(output)).toContain('reason type_mismatch');
});

for (const name of ['bitAnd', 'bitOr', 'and', 'or', 'nullish']) {
  it.each(['', '5', 'missing', '1,2,missing', '0,1,2', '-1,2,3,4'])(
    `checks ${name}(%s) before evaluating any operand`,
    async (args) => {
      const expression = `${name}(${args})`;
      const output = await runToolContract(calculateTool, { expression });
      const detail = `${name} requires exactly two operands`;
      expect(output.structuredContent).toMatchObject({
        error: {
          message: expect.stringContaining(detail),
          data: {
            reason: 'evaluation_failed',
            recovery: { hint: expect.stringContaining('count') },
          },
        },
      });
      expect(textOf(output)).toContain(detail);
      expect(textOf(output)).toContain('reason evaluation_failed');
      expect(textOf(output)).toContain('count');
    },
  );
}
