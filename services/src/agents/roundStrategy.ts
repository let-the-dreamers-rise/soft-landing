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

/** Longest a rescuer waits for paid data before deciding without it. */
export const DATA_BUDGET_MS = 8000;
/** Seconds kept free before the round end for the Decision_Record, approve, sealed bid and commit. */
export const BID_RESERVE_SEC = 14;

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  if (ms <= 0) return Promise.reject(new Error(message));
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    p.then((v) => {
      clearTimeout(t);
      resolve(v);
    }, (e: unknown) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

/** Paid quotes older than this are bought again. */
export const DATA_MAX_AGE_MS = 10 * 60_000;

type Paid = Awaited<ReturnType<NonNullable<RescuerDeps['buyVolatility']>>>;

/**
 * One agent's paid BTC volatility: bought ahead of rounds, reused while fresh. A purchase that
 * completes after a round's budget is still logged as a cost and kept for the next round, so every
 * payment lands on the Agent_Ledger.
 */
export class PaidDataCache {
  private last: { p: Paid; at: number } | null = null;
  private inflight: Promise<Paid> | null = null;

  constructor(
    private readonly deps: Pick<RescuerDeps, 'buyVolatility' | 'postLedger'>,
    private readonly log?: (event: string, data: Record<string, unknown>) => void,
    private readonly agent = '',
    private readonly now: () => number = Date.now,
  ) {}

  /** Starts a purchase unless one is running. Its cost is posted to the ledger when it settles. */
  refresh(): Promise<Paid> {
    if (this.inflight) return this.inflight;
    const buy = this.deps.buyVolatility;
    if (!buy) return Promise.reject(new Error('no paid data source'));
    this.inflight = buy()
      .then(async (p) => {
        this.last = { p, at: this.now() };
        if (!p.reused) await this.deps.postLedger(p.ledger);
        return { ...p, reused: true } as Paid;
      })
      .catch((e: unknown) => {
        this.log?.('agent.data_error', { agent: this.agent, error: (e as Error).message });
        throw e;
      })
      .finally(() => {
        this.inflight = null;
      });
    this.inflight.catch(() => {});
    return this.inflight;
  }

  /** A fresh paid quote (already logged, so `reused`), waiting at most `budgetMs` for a purchase. */
  async get(budgetMs: number): Promise<Paid> {
    if (this.last && this.now() - this.last.at < DATA_MAX_AGE_MS) return { ...this.last.p, reused: true };
    return withTimeout(this.refresh(), budgetMs, `x402 data purchase still settling after the ${Math.round(budgetMs / 1000)} s budget; deciding without it (its cost is logged when it settles)`);
  }
}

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
  const data = new PaidDataCache(deps, log, profile.name);
  return {
    /** Buys a quote ahead of the next round (call at start-up and on a timer). */
    prefetch: () => data.refresh(),
    id: profile.strategy.id,
    description: profile.strategy.description,
    async decide(ctx) {
      // Paid data must never cost the bid: the bid (approve, seal and post, commit) needs about 12 s on
      // hashio, so data gets what is left before that, at most DATA_BUDGET_MS. 24 h volatility changes
      // slowly, so a quote bought in the last DATA_MAX_AGE_MS is reused instead of paying again.
      const budgetMs = Math.max(0, Math.min(DATA_BUDGET_MS, (ctx.secondsLeft - BID_RESERVE_SEC) * 1000));
      const timedDeps = deps.buyVolatility ? { ...deps, buyVolatility: () => data.get(budgetMs) } : deps;      // The bid goes as soon as the fee is chosen; the sealed Decision_Record and the ledger entries
      // finish in parallel (publishDecision still refuses to post after the round end).
      let chosen!: (c: Choice) => void;
      const choice = new Promise<Choice>((r) => (chosen = r));
      const round = runRescuerRound(
        profile,
        { roundId: ctx.roundId, drandRound: ctx.round.drandRound, endTimeSec: ctx.round.endTime, inputs: decisionInputs(ctx) },
        { ...timedDeps, onChoice: (c) => chosen(c) },
      ).then(
        (out) => {
          if (out.errors.length) log?.('agent.economy_errors', { agent: profile.name, roundId: ctx.roundId.toString(), errors: out.errors });
          log?.('agent.decision_record', { agent: profile.name, roundId: ctx.roundId.toString(), url: out.decisionUrl });
          return out;
        },
        (e: unknown) => {
          log?.('agent.economy_errors', { agent: profile.name, roundId: ctx.roundId.toString(), errors: [(e as Error).message] });
          throw e;
        },
      );
      // If the round fails before a fee is chosen, surface that failure instead of waiting forever.
      return toBidDecision(await Promise.race([choice, round.then((o) => o.choice)]));
    },
  };
}
