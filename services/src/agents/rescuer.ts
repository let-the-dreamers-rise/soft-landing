/**
 * One Rescuer_Agent's decision for one Rescue_Round, end to end:
 *
 * 1. Buy the BTC volatility over x402 from its own account (ledger: data_purchase).
 * 2. Ask the LLM for a fee; clamp to Fee_Bounds; fall back to the deterministic strategy after 4 s.
 * 3. Pay the inference desk for the LLM call from its own account (ledger: llm_inference).
 * 4. Seal the Decision_Record to the round's drand round and post it to the Decision_Topic before
 *    the round end time.
 * 5. Hand a bid to `placeBid` (the seal-and-post Agent Kit tool from task 7.3) when it decided to bid.
 *
 * Every step that fails is reported, never hidden: a failed data purchase means the strategy runs
 * without volatility (and the record says so through `volatility` being absent).
 */
import type { DecisionInputs, SealedDecisionMessage } from '@soft-landing/core';
import { buildDecisionRecord, publishDecision } from './decisions.js';
import { payForInference, type HbarTransfer } from './inference.js';
import type { LedgerEntryInput } from './ledger.js';
import { decideFee, type Choice, type LlmFn } from './strategy.js';
import type { AgentProfile } from './types.js';
import type { Purchase } from './x402Buyer.js';
import type { VolatilityQuote } from '../data/marketData.js';
import type { ChainClient } from 'tlock-js';

export type RoundContext = {
  roundId: bigint;
  drandRound: number;
  endTimeSec: number;
  /** Live inputs without volatility (that comes from the paid data). */
  inputs: Omit<DecisionInputs, 'volatility'>;
};

export type RescuerDeps = {
  llm?: LlmFn;
  /** Paid data. A result marked `reused` is a quote already paid for (and logged) earlier. */
  buyVolatility?: () => Promise<Purchase<VolatilityQuote> & { reused?: boolean }>;
  transfer: HbarTransfer;
  inferenceDesk: string;
  hbarUsdMicros: bigint;
  postLedger: (entry: LedgerEntryInput) => Promise<unknown>;
  postDecision: (m: SealedDecisionMessage) => Promise<{ hashscanUrl: string; consensusTimestamp: string; sequenceNumber: number }>;
  placeBid?: (feeBps: number) => Promise<unknown>;
  nowSec?: () => number;
  drandClient?: ChainClient;
  log?: (msg: string) => void;
  /** Called as soon as the fee is chosen, before the records are posted, so the bid can go in parallel. */
  onChoice?: (choice: Choice) => void;
};

export type RoundOutcome = { choice: Choice; decisionUrl: string; errors: string[] };

export async function runRescuerRound(agent: AgentProfile, round: RoundContext, deps: RescuerDeps): Promise<RoundOutcome> {
  const errors: string[] = [];
  const pending: Promise<unknown>[] = [];
  const agentId = agent.evmAddress ?? agent.accountId;
  let volatility: number | undefined;
  if (deps.buyVolatility) {
    try {
      const p = await deps.buyVolatility();
      volatility = p.data.annualisedVolatility;
      // Off the critical path: the bid must not wait for the HCS receipt of the cost entry.
      if (!p.reused) pending.push(Promise.resolve(deps.postLedger(p.ledger)).catch((e: unknown) => void errors.push(`data ledger: ${(e as Error).message}`)));
    } catch (e) {
      errors.push(`data purchase: ${(e as Error).message}`);
    }
  }
  const inputs: DecisionInputs = { ...round.inputs, ...(volatility !== undefined ? { volatility } : {}) };
  const choice = await decideFee({ inputs, strategy: agent.strategy, ...(deps.llm ? { llm: deps.llm } : {}) });
  deps.onChoice?.(choice);

  try {
    const paid = await payForInference({ agent: agent.accountId, desk: deps.inferenceDesk, tokenCost: choice.tokenCost, hbarUsdMicros: deps.hbarUsdMicros, roundId: round.roundId, transfer: deps.transfer });
    if (paid) await deps.postLedger(paid.ledger);
  } catch (e) {
    errors.push(`inference payment: ${(e as Error).message}`);
  }

  const record = buildDecisionRecord({ roundId: round.roundId, agent: agentId, inputs, choice });
  const posted = await publishDecision({
    record,
    drandRound: round.drandRound,
    endTimeSec: round.endTimeSec,
    submit: deps.postDecision,
    ...(deps.nowSec ? { nowSec: deps.nowSec } : {}),
    ...(deps.drandClient ? { client: deps.drandClient } : {}),
  });
  deps.log?.(`${agent.ensName}: ${choice.decision === 'bid' ? `bid ${choice.feeBps} bps` : 'no bid'} (${choice.source}) ${posted.hashscanUrl}`);

  if (choice.decision === 'bid' && deps.placeBid) {
    try {
      await deps.placeBid(choice.feeBps);
    } catch (e) {
      errors.push(`bid: ${(e as Error).message}`);
    }
  }
  await Promise.all(pending);
  return { choice, decisionUrl: posted.hashscanUrl, errors };
}
