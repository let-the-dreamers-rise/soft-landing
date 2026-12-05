import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { WAD, type DecisionInputs } from '@soft-landing/core';
import {
  clampFee,
  decideFee,
  deterministicChoice,
  effectiveBounds,
  parseLlmChoice,
  type LlmFn,
} from '../src/agents/strategy.js';
import { DEFAULT_STRATEGIES } from '../src/agents/types.js';
import { DEFAULT_MODEL, createAnthropicLlm, pricingFromEnv, tokenCostFor } from '../src/agents/llm.js';

const strategy = DEFAULT_STRATEGIES[0]!;
const inputs: DecisionInputs = { hf: (103n * WAD) / 100n, price: 60_000n * WAD, debt: 40_000n * WAD, maxFeeBps: 200, volatility: 0.6 };
const cost = { inputTokens: 100, outputTokens: 20, costUsdMicros: 160 };
const llmSays = (text: string): LlmFn => async () => ({ text, model: 'test-model', tokenCost: cost });

describe('decideFee guardrails (Requirements 25.5, 25.6)', () => {
  it('uses an in-bounds LLM fee as is', async () => {
    const c = await decideFee({ inputs, strategy, llm: llmSays('{"action":"bid","fee_bps":45,"rationale":"tight market"}') });
    expect(c).toMatchObject({ decision: 'bid', feeBps: 45, source: 'llm', model: 'test-model', tokenCost: cost });
  });

  it('clamps an out-of-bounds fee to the nearest bound and marks it', async () => {
    const high = await decideFee({ inputs, strategy, llm: llmSays('{"action":"bid","fee_bps":9000}') });
    expect(high).toMatchObject({ decision: 'bid', feeBps: 120, source: 'llm_clamped' });
    const low = await decideFee({ inputs, strategy, llm: llmSays('{"action":"bid","fee_bps":-5}') });
    expect(low).toMatchObject({ decision: 'bid', feeBps: 20, source: 'llm_clamped' });
  });

  it('caps at the round Max_Rescue_Fee', async () => {
    const c = await decideFee({ inputs: { ...inputs, maxFeeBps: 50 }, strategy, llm: llmSays('{"action":"bid","fee_bps":100}') });
    expect(c).toMatchObject({ feeBps: 50, source: 'llm_clamped' });
  });

  it('falls back to deterministic on error, malformed text and timeout', async () => {
    const fail: LlmFn = async () => { throw new Error('boom'); };
    expect((await decideFee({ inputs, strategy, llm: fail })).source).toBe('deterministic');
    expect((await decideFee({ inputs, strategy, llm: llmSays('I think 40ish?') })).source).toBe('deterministic');
    const slow: LlmFn = (_p, signal) => new Promise((resolve) => {
      const t = setTimeout(() => resolve({ text: '{"action":"bid","fee_bps":40}', model: 'm', tokenCost: cost }), 500);
      signal.addEventListener('abort', () => clearTimeout(t));
    });
    const c = await decideFee({ inputs, strategy, llm: slow, timeoutMs: 20 });
    expect(c.source).toBe('deterministic');
  });

  it('declines when the round cap is under the floor', () => {
    expect(deterministicChoice({ ...inputs, maxFeeBps: 10 }, strategy).decision).toBe('no_bid');
    expect(effectiveBounds(strategy.bounds, 10)).toBeNull();
  });

  it('accepts an explicit LLM no_bid', async () => {
    const c = await decideFee({ inputs, strategy, llm: llmSays('{"action":"no_bid","rationale":"too risky"}') });
    expect(c).toMatchObject({ decision: 'no_bid', source: 'llm' });
  });
});

describe('Fee_Bounds invariant for every LLM output (Requirement 25.7)', () => {
  const anyOutput = fc.oneof(
    fc.string(),
    fc.double().map((n) => `{"action":"bid","fee_bps":${JSON.stringify(n)}}`),
    fc.integer({ min: -1e9, max: 1e9 }).map((n) => `Sure! {"action":"bid","fee_bps":${n},"rationale":"x"} done`),
    fc.string().map((s) => `{"action":"bid","fee_bps":${JSON.stringify(s)}}`),
    fc.jsonValue().map((v) => JSON.stringify(v)),
  );
  it('the fee always lies inside the effective bounds', async () => {
    await fc.assert(
      fc.asyncProperty(anyOutput, fc.integer({ min: 0, max: 10_000 }), fc.constantFrom(...DEFAULT_STRATEGIES), async (text, maxFeeBps, s) => {
        const c = await decideFee({ inputs: { ...inputs, maxFeeBps }, strategy: s, llm: llmSays(text) });
        const b = effectiveBounds(s.bounds, maxFeeBps);
        if (c.decision === 'bid') {
          expect(b).not.toBeNull();
          expect(Number.isInteger(c.feeBps)).toBe(true);
          expect(c.feeBps).toBeGreaterThanOrEqual(b!.minBps);
          expect(c.feeBps).toBeLessThanOrEqual(b!.maxBps);
        }
      }),
      { numRuns: 400 },
    );
  });

  it('parseLlmChoice never returns a non-finite fee', () => {
    fc.assert(fc.property(fc.string(), (s) => {
      const p = parseLlmChoice(s);
      if (p.kind === 'bid') expect(Number.isFinite(p.feeBps)).toBe(true);
    }));
  });

  it('clampFee is idempotent and in bounds', () => {
    fc.assert(fc.property(fc.double({ noNaN: true, min: -1e6, max: 1e6 }), (raw) => {
      const b = { minBps: 20, maxBps: 120 };
      const { feeBps } = clampFee(raw, b);
      expect(feeBps).toBeGreaterThanOrEqual(20);
      expect(feeBps).toBeLessThanOrEqual(120);
      expect(clampFee(feeBps, b)).toEqual({ feeBps, clamped: false });
    }));
  });
});

describe('Anthropic client', () => {
  it('is disabled without a key', () => {
    expect(createAnthropicLlm({ apiKey: '' })).toBeUndefined();
  });
  it('sends the model and reads text and usage into a cost', async () => {
    let sent: Record<string, unknown> = {};
    const llm = createAnthropicLlm({
      apiKey: 'k',
      model: 'claude-test',
      fetch: async (_url, init) => {
        sent = JSON.parse(init.body);
        return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: '{"action":"bid","fee_bps":30}' }], usage: { input_tokens: 1000, output_tokens: 100 } }) };
      },
    })!;
    const r = await llm({ system: 's', user: 'u' }, new AbortController().signal);
    expect(sent['model']).toBe('claude-test');
    expect(r.tokenCost).toEqual(tokenCostFor(1000, 100));
    expect(r.tokenCost.costUsdMicros).toBe(150); // Haiku 5.5: 1000 x 0.10 + 100 x 0.50 micro-USD
    expect(sent['output_config']).toEqual({ effort: 'low' });
    expect(sent).not.toHaveProperty('temperature');
  });
  it('defaults to claude-haiku-5-5 and reads prices from env', async () => {
    expect(DEFAULT_MODEL).toBe('claude-haiku-5-5');
    expect(pricingFromEnv({ ANTHROPIC_PRICE_IN_PER_MTOK: '2', ANTHROPIC_PRICE_OUT_PER_MTOK: 'x' })).toEqual({ inputUsdPerMTok: 2, outputUsdPerMTok: 0.5 });
  });
});
