/**
 * @fileoverview Calculator response parity through the framework's production rendering path.
 * @module tests/mcp-server/tools/definitions/calculate.contract
 */
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { calculateTool } from '@/mcp-server/tools/definitions/calculate.tool.js';
import { initMathService } from '@/services/math/math-service.js';
import { markdownText } from '../../../helpers/markdown.js';

beforeAll(() => initMathService(getServerConfig()));

type ToolInput = Parameters<typeof runToolContract<typeof calculateTool>>[1];

/** Execute wire-level argument payloads (including coercions, blanks, and invalid types). */
function runWire(input: Record<string, unknown>) {
  return runToolContract(calculateTool, input as ToolInput);
}

/** The text blocks of a result, joined. */
function textOf(result: Awaited<ReturnType<typeof runToolContract>>): string {
  return markdownText(
    result.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n'),
  );
}

/** The declared recovery hint for a reason, read from the tool's own contract. */
function recoveryFor(reason: string): string {
  const entry = calculateTool.errors?.find((e) => e.reason === reason);
  if (!entry) throw new Error(`No contract entry for ${reason}`);
  return entry.recovery;
}

/**
 * Assert a failure's code, reason, and recovery hint on both response surfaces:
 * the contract's hint for the reason, or `hint` where the throw site writes its own.
 */
async function expectWireError(
  input: ToolInput,
  code: JsonRpcErrorCode,
  reason: string,
  hint = recoveryFor(reason),
): Promise<string> {
  const result = await runToolContract(calculateTool, input);
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { code, data: { reason, recovery: { hint } } },
  });
  const text = textOf(result);
  expect(text).toContain(hint);
  expect(text).toContain(`reason ${reason}`);
  return text;
}

