/**
 * Rescuer fee decisions (Requirement 25.5, 25.6, 25.7).
 *
 * `decideFee` asks an LLM for a fee, then enforces the guardrails in plain code:
 *
 * - The LLM never moves money. Its text is parsed by {@link parseLlmChoice}; anything that is not a
 *   finite number or an explicit decline is rejected.
 * - A fee outside the strategy's Fee_Bounds, or above the round's Max_Rescue_Fee, becomes the nearest
 *   allowed value and the record is marked `llm_clamped`.
 * - If the LLM call fails, returns nothing usable, or takes longer than 4 s, the deterministic
 *   strategy decides and the record says `deterministic`.
 *
 * Invariant (Requirement 25.7): for every LLM output, a returned bid fee lies inside
 * {@link effectiveBounds}.
 */
import { WAD, toRationale, type DecisionInputs, type DecisionSource, type TokenCost } from '@soft-landing/core';
import type { FeeBounds, StrategyParams } from './types.js';

/** The LLM must answer within this time or the deterministic strategy decides (Requirement 25.6). */
export const LLM_DECISION_TIMEOUT_MS = 4000;

/** Health_Factor at which a rescue round opens (1.05, WAD). */
const RESCUE_BAND_HF = (105n * WAD) / 100n;

/** A decision before it is turned into a Decision_Record. */
export type Choice =
  | { decision: 'bid'; feeBps: number; source: DecisionSource; rationale: string; model?: string; tokenCost?: TokenCost }
  | { decision: 'no_bid'; source: DecisionSource; rationale: string; model?: string; tokenCost?: TokenCost };

/** What an LLM call returns. `text` is untrusted. */
export type LlmResult = { text: string; model: string; tokenCost: TokenCost };

/** An LLM call. Rejects on failure. Receives an abort signal that fires at the timeout. */
export type LlmFn = (prompt: { system: string; user: string }, signal: AbortSignal) => Promise<LlmResult>;

/**
 * The bounds a bid must respect: the strategy's Fee_Bounds, with the upper end lowered to the
 * round's Max_Rescue_Fee. Returns null when the round's cap is below the strategy's floor, which
 * means the agent cannot bid without losing money.
 */
export function effectiveBounds(bounds: FeeBounds, maxFeeBps: number): FeeBounds | null {
  const max = Math.min(bounds.maxBps, maxFeeBps);
  if (!Number.isFinite(max) || max < bounds.minBps) return null;
  return { minBps: bounds.minBps, maxBps: max };
}

/** Returns the fee inside `bounds` nearest to `raw`, and whether it had to move. Rounds to an integer. */
export function clampFee(raw: number, bounds: FeeBounds): { feeBps: number; clamped: boolean } {
  const rounded = Math.round(raw);
  if (rounded < bounds.minBps) return { feeBps: bounds.minBps, clamped: true };
  if (rounded > bounds.maxBps) return { feeBps: bounds.maxBps, clamped: true };
  return { feeBps: rounded + 0, clamped: false };
}

/** What {@link parseLlmChoice} found in an LLM's text. */
export type ParsedLlm = { kind: 'bid'; feeBps: number; rationale: string } | { kind: 'no_bid'; rationale: string } | { kind: 'unusable' };

/**
 * Reads an LLM answer. Accepts JSON such as `{"action":"bid","fee_bps":45,"rationale":"..."}` (also inside a
 * code fence or surrounded by prose), or `{"action":"no_bid"}`. Anything else is `unusable`.
 * Never throws and never returns a non-finite fee.
 */
export function parseLlmChoice(text: unknown): ParsedLlm {
  if (typeof text !== 'string') return { kind: 'unusable' };
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return { kind: 'unusable' };
  let obj: unknown;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { kind: 'unusable' };
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return { kind: 'unusable' };
  const o = obj as Record<string, unknown>;
  const rationale = toRationale(typeof o['rationale'] === 'string' ? o['rationale'] : 'LLM gave no rationale.');
  if (o['action'] === 'no_bid') return { kind: 'no_bid', rationale };
  if (o['action'] !== 'bid') return { kind: 'unusable' };
  const fee = o['fee_bps'];
  const n = typeof fee === 'number' ? fee : typeof fee === 'string' && fee.trim() !== '' ? Number(fee) : Number.NaN;
  if (!Number.isFinite(n)) return { kind: 'unusable' };
  return { kind: 'bid', feeBps: n, rationale };
}

/** Annualised volatility and urgency from the inputs, for the deterministic formula. */
function urgency(hf: bigint): number {
  if (hf >= RESCUE_BAND_HF) return 0;
  if (hf <= WAD) return 1;
  return Number(RESCUE_BAND_HF - hf) / Number(RESCUE_BAND_HF - WAD);
}

