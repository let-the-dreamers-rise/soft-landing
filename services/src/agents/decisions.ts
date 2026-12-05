/**
 * Decision_Topic publishing and reading (Requirements 25.3, 25.4, 25.9).
 *
 * A Rescuer_Agent turns its {@link Choice} into a Decision_Record, tlock-seals it to the same drand
 * round as its bid, and posts it to the Decision_Topic before the round's end time. Nobody can read
 * it until the beacon is published, including the Voice_Agent and the Settler.
 */
import {
  openDecisionRecord,
  sealDecisionRecord,
  TooEarlyError,
  type DecisionInputs,
  type DecisionRecord,
  type SealedDecisionMessage,
} from '@soft-landing/core';
import type { ChainClient } from 'tlock-js';
import type { Choice } from './strategy.js';

/** Builds the Decision_Record for one round from the inputs and the decision. */
export function buildDecisionRecord(args: { roundId: bigint; agent: string; inputs: DecisionInputs; choice: Choice }): DecisionRecord {
  const { roundId, agent, inputs, choice } = args;
  const record: DecisionRecord = {
    version: 1,
    roundId,
    agent,
    inputs,
    decision: choice.decision,
    source: choice.source,
    rationale: choice.rationale,
  };
  if (choice.decision === 'bid') record.feeBps = choice.feeBps;
  if (choice.model !== undefined) record.model = choice.model;
  if (choice.tokenCost !== undefined) record.tokenCost = choice.tokenCost;
  return record;
}

/** Thrown when a decision would be posted at or after the round's end time. */
export class DecisionTooLateError extends Error {
  constructor(nowSec: number, endTimeSec: number) {
    super(`Decision_Record must be posted before the round end time (now ${nowSec}, end ${endTimeSec})`);
    this.name = 'DecisionTooLateError';
  }
}

export type PublishDecisionOptions = {
  record: DecisionRecord;
  /** The drand round the agent's bid is sealed to (the Mayday's `drandRound`). */
  drandRound: number;
  /** Round end time, unix seconds. */
  endTimeSec: number;
  /** Posts the sealed message to the Decision_Topic. */
  submit: (message: SealedDecisionMessage) => Promise<{ hashscanUrl: string; consensusTimestamp: string; sequenceNumber: number }>;
  /** Unix seconds now; injectable for tests. */
  nowSec?: () => number;
  /** drand client; defaults to quicknet. Tests pass the recorded fixture. */
  client?: ChainClient;
};

/**
 * Seals and posts a Decision_Record. Refuses when the round has already ended, so a late post can
 * never look like an on-time one; the HCS consensus timestamp is the final proof.
 */
export async function publishDecision(options: PublishDecisionOptions) {
  const now = (options.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
  if (now >= options.endTimeSec) throw new DecisionTooLateError(now, options.endTimeSec);
  const message = await sealDecisionRecord(options.record, options.drandRound, options.client);
  const posted = await options.submit(message);
  return { message, ...posted };
}

/** One Decision_Topic message and what could be read of it. */
export type OpenedDecision =
  | { status: 'open'; message: SealedDecisionMessage; record: DecisionRecord; hashscanUrl: string }
  | { status: 'sealed'; message: SealedDecisionMessage; hashscanUrl: string }
  | { status: 'invalid'; message: SealedDecisionMessage; error: string; hashscanUrl: string };

/**
 * Tries to open every sealed decision of a round. A decision whose drand round is not yet published
 * stays `sealed` (the UI shows ciphertext only); one that decrypts to a bad or mismatched record is `invalid`.
 */
export async function openDecisions(
  items: readonly { message: SealedDecisionMessage; hashscanUrl: string }[],
  client?: ChainClient,
): Promise<OpenedDecision[]> {
  const out: OpenedDecision[] = [];
  for (const { message, hashscanUrl } of items) {
    try {
      const record = await openDecisionRecord(message, client);
      out.push({ status: 'open', message, record, hashscanUrl });
    } catch (e) {
      if (e instanceof TooEarlyError) out.push({ status: 'sealed', message, hashscanUrl });
      else out.push({ status: 'invalid', message, error: (e as Error).message, hashscanUrl });
    }
  }
  return out;
}
