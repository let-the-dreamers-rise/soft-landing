/**
 * Adapters from the agent economy (tasks 12 and 15) to the bidding loop (task 7.3).
 *
 * {@link BidderAgent} asks a {@link Strategy} what to bid when a Mayday arrives, then posts the bid
 * through the Agent Kit tools. These adapters supply that decision:
 *
 * - {@link economyStrategy} (Rescuer_Agents): runs {@link runRescuerRound}: buy BTC volatility over
 *   x402, ask Claude for a fee, clamp it to Fee_Bounds (deterministic fallback after 4 s), pay the
 *   inference desk, and post the tlock-sealed Decision_Record to the Decision_Topic before the round
 *   end. The bid itself is then placed by BidderAgent, sealed to the same drand round.
 * - {@link paramsStrategy}: the same guarded fee decision with no paid data and no records, used
 *   when the economy topics are not configured (local runs) and for Liquidator_Agents.
 */
import { type AgentProfile, type StrategyParams } from '@soft-landing/core';
import type { BidContext, BidDecision, Strategy } from './bidder.js';
import { runRescuerRound, type RescuerDeps } from './rescuer.js';
import { decideFee, type Choice, type LlmFn } from './strategy.js';

/** The fields of {@link BidContext} a fee decision uses, as Decision_Record inputs. */
export function decisionInputs(ctx: BidContext): { hf: bigint; price: bigint; debt: bigint; maxFeeBps: number } {
  return { hf: ctx.hf, price: ctx.priceWad, debt: ctx.loan.debt, maxFeeBps: ctx.maxBps };
}

export function toBidDecision(choice: Choice): BidDecision {
  return choice.decision === 'bid'
    ? { bid: true, bps: choice.feeBps, rationale: choice.rationale, source: choice.source }
    : { bid: false, rationale: choice.rationale, source: choice.source };
}

/** Guarded fee decision from StrategyParams. With `llm`, Claude proposes and code clamps. */
export function paramsStrategy(params: StrategyParams, llm?: LlmFn): Strategy {
  return {
    id: params.id,
    description: params.description,
    async decide(ctx) {
      // The LLM prompt is written for rescue fees, so liquidators always use the deterministic rule
      // (their urgencyBps is 0: a discount does not grow with HF below 1).
      const useLlm = llm && ctx.role === 'rescuer';
      return toBidDecision(await decideFee({ inputs: decisionInputs(ctx), strategy: params, ...(useLlm ? { llm } : {}) }));
    },
  };
}

/** Full rescuer round: paid data, LLM decision, inference payment, sealed Decision_Record. */
export function economyStrategy(
  profile: AgentProfile,
  deps: Omit<RescuerDeps, 'placeBid'>,
  log?: (event: string, data: Record<string, unknown>) => void,
): Strategy {
  return {
    id: profile.strategy.id,
    description: profile.strategy.description,
    async decide(ctx) {
      const out = await runRescuerRound(
        profile,
        { roundId: ctx.roundId, drandRound: ctx.round.drandRound, endTimeSec: ctx.round.endTime, inputs: decisionInputs(ctx) },
        deps,
      );
      if (out.errors.length) log?.('agent.economy_errors', { agent: profile.name, roundId: ctx.roundId.toString(), errors: out.errors });
      log?.('agent.decision_record', { agent: profile.name, roundId: ctx.roundId.toString(), url: out.decisionUrl });
      return toBidDecision(out.choice);
    },
  };
}