/** The deterministic strategy (Requirement 25.6). Pure and total. */
export function deterministicChoice(inputs: DecisionInputs, strategy: StrategyParams): Choice {
  const bounds = effectiveBounds(strategy.bounds, inputs.maxFeeBps);
  if (!bounds) {
    return {
      decision: 'no_bid',
      source: 'deterministic',
      rationale: toRationale(`Round cap ${inputs.maxFeeBps} bps is below my floor of ${strategy.bounds.minBps} bps; a bid would lose money.`),
    };
  }
  const vol = inputs.volatility ?? 0;
  const urge = urgency(inputs.hf);
  const raw = strategy.baseBps + strategy.volatilityBps * vol + strategy.urgencyBps * urge;
  const { feeBps } = clampFee(raw, bounds);
  return {
    decision: 'bid',
    feeBps,
    source: 'deterministic',
    rationale: toRationale(
      `${strategy.id}: base ${strategy.baseBps} + volatility ${vol.toFixed(2)} x ${strategy.volatilityBps} + urgency ${urge.toFixed(2)} x ${strategy.urgencyBps} = ${raw.toFixed(1)} bps, bounded to ${bounds.minBps}-${bounds.maxBps}.`,
    ),
  };
}

/** The system prompt sent to the LLM. Documented in docs/AGENTS.md. */
export const FEE_SYSTEM_PROMPT = [
  'You are a rescuer agent in a sealed-bid loan rescue market. The lowest fee wins the round, but you must cover your costs.',
  'Decide whether to bid and at what fee in basis points (1 bp = 0.01 percent of the rescue amount).',
  'Answer with one JSON object and nothing else:',
  '{"action":"bid","fee_bps":<integer>,"rationale":"<one sentence, at most 200 characters>"} or {"action":"no_bid","rationale":"..."}',
  'Your fee must stay inside your bounds. A code guardrail clamps anything outside them.',
].join('\n');

/** The user prompt for one round: the live inputs and the agent's bounds. */
export function buildFeePrompt(inputs: DecisionInputs, strategy: StrategyParams, bounds: FeeBounds): { system: string; user: string } {
  const hf = Number(inputs.hf) / Number(WAD);
  const user = [
    `Strategy: ${strategy.id} (${strategy.description})`,
    `Health factor: ${hf.toFixed(4)} (rescue band opens at 1.05, liquidation at 1.00)`,
    `Debt: ${(Number(inputs.debt) / Number(WAD)).toFixed(2)} tUSD`,
    `Collateral price: ${(Number(inputs.price) / Number(WAD)).toFixed(2)} tUSD per tBTC (simulated feed)`,
    `Annualised volatility: ${inputs.volatility === undefined ? 'unknown' : `${(inputs.volatility * 100).toFixed(0)}%`}`,
    `Round max fee: ${inputs.maxFeeBps} bps`,
    `Your fee bounds for this round: ${bounds.minBps} to ${bounds.maxBps} bps`,
  ].join('\n');
  return { system: FEE_SYSTEM_PROMPT, user };
}

export type DecideOptions = {
  inputs: DecisionInputs;
  strategy: StrategyParams;
  /** Omit to use the deterministic strategy only. */
  llm?: LlmFn;
  timeoutMs?: number;
};

/**
 * Decides one round. Never throws. The returned fee, when present, lies inside the effective bounds.
 */
export async function decideFee(options: DecideOptions): Promise<Choice> {
  const { inputs, strategy } = options;
  const bounds = effectiveBounds(strategy.bounds, inputs.maxFeeBps);
  const fallback = deterministicChoice(inputs, strategy);
  if (!bounds || !options.llm) return fallback;

  const timeoutMs = options.timeoutMs ?? LLM_DECISION_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let result: LlmResult | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`LLM did not answer within ${timeoutMs} ms`));
      }, timeoutMs);
    });
    result = await Promise.race([options.llm(buildFeePrompt(inputs, strategy, bounds), controller.signal), timeout]);
  } catch {
    return fallback;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  const parsed = parseLlmChoice(result?.text);
  if (parsed.kind === 'unusable' || result === undefined) {
    // The call cost tokens even though its answer was unusable; keep the cost on the record.
    return { ...fallback, ...(result ? { model: result.model, tokenCost: result.tokenCost } : {}) };
  }
  if (parsed.kind === 'no_bid') {
    return { decision: 'no_bid', source: 'llm', rationale: parsed.rationale, model: result.model, tokenCost: result.tokenCost };
  }
  const { feeBps, clamped } = clampFee(parsed.feeBps, bounds);
  return {
    decision: 'bid',
    feeBps,
    source: clamped ? 'llm_clamped' : 'llm',
    rationale: clamped ? toRationale(`${parsed.rationale} (LLM proposed ${Math.round(parsed.feeBps)} bps; clamped to ${feeBps}.)`) : parsed.rationale,
    model: result.model,
    tokenCost: result.tokenCost,
  };
}