describe('calculate response contract', () => {
  it.each([
    { expression: '2 + 3 * 4', operation: 'evaluate', expected: '14' },
    { expression: '2x + 3x', operation: 'simplify', expected: '5 * x' },
    { expression: 'x^2', operation: 'derivative', variable: 'x', expected: '2 * x' },
  ] as const)('renders $operation results on both surfaces', async ({ expected, ...input }) => {
    const result = await runToolContract(calculateTool, input);
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      result: expected,
      expression: input.expression,
      operation: input.operation,
    });
    const text = textOf(result);
    expect(text).toContain(expected);
    expect(text).toContain(input.expression);
    expect(text).toContain(input.operation);
  });

  it.each([
    ['10 m / 2 s', '5 m / s'],
    ['10 m * 1 ly / 1 s', '94607304725808000 m^2 / s'],
    ['5 m/s to knot', '9.719222462203023 knot'],
  ])('simplifies %s to %s on both surfaces (#37)', async (expression, expected) => {
    const result = await runToolContract(calculateTool, { expression });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ result: expected, resultType: 'Unit' });
    expect(textOf(result)).toContain(`Result: ${expected}`);
  });

  it('mirrors domain validation and recovery instructions', async () => {
    const result = await runToolContract(calculateTool, {
      expression: 'x^2',
      operation: 'derivative',
    });
    expect(result.isError).toBe(true);
    const hint = 'Pass the variable parameter (e.g., "x") when operation is "derivative".';
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'derivative_missing_variable', recovery: { hint } },
      },
    });
    expect(result.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'text', text: expect.stringContaining(hint) }),
      ]),
    );
  });

  it.each([
    { input: { expression: "concat('a;b', 'c')" }, expected: '"a;bc"', resultType: 'string' },
    { input: { expression: '"ln("' }, expected: '"ln("', resultType: 'string' },
    {
      input: { expression: 'eigs([1,0;0,2]).values' },
      expected: '[1, 2]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'ln(e)', numericType: 'BigNumber' },
      expected: '1',
      resultType: 'BigNumber',
    },
    {
      input: { expression: 'identity(2)', numericType: 'Fraction' },
      expected: '[[1, 0], [0, 1]]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: '2e5', numericType: 'Fraction' },
      expected: '200000/1',
      resultType: 'Fraction',
    },
    {
      input: { expression: '[1, 2, 3][2]', numericType: 'Fraction' },
      expected: '2/1',
      resultType: 'Fraction',
    },
    {
      input: { expression: 'row([1, 2; 3, 4], 1)', numericType: 'Fraction' },
      expected: '[[1/1, 2/1]]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'count([1, 2, 3])', numericType: 'Fraction' },
      expected: '3',
      resultType: 'number',
    },
    {
      input: { expression: 'mean([1, 2])', numericType: 'Fraction' },
      expected: '3/2',
      resultType: 'Fraction',
    },
    {
      input: { expression: 'sum([1, 2; 3, 4], 1)', numericType: 'Fraction' },
      expected: '[4/1, 6/1]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'max([1, 2; 3, 4], 2)', numericType: 'Fraction' },
      expected: '[2/1, 4/1]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'min([1, 2; 3, 4], 1)', numericType: 'Fraction' },
      expected: '[1/1, 2/1]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'mean([1, 2; 4, 7], 1)', numericType: 'Fraction' },
      expected: '[5/2, 9/2]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'variance([1, 2; 3, 4], 1)', numericType: 'Fraction' },
      expected: '[2/1, 2/1]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'cumsum([1, 2; 3, 4], 1)', numericType: 'Fraction' },
      expected: '[[1/1, 2/1], [4/1, 6/1]]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'concat([1, 2], [3, 4], 1)', numericType: 'Fraction' },
      expected: '[1/1, 2/1, 3/1, 4/1]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'sum([1, 2, 3])', numericType: 'Fraction' },
      expected: '6/1',
      resultType: 'Fraction',
    },
    {
      input: { expression: '10!', numericType: 'Fraction' },
      expected: '3628800/1',
      resultType: 'Fraction',
    },
    {
      input: { expression: 'sqrt(9/4)', numericType: 'Fraction' },
      expected: '3/2',
      resultType: 'Fraction',
    },
    {
      input: { expression: 'std([1, 2; 3, 6; 5, 10], 1)', numericType: 'Fraction' },
      expected: '[2/1, 4/1]',
      resultType: 'DenseMatrix',
    },
    {
      input: { expression: 'sum([1, 2; 3, 4], 1)' },
      expected: '[4, 6]',
      resultType: 'DenseMatrix',
    },
  ] as const)(
    'renders $input.expression on both surfaces',
    async ({ input, expected, resultType }) => {
      const result = await runToolContract(calculateTool, input);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ result: expected, resultType });
      const text = textOf(result);
      expect(text).toContain(`Result: ${expected}`);
      expect(text).toContain(`Type: ${resultType}`);
    },
  );

  describe('structuredContent for Markdown-active values (#26)', () => {
    it.each([
      [{ expression: '"a`b"' }, { result: '"a`b"', resultType: 'string' }],
      [
        { expression: '"[click](https://example.com)"' },
        { result: '"[click](https://example.com)"', resultType: 'string' },
      ],
      [
        { expression: '"<script>alert(1)</script>"' },
        { result: '"<script>alert(1)</script>"', resultType: 'string' },
      ],
      [
        { expression: '["<b>x</b>", "[l](u)"]' },
        { result: '["<b>x</b>", "[l](u)"]', resultType: 'DenseMatrix' },
      ],
      [{ expression: '{a: "<i>"}' }, { result: '{"a": "<i>"}', resultType: 'Object' }],
      [
        { expression: '1 + 1', scope: { '<img src=x>': 1, 'a`b': 2 } },
        { result: '2', resultType: 'number', scopeVars: ['<img src=x>', 'a`b'] },
      ],
      [
        { expression: 'sparse([1, 0; 0, 1])' },
        {
          result: 'Sparse Matrix [2 x 2] density: 0.5\n\n    (0, 0) ==> 1\n    (1, 1) ==> 1',
          resultType: 'SparseMatrix',
        },
      ],
      [
        { expression: 'x^2 * y', operation: 'derivative', variable: 'x', scope: { y: 3 } },
        { result: '2 * y * x', resultType: 'string' },
      ],
    ] as const)('keeps %o structured values literal', async (input, fields) => {
      const result = await runToolContract(calculateTool, input as ToolInput);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({
        operation: 'evaluate',
        expression: input.expression,
        ...fields,
        ...('operation' in input ? { operation: input.operation } : {}),
      });
    });

    it.each([
      ['"a`b"', '"a`b"'],
      ['"[click](https://example.com)"', '"[click](https://example.com)"'],
      ['"<script>alert(1)</script>"', '"<script>alert(1)</script>"'],
      ['["<b>x</b>", "[l](u)"]', '["<b>x</b>", "[l](u)"]'],
      ['{a: "<i>"}', '{"a": "<i>"}'],
      [
        'sparse([1, 0; 0, 1])',
        'Sparse Matrix [2 x 2] density: 0.5\n\n    (0, 0) ==> 1\n    (1, 1) ==> 1',
      ],
      ['"a\nb"', '"a\\nb"'],
    ])('renders %s literally through CommonMark on the wire', async (expression, expected) => {
      const result = await runToolContract(calculateTool, { expression });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ result: expected, expression });
      const text = textOf(result);
      expect(text).toContain(`Expression: ${expression}\nOperation:`);
      expect(text).toContain(`\nResult: ${expected}\nType:`);
    });

    it('renders each scope key literally through CommonMark', async () => {
      const result = await runToolContract(calculateTool, {
        expression: '1 + 1',
        scope: { '<img src=x>': 1, 'a`b': 2 },
      });
      expect(textOf(result)).toContain('Scope variables: <img src=x>, a`b\n');
    });

    it('leaves scope and precision lines out of derivative output', async () => {
      const result = await runToolContract(calculateTool, {
        expression: 'x^2 * y',
        operation: 'derivative',
        variable: 'x',
        scope: { y: 3 },
        precision: 4,
      });
      const text = textOf(result);
      expect(text).toContain('Result: 2 * y * x');
      expect(text).not.toContain('Scope variables');
      expect(text).not.toContain('Precision');
    });
  });

  it('lists only the caller-supplied scope keys on both surfaces', async () => {
    const scope = { x: 1 };
    const result = await runToolContract(calculateTool, { expression: '(y = 2) + x', scope });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ result: '3', scopeVars: ['x'] });
    expect(textOf(result)).toContain('Scope variables: x\n');
    expect(scope).toEqual({ x: 1 });
  });

  it('keeps an assignment into config() from reaching a later call on both surfaces', async () => {
    const write = await runToolContract(calculateTool, {
      expression: '[c = config(), c.leaked = 7][2]',
    });
    expect(write.structuredContent).toMatchObject({ result: '7' });
    const read = await runToolContract(calculateTool, { expression: 'config()' });
    expect(read.isError).not.toBe(true);
    expect(read.structuredContent).toMatchObject({ resultType: 'Object' });
    const { result } = read.structuredContent as { result: string };
    expect(result).toContain('"relTol": 1e-12');
    expect(result).not.toContain('leaked');
    expect(textOf(read)).not.toContain('leaked');
  });

  describe('declared failure reasons on the wire', () => {
    it.each([
      ['floor(number(2^50 + 0.25) * number(3))', 'floor((2^50 + 0.25) * 3)', '3377699720527872/1'],
      ['ceil(number(2^50 + 0.25) * number(3))', 'ceil((2^50 + 0.25) * 3)', '3377699720527873/1'],
    ])('keeps rational inputs exact when retrying %s', async (expression, retry, expected) => {
      const numericType = 'Fraction';
      const guidance = 'remove number(...)';
      const response = await runToolContract(calculateTool, { expression, numericType });
      expect(response.structuredContent).toMatchObject({
        error: {
          message: expect.stringContaining('float step'),
          data: {
            reason: 'fraction_unsupported',
            recovery: { hint: expect.stringContaining(guidance) },
          },
        },
      });
      expect(textOf(response)).toContain(guidance);
      const exact = await runToolContract(calculateTool, { expression: retry, numericType });
      expect(exact.structuredContent).toMatchObject({ result: expected });
      expect(textOf(exact)).toContain(`Result: ${expected}`);
    });

    it.each([
      {
        input: { expression: 'derivative("0.2*x + 5", "x")' },
        reason: 'operation_as_function',
        detail: 'operation: "derivative"',
        hint: 'Send its first argument as expression and its second as variable, with operation: "derivative".',
      },
      {
        input: { expression: 'simplify("2*x")', operation: 'derivative', variable: 'x' },
        reason: 'operation_as_function',
        detail: '"simplify"',
        hint: 'Send its argument as expression, with operation: "simplify".',
      },
      { input: { expression: '5 kg + 3' }, reason: 'type_mismatch', detail: 'addScalar' },
      { input: { expression: '2^(3 m)' }, reason: 'type_mismatch', detail: 'pow' },
      {
        input: { expression: 'factorial(-1)' },
        reason: 'evaluation_failed',
        detail: 'non-negative',
      },
      { input: { expression: 'det([1,2,3])' }, reason: 'evaluation_failed', detail: 'square' },
      { input: { expression: 'foo(5)' }, reason: 'parse_failed', detail: 'Undefined function foo' },
      {
        input: { expression: '1 / 0', numericType: 'BigNumber' },
        reason: 'undefined_result',
        detail: 'non-finite',
        // The contract hint retries with BigNumber, the mode already selected.
        hint: 'Division by zero, 0/0, and log(0) are undefined in every numericType, so fix the expression. Under numericType "BigNumber" an overflow has passed a decimal exponent of 9e15, so compute the logarithm of the value instead; an inverse trig or hyperbolic function outside its real domain (asin(2), acosh(0.5)) is NaN here, while numericType "number" returns its complex value.',
      },
      {
        input: { expression: '1 / 0', numericType: 'Fraction' },
        reason: 'undefined_result',
        detail: 'non-finite',
      },
      {
        input: { expression: '{a: [1 kg / 0]}' },
        reason: 'undefined_result',
        detail: 'non-finite',
      },
      { input: { expression: '171!' }, reason: 'undefined_result', detail: 'overflowed' },
      {
        input: { expression: 'log2(8)', numericType: 'Fraction' },
        reason: 'fraction_unsupported',
        detail: 'calls a function Fraction mode cannot compute',
      },
      {
        input: { expression: 'sqrt(2)', numericType: 'Fraction' },
        reason: 'fraction_unsupported',
        detail: 'no exact rational value',
      },
      {
        input: { expression: '(1/2)!', numericType: 'Fraction' },
        reason: 'fraction_unsupported',
        detail: 'no exact rational value',
      },
      {
        input: { expression: 'gamma(0)', numericType: 'Fraction' },
        reason: 'undefined_result',
        detail: 'non-finite',
      },
      {
        input: { expression: 'combinations(3, 5)', numericType: 'Fraction' },
        reason: 'evaluation_failed',
        detail: 'k must be less than or equal to n',
      },
      {
        input: { expression: '300000!', numericType: 'Fraction' },
        reason: 'result_too_large',
        detail: 'factorial() would build 1,512,852 characters',
      },
      {
        input: { expression: 'pi', numericType: 'Fraction' },
        reason: 'fraction_unsupported',
        detail: 'rounded 64-bit float',
      },
      {
        input: { expression: 'sin(pi)', numericType: 'Fraction' },
        reason: 'fraction_unsupported',
        detail: 'rounded 64-bit float',
      },
      {
        input: { expression: '2^(1/2)', numericType: 'Fraction' },
        reason: 'fraction_unsupported',
        detail: 'no exact rational value',
      },
      {
        input: { expression: '[[1, 2], [3, pi]]', numericType: 'Fraction' },
        reason: 'fraction_unsupported',
        detail: 'rounded 64-bit float',
      },
      {
        input: { expression: 'pi * 2/3', numericType: 'Fraction' },
        reason: 'fraction_unsupported',
        detail: 'rounded 64-bit float',
      },
      {
        input: { expression: '[1, 2, 3][3/2]', numericType: 'Fraction' },
        reason: 'evaluation_failed',
        detail: 'needs whole-number indexes',
      },
      {
        input: { expression: 'sum([1, 2; 3, 4], 1/2)', numericType: 'Fraction' },
        reason: 'evaluation_failed',
        detail: 'sum() needs whole-number dimensions; got 1/2.',
      },
      {
        input: { expression: 'median([1, 2; 3, 4], 1)', numericType: 'Fraction' },
        reason: 'evaluation_failed',
        detail: 'median(A, dim) is not yet supported',
      },
      {
        input: { expression: 'prod([1, 2; 3, 4], 1)', numericType: 'Fraction' },
        reason: 'evaluation_failed',
        detail: 'prod(A, dim) is not yet supported',
      },
      {
        input: { expression: 'std([1, 2; 3, 4], 1)', numericType: 'Fraction' },
        reason: 'fraction_unsupported',
        detail: 'calls a function Fraction mode cannot compute',
      },
      {
        input: { expression: 'help("sin")' },
        reason: 'disallowed_result_type',
        detail: 'calculator://help',
      },
      { input: { expression: 'help(sin)' }, reason: 'disallowed_result_type', detail: 'help()' },
      {
        input: { expression: `'"' ; 1+1` },
        reason: 'multiple_expressions',
        detail: 'Multiple expressions',
      },
      { input: { expression: '   ' }, reason: 'empty_expression', detail: 'cannot be empty' },
      {
        input: { expression: '1+'.repeat(2001) },
        reason: 'expression_too_long',
        detail: 'exceeds maximum length of 4000',
      },
      {
        input: { expression: 'x', scope: { constructor: 0 } },
        reason: 'reserved_scope_key',
        detail: 'Scope key "constructor"',
      },
      { input: { expression: 'range(1, 1/0)' }, reason: 'result_too_large', detail: 'range()' },
      { input: { expression: 'zeros(33334)' }, reason: 'result_too_large', detail: '100000' },
    ] as Array<{ input: ToolInput; reason: string; detail: string; hint?: string }>)(
      '$reason for $input.expression',
      async ({ input, reason, detail, hint }) => {
        const text = await expectWireError(input, JsonRpcErrorCode.ValidationError, reason, hint);
        expect(text).toContain(detail);
      },
    );

    it('evaluation_failed with a symbolic hint for a function with no derivative rule', async () => {
      const result = await runToolContract(calculateTool, {
        expression: 'floor(x)',
        operation: 'derivative',
        variable: 'x',
      });
      expect(result.isError).toBe(true);
      const hint =
        '"floor" has no symbolic derivative rule — rewrite the expression without it, or evaluate it numerically with operation "evaluate", passing values for its variables (such as x) through scope.';
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.ValidationError,
          data: { reason: 'evaluation_failed', recovery: { hint } },
        },
      });
      const text = textOf(result);
      expect(text).toContain('no rule for the function "floor"');
      expect(text).toContain(hint);
      expect(text).toContain('reason evaluation_failed');
    });

    it.each([
      {
        expression: '5 min to s',
        detail: '"min" is a function, not the unit "minute"',
        hint: 'write minute',
      },
      {
        expression: '(f(x) = x^2)(3)',
        detail: 'a function was used as a value',
        hint: 'parentheses',
      },
    ])(
      'type_mismatch with a function-as-value hint for $expression',
      async ({ expression, detail, hint }) => {
        const result = await runToolContract(calculateTool, { expression });
        expect(result.isError).toBe(true);
        const error = (
          result.structuredContent as {
            error: { message: string; data: { reason: string; recovery: { hint: string } } };
          }
        ).error;
        expect(error.data.reason).toBe('type_mismatch');
        expect(error.message).toContain(detail);
        expect(error.data.recovery.hint).toContain(hint);
        expect(error.data.recovery.hint).not.toBe(recoveryFor('type_mismatch'));
        const text = textOf(result);
        expect(text).toContain(detail);
        expect(text).toContain(error.data.recovery.hint);
        expect(text).toContain('reason type_mismatch');
      },
    );

    it('evaluation_timeout for an expression past the timeout', async () => {
      initMathService({ ...getServerConfig(), evaluationTimeoutMs: 1 });
      try {
        const text = await expectWireError(
          { expression: 'sum(map(range(1, 1e6), x^2))' },
          JsonRpcErrorCode.Timeout,
          'evaluation_timeout',
        );
        expect(text).toContain('timed out');
      } finally {
        initMathService(getServerConfig());
      }
    });
  });

  describe('wire-level input transformations and validation (#85)', () => {
    it.each([
      {
        label: 'evaluate with precision: ""',
        input: { expression: '1/3', precision: '' },
        structured: {
          result: '0.3333333333333333',
          resultType: 'number',
          expression: '1/3',
          operation: 'evaluate',
        },
        precisionLine: 'Precision: full',
      },
      {
        label: 'evaluate with precision: null',
        input: { expression: '1/3', precision: null },
        structured: {
          result: '0.3333333333333333',
          resultType: 'number',
          expression: '1/3',
          operation: 'evaluate',
        },
        precisionLine: 'Precision: full',
      },
      {
        label: 'evaluate with precision omitted',
        input: { expression: '1/3' },
        structured: {
          result: '0.3333333333333333',
          resultType: 'number',
          expression: '1/3',
          operation: 'evaluate',
        },
        precisionLine: 'Precision: full',
      },
      {
        label: 'simplify with precision: ""',
        input: { expression: '2x + 3x', operation: 'simplify', precision: '' },
        structured: {
          result: '5 * x',
          resultType: 'string',
          expression: '2x + 3x',
          operation: 'simplify',
          unchanged: false,
        },
        precisionLine: null,
      },
      {
        label: 'simplify with precision: null',
        input: { expression: '2x + 3x', operation: 'simplify', precision: null },
        structured: {
          result: '5 * x',
          resultType: 'string',
          expression: '2x + 3x',
          operation: 'simplify',
          unchanged: false,
        },
        precisionLine: null,
      },
      {
        label: 'simplify with precision omitted',
        input: { expression: '2x + 3x', operation: 'simplify' },
        structured: {
          result: '5 * x',
          resultType: 'string',
          expression: '2x + 3x',
          operation: 'simplify',
          unchanged: false,
        },
        precisionLine: null,
      },
      {
        label: 'derivative with precision: ""',
        input: { expression: 'x^2', operation: 'derivative', variable: 'x', precision: '' },
        structured: {
          result: '2 * x',
          resultType: 'string',
          expression: 'x^2',
          operation: 'derivative',
        },
        precisionLine: null,
      },
      {
        label: 'derivative with precision: null',
        input: { expression: 'x^2', operation: 'derivative', variable: 'x', precision: null },
        structured: {
          result: '2 * x',
          resultType: 'string',
          expression: 'x^2',
          operation: 'derivative',
        },
        precisionLine: null,
      },
      {
        label: 'derivative with precision omitted',
        input: { expression: 'x^2', operation: 'derivative', variable: 'x' },
        structured: {
          result: '2 * x',
          resultType: 'string',
          expression: 'x^2',
          operation: 'derivative',
        },
        precisionLine: null,
      },
      {
        label: 'evaluate with variable: ""',
        input: { expression: '2 + 2', variable: '' },
        structured: {
          result: '4',
          resultType: 'number',
          expression: '2 + 2',
          operation: 'evaluate',
        },
        precisionLine: 'Precision: full',
      },
      {
        label: 'evaluate with variable: null',
        input: { expression: '2 + 2', variable: null },
        structured: {
          result: '4',
          resultType: 'number',
          expression: '2 + 2',
          operation: 'evaluate',
        },
        precisionLine: 'Precision: full',
      },
      {
        label: 'evaluate with variable omitted',
        input: { expression: '2 + 2' },
        structured: {
          result: '4',
          resultType: 'number',
          expression: '2 + 2',
          operation: 'evaluate',
        },
        precisionLine: 'Precision: full',
      },
      {
        label: 'simplify with variable: ""',
        input: { expression: '2x + 3x', operation: 'simplify', variable: '' },
        structured: {
          result: '5 * x',
          resultType: 'string',
          expression: '2x + 3x',
          operation: 'simplify',
          unchanged: false,
        },
        precisionLine: null,
      },
      {
        label: 'simplify with variable: null',
        input: { expression: '2x + 3x', operation: 'simplify', variable: null },
        structured: {
          result: '5 * x',
          resultType: 'string',
          expression: '2x + 3x',
          operation: 'simplify',
          unchanged: false,
        },
        precisionLine: null,
      },
      {
        label: 'simplify with variable omitted',
        input: { expression: '2x + 3x', operation: 'simplify' },
        structured: {
          result: '5 * x',
          resultType: 'string',
          expression: '2x + 3x',
          operation: 'simplify',
          unchanged: false,
        },
        precisionLine: null,
      },
    ])(
      'accepts absent/blank/null optional fields on $label',
      async ({ input, structured, precisionLine }) => {
        const result = await runWire(input);
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual(structured);
        expect(result.structuredContent).not.toHaveProperty('precisionUsed');
        const text = textOf(result);
        expect(text).toContain(`Result: ${structured.result}`);
        if (precisionLine) {
          expect(text).toContain(precisionLine);
        } else {
          expect(text).not.toContain('Precision:');
        }
      },
    );

    it.each([
      {
        label: 'variable: ""',
        input: { expression: 'x^2', operation: 'derivative', variable: '' },
      },
      {
        label: 'variable: null',
        input: { expression: 'x^2', operation: 'derivative', variable: null },
      },
      { label: 'variable omitted', input: { expression: 'x^2', operation: 'derivative' } },
    ])(
      'fails derivative with derivative_missing_variable (-32007) for $label',
      async ({ input }) => {
        const hint = recoveryFor('derivative_missing_variable');
        const result = await runWire(input);
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: JsonRpcErrorCode.ValidationError,
            data: { reason: 'derivative_missing_variable', recovery: { hint } },
          },
        });
        const text = textOf(result);
        expect(text).toContain(hint);
        expect(text).toContain('reason derivative_missing_variable');
      },
    );

    it.each([
      {
        label: 'padded variable on derivative (" x ")',
        input: { expression: 'x^2', operation: 'derivative', variable: ' x ' },
        expected: '2 * x',
      },
      {
        label: 'padded underscore variable on derivative (" _a1 ")',
        input: { expression: '_a1^2', operation: 'derivative', variable: ' _a1 ' },
        expected: '2 * _a1',
      },
      {
        label: 'padded variable on evaluate (" x ")',
        input: { expression: '2 + 2', variable: ' x ' },
        expected: '4',
      },
      {
        label: 'padded variable on simplify (" x ")',
        input: { expression: '2x + 3x', operation: 'simplify', variable: ' x ' },
        expected: '5 * x',
      },
    ])('trims $label via padded_string', async ({ input, expected }) => {
      const result = await runWire(input);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ result: expected });
      expect(textOf(result)).toContain(`Result: ${expected}`);
    });

    it.each([
      {
        label: 'operation case/padding (" EVALUATE ")',
        input: { expression: '2 + 2', operation: ' EVALUATE ' },
        structured: { result: '4', resultType: 'number', operation: 'evaluate' },
      },
      {
        label: 'operation mixed case ("Simplify")',
        input: { expression: '2x + 3x', operation: 'Simplify' },
        structured: {
          result: '5 * x',
          resultType: 'string',
          operation: 'simplify',
          unchanged: false,
        },
      },
      {
        label: 'operation uppercase ("DERIVATIVE") with padded variable and blank precision',
        input: { expression: 'x^2', operation: 'DERIVATIVE', variable: ' x ', precision: '' },
        structured: { result: '2 * x', resultType: 'string', operation: 'derivative' },
      },
      {
        label: 'operation blank ("") defaults to evaluate',
        input: { expression: '2 + 2', operation: '' },
        structured: { result: '4', resultType: 'number', operation: 'evaluate' },
      },
      {
        label: 'operation null defaults to evaluate',
        input: { expression: '2 + 2', operation: null },
        structured: { result: '4', resultType: 'number', operation: 'evaluate' },
      },
      {
        label: 'numericType lowercase ("fraction")',
        input: { expression: '0.1 + 0.2', numericType: 'fraction' },
        structured: { result: '3/10', resultType: 'Fraction', operation: 'evaluate' },
      },
      {
        label: 'numericType uppercase/padded (" BIGNUMBER ")',
        input: { expression: '2 + 2', numericType: ' BIGNUMBER ' },
        structured: { result: '4', resultType: 'BigNumber', operation: 'evaluate' },
      },
      {
        label: 'numericType blank ("") defaults to number',
        input: { expression: '2 + 2', numericType: '' },
        structured: { result: '4', resultType: 'number', operation: 'evaluate' },
      },
      {
        label: 'numericType null defaults to number',
        input: { expression: '2 + 2', numericType: null },
        structured: { result: '4', resultType: 'number', operation: 'evaluate' },
      },
      {
        label: 'scope blank ("") ignored',
        input: { expression: '2 + 2', scope: '' },
        structured: { result: '4', resultType: 'number', operation: 'evaluate' },
      },
      {
        label: 'scope null ignored',
        input: { expression: '2 + 2', scope: null },
        structured: { result: '4', resultType: 'number', operation: 'evaluate' },
      },
      {
        label: 'scope JSON-stringified object',
        input: { expression: 'x + 1', scope: '{"x":5}' },
        structured: { result: '6', resultType: 'number', operation: 'evaluate', scopeVars: ['x'] },
      },
      {
        label: 'scope with numeric string value',
        input: { expression: 'x + 1', scope: { x: '5' } },
        structured: { result: '6', resultType: 'number', operation: 'evaluate', scopeVars: ['x'] },
      },
      {
        label: 'expression sent as safe integer',
        input: { expression: 42 },
        structured: { result: '42', resultType: 'number', expression: '42', operation: 'evaluate' },
      },
      {
        label: 'numeric precision: 6',
        input: { expression: '1/3', precision: 6 },
        structured: {
          result: '0.333333',
          resultType: 'number',
          operation: 'evaluate',
          precisionUsed: 6,
        },
      },
    ])('preserves existing wire transformation: $label', async ({ input, structured }) => {
      const result = await runWire(input);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject(structured);
      expect(textOf(result)).toContain(`Result: ${structured.result}`);
    });

    it.each([
      {
        label: 'whitespace-only variable ("   ") on evaluate',
        input: { expression: '2 + 2', variable: '   ' },
        detail: 'Variable name must be alphanumeric',
      },
      {
        label: 'whitespace-only variable ("   ") on derivative',
        input: { expression: 'x^2', operation: 'derivative', variable: '   ' },
        detail: 'Variable name must be alphanumeric',
      },
      {
        label: 'whitespace-only variable ("   ") on simplify',
        input: { expression: '2x + 3x', operation: 'simplify', variable: '   ' },
        detail: 'Variable name must be alphanumeric',
      },
      {
        label: 'leading-digit variable ("1x") on evaluate',
        input: { expression: '2 + 2', variable: '1x' },
        detail: 'Variable name must be alphanumeric',
      },
      {
        label: 'leading-digit variable ("1x") on derivative',
        input: { expression: 'x^2', operation: 'derivative', variable: '1x' },
        detail: 'Variable name must be alphanumeric',
      },
    ])('rejects invalid variable ($label) with -32602', async ({ input, detail }) => {
      const result = await runWire(input);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.InvalidParams,
          message: expect.stringContaining(detail),
          data: { reason: 'invalid_arguments' },
        },
      });
      const text = textOf(result);
      expect(text).toContain(detail);
      expect(text).toContain('reason invalid_arguments');
    });

    it.each([
      {
        label: 'precision: "6" on evaluate',
        input: { expression: '1/3', precision: '6' },
        structured: {
          result: '0.333333',
          resultType: 'number',
          expression: '1/3',
          operation: 'evaluate',
          precisionUsed: 6,
        },
        precisionLine: 'Precision: 6',
      },
      {
        label: 'padded precision: " 6 " on evaluate',
        input: { expression: '1/3', precision: ' 6 ' },
        structured: {
          result: '0.333333',
          resultType: 'number',
          expression: '1/3',
          operation: 'evaluate',
          precisionUsed: 6,
        },
        precisionLine: 'Precision: 6',
      },
      {
        label: 'lower bound precision: "1" on evaluate',
        input: { expression: '1/3', precision: '1' },
        structured: {
          result: '0.3',
          resultType: 'number',
          expression: '1/3',
          operation: 'evaluate',
          precisionUsed: 1,
        },
        precisionLine: 'Precision: 1',
      },
      {
        label: 'upper bound precision: "16" on evaluate',
        input: { expression: '1/3', precision: '16' },
        structured: {
          result: '0.3333333333333333',
          resultType: 'number',
          expression: '1/3',
          operation: 'evaluate',
          precisionUsed: 16,
        },
        precisionLine: 'Precision: 16',
      },
      {
        label: 'precision: "16" under BigNumber',
        input: { expression: '10000!/9999!', numericType: 'BigNumber', precision: '16' },
        structured: {
          result: '10000',
          resultType: 'BigNumber',
          expression: '10000!/9999!',
          operation: 'evaluate',
          precisionUsed: 16,
        },
        precisionLine: 'Precision: 16',
      },
      {
        label: 'precision: "6" under Fraction',
        input: { expression: '1/3', numericType: 'Fraction', precision: '6' },
        structured: {
          result: '1/3',
          resultType: 'Fraction',
          expression: '1/3',
          operation: 'evaluate',
          precisionUsed: 6,
        },
        precisionLine: 'Precision: 6',
      },
      {
        label: 'precision: "6" on simplify (precisionUsed omitted)',
        input: { expression: '2x + 3x', operation: 'simplify', precision: '6' },
        structured: {
          result: '5 * x',
          resultType: 'string',
          expression: '2x + 3x',
          operation: 'simplify',
          unchanged: false,
        },
        precisionLine: null,
      },
      {
        label: 'precision: "6" on derivative (precisionUsed omitted)',
        input: { expression: 'x^2', operation: 'derivative', variable: 'x', precision: '6' },
        structured: {
          result: '2 * x',
          resultType: 'string',
          expression: 'x^2',
          operation: 'derivative',
        },
        precisionLine: null,
      },
    ])(
      'coerces numeric-string $label on both surfaces (#85)',
      async ({ input, structured, precisionLine }) => {
        const result = await runWire(input);
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual(structured);
        const text = textOf(result);
        expect(text).toContain(`Result: ${structured.result}`);
        if (precisionLine) {
          expect(text).toContain(precisionLine);
        } else {
          expect(result.structuredContent).not.toHaveProperty('precisionUsed');
          expect(text).not.toContain('Precision:');
        }
      },
    );

    it.each([
      {
        label: 'non-numeric string "abc"',
        precision: 'abc',
        detail: 'expected number, received string',
        hint: 'Send precision as a number, not a string.',
      },
      {
        label: 'whitespace-only string "   "',
        precision: '   ',
        detail: 'expected number, received string',
        hint: 'Send precision as a number, not a string.',
      },
      {
        label: 'fractional string "6.5"',
        precision: '6.5',
        detail: 'expected number, received string',
        hint: 'Send precision as a number, not a string.',
      },
      {
        label: 'leading-zero string "06"',
        precision: '06',
        detail: 'expected number, received string',
        hint: 'Send precision as a number, not a string.',
      },
      {
        label: 'scientific-notation string "1e1"',
        precision: '1e1',
        detail: 'expected number, received string',
        hint: 'Send precision as a number, not a string.',
      },
      {
        label: 'plus-prefixed string "+6"',
        precision: '+6',
        detail: 'expected number, received string',
        hint: 'Send precision as a number, not a string.',
      },
      {
        label: 'trailing-zero float string "1.0"',
        precision: '1.0',
        detail: 'expected number, received string',
        hint: 'Send precision as a number, not a string.',
      },
      {
        label: 'negative-zero string "-0"',
        precision: '-0',
        detail: 'expected number, received string',
        hint: 'Send precision as a number, not a string.',
      },
      {
        label: 'boolean string "true"',
        precision: 'true',
        detail: 'expected number, received string',
        hint: 'Send precision as a number, not a string.',
      },
      {
        label: 'boolean true',
        precision: true,
        detail: 'expected number, received boolean',
        hint: 'Send precision as a number, not a boolean.',
      },
      {
        label: 'boolean false',
        precision: false,
        detail: 'expected number, received boolean',
        hint: 'Send precision as a number, not a boolean.',
      },
      {
        label: 'fractional number 6.5',
        precision: 6.5,
        detail: 'expected int, received number',
        hint: 'Send precision as an integer, not a fractional number.',
      },
      {
        label: 'below-min string "0"',
        precision: '0',
        detail: 'Too small: expected number to be >=1',
        hint: undefined,
      },
      {
        label: 'above-max string "17"',
        precision: '17',
        detail: 'Too big: expected number to be <=16',
        hint: undefined,
      },
      {
        label: 'negative string "-1"',
        precision: '-1',
        detail: 'Too small: expected number to be >=1',
        hint: undefined,
      },
      {
        label: 'below-min number 0',
        precision: 0,
        detail: 'Too small: expected number to be >=1',
        hint: undefined,
      },
      {
        label: 'above-max number 17',
        precision: 17,
        detail: 'Too big: expected number to be <=16',
        hint: undefined,
      },
    ])(
      'rejects invalid precision ($label) with -32602 and expected diagnostics',
      async ({ precision, detail, hint }) => {
        const result = await runWire({ expression: '1/3', precision });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: JsonRpcErrorCode.InvalidParams,
            message: expect.stringContaining(detail),
            data: {
              reason: 'invalid_arguments',
              ...(hint ? { recovery: { hint } } : {}),
            },
          },
        });
        const text = textOf(result);
        expect(text).toContain(detail);
        expect(text).toContain('reason invalid_arguments');
        if (hint) {
          expect(text).toContain(hint);
        }
      },
    );

    it.each([
      { label: 'evaluate', input: { expression: '2 + 2', variable: 1 } },
      { label: 'derivative', input: { expression: 'x^2', operation: 'derivative', variable: 1 } },
    ])(
      'rejects non-string variable: 1 on $label with -32602 and recovery hint',
      async ({ input }) => {
        const hint = 'Send variable as a string, not a number.';
        const result = await runWire(input);
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: JsonRpcErrorCode.InvalidParams,
            message: expect.stringContaining('expected string, received number'),
            data: { reason: 'invalid_arguments', recovery: { hint } },
          },
        });
        const text = textOf(result);
        expect(text).toContain('expected string, received number');
        expect(text).toContain(hint);
        expect(text).toContain('reason invalid_arguments');
      },
    );

    it.each([
      {
        label: 'precision: "6" + numericType: "bignumber" + operation: " EVALUATE " + variable: ""',
        input: {
          expression: '1/3',
          precision: '6',
          numericType: 'bignumber',
          operation: ' EVALUATE ',
          variable: '',
        },
        structured: {
          result: '0.333333',
          resultType: 'BigNumber',
          expression: '1/3',
          operation: 'evaluate',
          precisionUsed: 6,
        },
        expectedLines: ['Result: 0.333333', 'Type: BigNumber', 'Precision: 6'],
      },
      {
        label: 'precision: "6" + stringified scope',
        input: { expression: '1/3', precision: '6', scope: '{"a":1}' },
        structured: {
          result: '0.333333',
          resultType: 'number',
          expression: '1/3',
          operation: 'evaluate',
          scopeVars: ['a'],
          precisionUsed: 6,
        },
        expectedLines: ['Result: 0.333333', 'Scope variables: a', 'Precision: 6'],
      },
      {
        label: 'precision: "6" + numericType: "fraction" + variable: ""',
        input: { expression: '1/3', precision: '6', numericType: 'fraction', variable: '' },
        structured: {
          result: '1/3',
          resultType: 'Fraction',
          expression: '1/3',
          operation: 'evaluate',
          precisionUsed: 6,
        },
        expectedLines: ['Result: 1/3', 'Type: Fraction', 'Precision: 6'],
      },
      {
        label:
          'padded precision + string scope value + padded operation + uppercase numericType + null variable',
        input: {
          expression: 'a / 3',
          precision: ' 4 ',
          scope: { a: '1' },
          operation: ' evaluate ',
          numericType: 'NUMBER',
          variable: null,
        },
        structured: {
          result: '0.3333',
          resultType: 'number',
          expression: 'a / 3',
          operation: 'evaluate',
          scopeVars: ['a'],
          precisionUsed: 4,
        },
        expectedLines: ['Result: 0.3333', 'Scope variables: a', 'Precision: 4'],
      },
      {
        label: 'uppercase DERIVATIVE + padded variable + string precision',
        input: { expression: 'x^3', operation: 'DERIVATIVE', variable: ' x ', precision: '6' },
        structured: {
          result: '3 * x ^ 2',
          resultType: 'string',
          expression: 'x^3',
          operation: 'derivative',
        },
        expectedLines: ['Result: 3 * x ^ 2'],
      },
      {
        label: 'padded Simplify + blank variable + string precision + blank numericType',
        input: {
          expression: '2x + 3x',
          operation: ' Simplify ',
          variable: '',
          precision: '6',
          numericType: '',
        },
        structured: {
          result: '5 * x',
          resultType: 'string',
          expression: '2x + 3x',
          operation: 'simplify',
          unchanged: false,
        },
        expectedLines: ['Result: 5 * x'],
      },
    ])(
      'combines repaired fields together: $label',
      async ({ input, structured, expectedLines }) => {
        const result = await runWire(input);
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual(structured);
        const text = textOf(result);
        for (const line of expectedLines) {
          expect(text).toContain(line);
        }
      },
    );

    it('advertises plain integer precision and plain pattern string variable in JSON Schema', () => {
      const schema = z.toJSONSchema(calculateTool.input) as {
        properties: Record<string, Record<string, unknown>>;
      };
      expect(schema.properties.precision).toMatchObject({
        type: 'integer',
        minimum: 1,
        maximum: 16,
      });
      expect(schema.properties.precision).not.toHaveProperty('anyOf');
      expect(String(schema.properties.precision?.description ?? '')).not.toContain(
        'Empty string is treated as omitted.',
      );

      expect(schema.properties.variable).toMatchObject({
        type: 'string',
        maxLength: 50,
        pattern: '^[a-zA-Z_][a-zA-Z0-9_]*$',
      });
      expect(schema.properties.variable).not.toHaveProperty('anyOf');
      expect(String(schema.properties.variable?.description ?? '')).not.toContain(
        'Empty string is treated as omitted.',
      );
    });
  });
});
