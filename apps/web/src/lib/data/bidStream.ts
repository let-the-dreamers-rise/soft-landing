/**
 * Pure logic for the Bid_Topic stream: fold mirror-node messages into Maydays and sealed bids,
 * then turn sealed bids into what the bid feed shows (Req 12.3, 12.4, 12.6, 12.7).
 * No React here, so it is unit tested in node.
 */
import {
  commitment,
  decodeBid,
  isLateBid,
  openBid,
  TooEarlyError,
  type ReceivedMessage,
} from '@soft-landing/core';
import type { BidView } from '@/components/instruments';
import type { IncomingCall } from '../voice/types';
import { shortAddress, type RoundView } from './poolReader';

export interface MaydayRecord {
  call: IncomingCall;
  kind: 'rescue' | 'liquidation';
  consensusTimestamp: string;
  hashscanUrl: string;
}

export interface BidRecord {
  roundId: string;
  bidder: string;
  ciphertext: string;
  sequenceNumber: number;
  consensusTimestamp: string;
  hashscanUrl: string;
  payerAccountId: string | null;
}

export interface StreamState {
  /** Maydays by sequence number. */
  maydays: ReadonlyMap<number, MaydayRecord>;
  /** Sealed bids by round id, in consensus order. */
  bids: ReadonlyMap<string, readonly BidRecord[]>;
  /** Sequence numbers already folded in. */
  seen: ReadonlySet<number>;
}

export const EMPTY_STREAM: StreamState = { maydays: new Map(), bids: new Map(), seen: new Set() };

/** Folds one validated topic message into the state. Duplicates and other message types are ignored. */
export function applyMessage(state: StreamState, received: ReceivedMessage): StreamState {
  if (state.seen.has(received.sequenceNumber)) return state;
  const seen = new Set(state.seen).add(received.sequenceNumber);
  const m = received.message;
  if (m.type === 'mayday') {
    const maydays = new Map(state.maydays);
    maydays.set(received.sequenceNumber, {
      call: {
        id: String(received.sequenceNumber),
        loanId: m.loanId,
        roundId: m.roundId,
        endTime: m.endTime,
        drandRound: m.drandRound,
      },
      kind: m.kind,
      consensusTimestamp: received.consensusTimestamp,
      hashscanUrl: received.hashscanUrl,
    });
    return { ...state, maydays, seen };
  }
  if (m.type === 'bid') {
    const bids = new Map(state.bids);
    const record: BidRecord = {
      roundId: m.roundId,
      bidder: m.bidder,
      ciphertext: m.ct,
      sequenceNumber: received.sequenceNumber,
      consensusTimestamp: received.consensusTimestamp,
      hashscanUrl: received.hashscanUrl,
      payerAccountId: received.payerAccountId,
    };
    bids.set(m.roundId, [...(bids.get(m.roundId) ?? []), record]);
    return { ...state, bids, seen };
  }
  return { ...state, seen };
}

/** The Mayday with the highest sequence number for a loan, or null. */
export function latestMaydayForLoan(state: StreamState, loanId: string): MaydayRecord | null {
  let best: [number, MaydayRecord] | null = null;
  for (const [seq, rec] of state.maydays) {
    if (rec.call.loanId === loanId && (!best || seq > best[0])) best = [seq, rec];
  }
  return best ? best[1] : null;
}

export interface ResolveContext {
  /** drand client, injected so tests run offline. Defaults to quicknet inside core. */
  client?: Parameters<typeof openBid>[1];
  /** On-chain round, when known. Supplies end time, commitments and the winner. */
  round: RoundView | null;
  /** End time to use when the round is not yet read (from the Mayday), unix seconds. */
  endTimeSec: number | null;
  agentName?: (address: string) => string;
  nowMs: number;
}

function view(rec: BidRecord, ctx: ResolveContext, extra: Pick<BidView, 'state'> & Partial<BidView>): BidView {
  return {
    id: String(rec.sequenceNumber),
    agentName: ctx.agentName ? ctx.agentName(rec.bidder) : shortAddress(rec.bidder),
    agentAccount: rec.payerAccountId ?? rec.bidder,
    ciphertext: rec.ciphertext,
    hashscanUrl: rec.hashscanUrl,
    sequenceNumber: rec.sequenceNumber,
    ...extra,
  };
}

/**
 * Turns one sealed bid into a bid card. Before the round ends it stays sealed without calling drand.
 * After the end it decrypts in the browser; a bid that fails to open, does not decode, names another
 * round or bidder, arrived late, or does not match its on-chain commitment is shown invalid with the reason.
 */
export async function resolveBid(rec: BidRecord, ctx: ResolveContext): Promise<BidView> {
  const end = ctx.round?.endTime ?? ctx.endTimeSec;
  if (end === null || ctx.nowMs < end * 1000) return view(rec, ctx, { state: 'sealed' });

  let payload: Uint8Array;
  try {
    payload = await openBid(rec.ciphertext, ctx.client);
  } catch (err) {
    if (err instanceof TooEarlyError) return view(rec, ctx, { state: 'sealed' });
    return view(rec, ctx, { state: 'invalid', invalidReason: 'Could not decrypt: not a valid sealed bid' });
  }
  const decoded = decodeBid(payload);
  if (!decoded.ok) return view(rec, ctx, { state: 'invalid', invalidReason: `Malformed bid: ${decoded.error}` });
  const bid = decoded.bid;
  if (bid.roundId.toString() !== rec.roundId) {
    return view(rec, ctx, { state: 'invalid', invalidReason: 'Bid was sealed for a different round' });
  }
  if (bid.bidder.toLowerCase() !== rec.bidder.toLowerCase()) {
    return view(rec, ctx, { state: 'invalid', invalidReason: 'Bidder in the payload differs from the message bidder' });
  }
  if (isLateBid({ consensusTimestamp: rec.consensusTimestamp }, end)) {
    return view(rec, ctx, { state: 'invalid', invalidReason: 'Posted after the round ended' });
  }
  const onChain = ctx.round?.commitments[rec.bidder.toLowerCase()];
  if (ctx.round) {
    if (!onChain) return view(rec, ctx, { state: 'invalid', invalidReason: 'No on-chain commitment for this bidder' });
    if (commitment(bid).toLowerCase() !== onChain.toLowerCase()) {
      return view(rec, ctx, {
        state: 'invalid',
        invalidReason: 'Commitment mismatch: the decrypted bid does not hash to its on-chain commitment',
      });
    }
  }
  const winner = ctx.round?.winner;
  const state = winner ? (winner.bidder.toLowerCase() === rec.bidder.toLowerCase() ? 'won' : 'lost') : 'revealed';
  return view(rec, ctx, { state, feeBps: bid.bps });
}

export function resolveBids(records: readonly BidRecord[], ctx: ResolveContext): Promise<BidView[]> {
  return Promise.all(records.map((r) => resolveBid(r, ctx)));
}
