/**
 * Mayday trigger (Requirement 27.1): polls the Bid_Topic on the mirror node and asks the
 * scheduler to call when a rescue Mayday names a loan whose Agent_Delegate is the Phone_Agent.
 * Loans that named another delegate are not ours to call about. Old Maydays never ring: the poll
 * starts at "now" and a Mayday whose round is over is ignored.
 */
import { pollTopic, type MaydayMessage, type ReceivedMessage } from '@soft-landing/core';
import type { CallRequest, ScheduleResult } from './dialer.js';

/** A round can still be acted on until its 30 s round, 60 s reveal and 30 s consent windows pass. */
export const MAYDAY_LIVE_AFTER_END_S = 90;

export interface MaydayDeps {
  /** The loan's Agent_Delegate address (lower-case), read from the pool. */
  delegateOf(loanId: string): Promise<string>;
  agentAddress: string;
  request(r: CallRequest): Promise<ScheduleResult>;
  now?: () => number;
  log?: (line: string) => void;
}

/** Handles one Bid_Topic message. Exported for tests. */
export async function onBidTopicMessage(received: ReceivedMessage, deps: MaydayDeps): Promise<ScheduleResult | null> {
  const m = received.message;
  if (m.type !== 'mayday') return null;
  const mayday = m as MaydayMessage;
  if (mayday.kind !== 'rescue') return null;
  const now = deps.now ?? Date.now;
  if (now() >= (mayday.endTime + MAYDAY_LIVE_AFTER_END_S) * 1000) return null;
  let delegate: string;
  try {
    delegate = (await deps.delegateOf(mayday.loanId)).toLowerCase();
  } catch (err) {
    deps.log?.(`[mayday] could not read loan ${mayday.loanId}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
  if (delegate !== deps.agentAddress.toLowerCase()) return null;
  const result = await deps.request({ loanId: mayday.loanId, roundId: mayday.roundId, reason: 'mayday' });
  deps.log?.(`[mayday] loan ${mayday.loanId} round ${mayday.roundId}: ${result.status}${result.status === 'skipped' ? ` (${result.reason})` : ''}`);
  return result;
}

/** Consensus timestamp for "now", so the poll skips the topic's history. */
export function nowTimestamp(nowMs: number): string {
  const s = Math.floor(nowMs / 1000);
  return `${s}.000000000`;
}

export function watchMaydays(
  topicId: string,
  mirrorUrl: string,
  deps: MaydayDeps,
  signal: AbortSignal,
): Promise<void> {
  return pollTopic(topicId, (msg) => void onBidTopicMessage(msg, deps), {
    baseUrl: mirrorUrl,
    intervalMs: 1000,
    afterTimestamp: nowTimestamp((deps.now ?? Date.now)()),
    signal,
    onError: (err, info) => deps.log?.(`[mayday] mirror poll failed (retry in ${info.delayMs} ms): ${err instanceof Error ? err.message : String(err)}`),
  });
}
