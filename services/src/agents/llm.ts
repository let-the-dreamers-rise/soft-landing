/**
 * Claude through the Anthropic Messages API for rescuer fee decisions. Server-side only.
 *
 * ANTHROPIC_API_KEY and ANTHROPIC_MODEL come from the environment. Without a key
 * {@link createAnthropicLlm} returns undefined and the agents use the deterministic strategy, so the
 * system still runs (and says so in the Decision_Record's source).
 *
 * Token cost is computed from the usage Anthropic reports, times a configurable price per million tokens.
 */
import type { TokenCost } from '@soft-landing/core';
import type { LlmFn } from './strategy.js';

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2023-06-01';
/**
 * Fastest current model (Anthropic models overview, platform.claude.com/docs/en/about-claude/models/overview);
 * override with ANTHROPIC_MODEL. Claude Haiku 3.5 is retired.
 */
export const DEFAULT_MODEL = 'claude-haiku-5-5';
/** Haiku 5.5 thinks adaptively by default; low effort keeps a one-object answer inside the 4 s budget. */
export const EFFORT = 'low';
/** Fee decisions are one short JSON object; the rest is headroom for a short thinking block, which counts toward max_tokens. */
export const MAX_OUTPUT_TOKENS = 512;

/** US dollars per million tokens. Defaults are Claude Haiku 5.5 base prices (.10 in, .50 out); override with ANTHROPIC_PRICE_IN_PER_MTOK / ANTHROPIC_PRICE_OUT_PER_MTOK. */
export type Pricing = { inputUsdPerMTok: number; outputUsdPerMTok: number };
export const DEFAULT_PRICING: Pricing = { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5 };

/** Pricing from env, falling back to {@link DEFAULT_PRICING}. */
export function pricingFromEnv(env: Record<string, string | undefined> = process.env): Pricing {
  const n = (v: string | undefined, d: number) => (v !== undefined && v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  return { inputUsdPerMTok: n(env['ANTHROPIC_PRICE_IN_PER_MTOK'], DEFAULT_PRICING.inputUsdPerMTok), outputUsdPerMTok: n(env['ANTHROPIC_PRICE_OUT_PER_MTOK'], DEFAULT_PRICING.outputUsdPerMTok) };
}

/** Cost in millionths of a dollar, rounded up to a whole micro-dollar. USD per MTok equals micro-USD per token. */
export function tokenCostFor(inputTokens: number, outputTokens: number, pricing: Pricing = DEFAULT_PRICING): TokenCost {
  const safe = (n: number) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  const inT = safe(inputTokens);
  const outT = safe(outputTokens);
  return {
    inputTokens: inT,
    outputTokens: outT,
    costUsdMicros: Math.ceil(inT * pricing.inputUsdPerMTok + outT * pricing.outputUsdPerMTok),
  };
}

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type AnthropicOptions = {
  apiKey?: string | undefined;
  model?: string | undefined;
  pricing?: Pricing;
  fetch?: FetchFn;
};

/** Builds the LLM function, or undefined when no API key is configured. */
export function createAnthropicLlm(options: AnthropicOptions = {}): LlmFn | undefined {
  const apiKey = options.apiKey ?? process.env['ANTHROPIC_API_KEY'];
  if (!apiKey) return undefined;
  const model = options.model ?? (process.env['ANTHROPIC_MODEL'] || DEFAULT_MODEL);
  const doFetch: FetchFn = options.fetch ?? ((url, init) => fetch(url, init));
  return async ({ system, user }, signal) => {
    const response = await doFetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION },
      body: JSON.stringify({ model, max_tokens: MAX_OUTPUT_TOKENS, output_config: { effort: EFFORT }, system, messages: [{ role: 'user', content: user }] }),
      signal,
    });
    if (!response.ok) throw new Error(`Anthropic API returned HTTP ${response.status}`);
    const body = (await response.json()) as { content?: { type?: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } };
    const text = (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
    return {
      text,
      model,
      tokenCost: tokenCostFor(body.usage?.input_tokens ?? 0, body.usage?.output_tokens ?? 0, options.pricing ?? pricingFromEnv()),
    };
  };
}
