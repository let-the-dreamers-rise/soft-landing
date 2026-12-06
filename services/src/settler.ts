/**
 * Settler (Requirements 6.8, 7.7, 8.4, 8.11, 15.3, 16.1).
 *
 * For every round announced on the Bid_Topic it:
 *
 * 1. collects the Sealed_Bids posted for that round;
 * 2. once bidding has ended and the drand beacon is out, decrypts each bid with tlock, drops bids
 *    whose consensus timestamp is after the end time, checks the decoded payload against the bidder's
 *    on-chain commitment, and calls `reveal` for each match;
 * 3. after the Reveal_Window, calls `finalize`; for a Liquidation_Auction it then settles, or runs
 *    the Backstop_Liquidation at Max_Bonus when no valid bid is left;
 * 4. for a Rescue_Round, after the Consent_Window, calls `settleAuto` when the mandate allows it,
 *    otherwise `closeRound` once the auto-settle grace has passed.
 *
 * Nothing here is trusted by the pool: every step is permissionless and checked on-chain, so any
 * account can run its own Settler from public topic data (Requirement 7.9).
 */
import {
  SealedBidFormatError,
  TooEarlyError,
  decodeBid,
  isLateBid,
  openBid,
  type MaydayMessage,
  type PoolClient,
  type ReceivedMessage,
  type SealedBidMessage,
} from '@soft-landing/core';
import type { ChainClient } from 'tlock-js';
import type { Address, Hex } from 'viem';
import type { Bus } from './bus.js';
import { errMsg, type Log } from './watcher.js';

/**
 * Seconds the Settler waits past each on-chain deadline before acting. Hashio estimates gas against
 * the latest block, whose timestamp trails the wall clock by a block or two; acting on the exact second
 * made the first reveal and finalize revert in the first live run.
 */
export const CHAIN_MARGIN_SEC = 3;

/** A reveal that fails for a network or timing reason is retried this many times before the bid is rejected. */
export const MAX_REVEAL_ATTEMPTS = 3;

/** Seconds after the Consent_Window during which `closeRound` waits for `settleAuto` (pool AUTO_SETTLE_GRACE). */
export const AUTO_SETTLE_GRACE_SEC = 30;

export type SettlerPool = Pick<
  PoolClient,
  | 'getRound'
  | 'getBids'
  | 'getLoan'
  | 'healthFactor'
  | 'reveal'
  | 'finalize'
  | 'settleAuto'
  | 'closeRound'
  | 'settleLiquidation'
  | 'backstopLiquidation'
  | 'approve'
  | 'waitFor'
>;

export type InvalidBid = { bidder: string; reason: string; hashscanUrl: string };

export type SettlerEvent =
  | { kind: 'revealed'; roundId: bigint; bidder: Address; feeBps: number; txHash: Hex }
  | { kind: 'invalid_bid'; roundId: bigint; bid: InvalidBid }
  | { kind: 'finalized'; roundId: bigint; txHash: Hex }
  | { kind: 'settled'; roundId: bigint; how: 'settleAuto' | 'settleLiquidation' | 'backstopLiquidation'; txHash: Hex }
  | { kind: 'closed'; roundId: bigint; txHash: Hex }
  | { kind: 'done'; roundId: bigint; state: string }
  | { kind: 'error'; roundId: bigint; step: string; error: string };

type Tracked = {
  roundId: bigint;
  kind: 'rescue' | 'liquidation';
  endTime: number;
  drandRound: number;
  sealed: ReceivedMessage<SealedBidMessage>[];
  /** Bidders already handled (revealed or rejected), lowercased. */
  handled: Set<string>;
  /** Failed reveal attempts per bidder, lowercased. */
  attempts: Map<string, number>;
  decrypted: boolean;
  done: boolean;
};

export type SettlerOptions = {
  pool: SettlerPool;
  bus: Bus;
  /** drand client for tlock decryption. Default: quicknet over HTTP. */
  drand?: ChainClient;
  /** Unix seconds. Default: wall clock. Use chain time where it differs. */
  now?: () => number;
  /** Seconds past each deadline before acting. Default {@link CHAIN_MARGIN_SEC}; tests on a fake clock use 0. */
  chainMarginSec?: number;
  /** Run the Backstop_Liquidation when an auction has no valid bid. Needs tUSD in the settler account. */
  backstop?: boolean;
  intervalMs?: number;
  log?: Log;
  onEvent?: (e: SettlerEvent) => void;
};

export class Settler {
  readonly rounds = new Map<string, Tracked>();
  /** Bids that arrived before their Mayday (mirror pages can interleave). */
  private orphanBids = new Map<string, ReceivedMessage<SealedBidMessage>[]>();
  readonly invalid = new Map<string, InvalidBid[]>();
  private sub: { stop(): void } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private busy = false;

  constructor(private readonly o: SettlerOptions) {}

  private now(): number {
    return this.o.now ? this.o.now() : Date.now() / 1000;
  }

  private emit(e: SettlerEvent): void {
    this.o.onEvent?.(e);
    const { kind, roundId, ...rest } = e as { kind: string; roundId: bigint } & Record<string, unknown>;
    this.o.log?.(`settler.${kind}`, { roundId: roundId.toString(), ...JSON.parse(JSON.stringify(rest, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) });
  }

  /** Feed one Bid_Topic message. */
  onMessage(m: ReceivedMessage): void {
    const msg = m.message;
    if (msg.type === 'mayday') {
      this.track(msg);
    } else if (msg.type === 'bid') {
      const t = this.rounds.get(msg.roundId);
      const bid = m as ReceivedMessage<SealedBidMessage>;
      if (t) t.sealed.push(bid);
      else {
        const list = this.orphanBids.get(msg.roundId) ?? [];
        list.push(bid);
        this.orphanBids.set(msg.roundId, list);
      }
    }
  }

  private track(msg: MaydayMessage): void {
    if (this.rounds.has(msg.roundId)) return;
    this.rounds.set(msg.roundId, {
      roundId: BigInt(msg.roundId),
      kind: msg.kind,
      endTime: msg.endTime,
      drandRound: msg.drandRound,
      sealed: this.orphanBids.get(msg.roundId) ?? [],
      handled: new Set(),
      attempts: new Map(),
      decrypted: false,
      done: false,
    });
    this.orphanBids.delete(msg.roundId);
  }

  private reject(t: Tracked, m: ReceivedMessage<SealedBidMessage>, reason: string): void {
    const bid: InvalidBid = { bidder: m.message.bidder, reason, hashscanUrl: m.hashscanUrl };
    const list = this.invalid.get(t.roundId.toString()) ?? [];
    list.push(bid);
    this.invalid.set(t.roundId.toString(), list);
    this.emit({ kind: 'invalid_bid', roundId: t.roundId, bid });
  }

  /** Decrypts and reveals every bid of a round. Returns false if the beacon is not out yet. */
  private async revealAll(t: Tracked): Promise<boolean> {
    const { pool } = this.o;
    const onChain = await pool.getBids(t.roundId);
    // Consensus order, so the first valid sealed bid per bidder counts.
    const sealed = [...t.sealed].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
    let retry = false;
    for (const m of sealed) {
      const bidderKey = m.message.bidder.toLowerCase();
      if (t.handled.has(bidderKey)) continue;
      if (isLateBid(m, t.endTime)) {
        this.reject(t, m, `late: consensus timestamp ${m.consensusTimestamp} is after the round end ${t.endTime}`);
        continue;
      }
      let bytes: Uint8Array;
      try {
        bytes = await openBid(m.message.ct, this.o.drand);
      } catch (e) {
        if (e instanceof TooEarlyError) return false;
        if (!(e instanceof SealedBidFormatError) && isTransient(e)) {
          // drand relay hiccup (HTTP 5xx, timeout): try this bid again on the next tick.
          retry = true;
          this.emit({ kind: 'error', roundId: t.roundId, step: 'decrypt', error: errMsg(e) });
          continue;
        }
        this.reject(t, m, `cannot decrypt: ${errMsg(e)}`);
        continue;
      }
      const d = decodeBid(bytes);
      if (!d.ok) {
        this.reject(t, m, `bad payload: ${d.error}`);
        continue;
      }
      const bid = d.bid;
      if (bid.roundId !== t.roundId) {
        this.reject(t, m, `payload is for round ${bid.roundId}, not ${t.roundId}`);
        continue;
      }
      if (bid.kind !== t.kind) {
        this.reject(t, m, `payload kind ${bid.kind} does not match a ${t.kind} round`);
        continue;
      }
      if (bid.bidder.toLowerCase() !== bidderKey) {
        this.reject(t, m, `payload bidder ${bid.bidder} differs from the posting bidder ${m.message.bidder}`);
        continue;
      }
      const committed = onChain.find((b) => b.bidder.toLowerCase() === bidderKey);
      if (!committed) {
        this.reject(t, m, 'no on-chain commitment from this bidder');
        continue;
      }
      if (committed.status !== 'Committed') {
        t.handled.add(bidderKey); // someone else already revealed it
        continue;
      }
      try {
        const txHash = await pool.reveal(t.roundId, bid.bidder, bid.bps, bid.salt);
        const rc = await pool.waitFor(txHash);
        if (rc.status !== 'success') throw new Error(`reveal reverted (tx ${txHash})`);
        t.handled.add(bidderKey);
        this.emit({ kind: 'revealed', roundId: t.roundId, bidder: bid.bidder, feeBps: bid.bps, txHash });
      } catch (e) {
        // Timing or network failures are retried; a commitment mismatch stays rejected after the last try.
        const n = (t.attempts.get(bidderKey) ?? 0) + 1;
        t.attempts.set(bidderKey, n);
        if (n < MAX_REVEAL_ATTEMPTS && !/CommitmentMismatch|AlreadyRevealed/.test(errMsg(e))) {
          retry = true;
          this.emit({ kind: 'error', roundId: t.roundId, step: 'reveal', error: `attempt ${n}: ${errMsg(e)}` });
          continue;
        }
        this.reject(t, m, `reveal failed: ${errMsg(e)}`);
      }
    }
    return !retry;
  }

  private async send(t: Tracked, step: string, fn: () => Promise<Hex>): Promise<Hex | null> {
    try {
      const txHash = await fn();
      const rc = await this.o.pool.waitFor(txHash);
      if (rc.status !== 'success') throw new Error(`${step} reverted (tx ${txHash})`);
      return txHash;
    } catch (e) {
      this.emit({ kind: 'error', roundId: t.roundId, step, error: errMsg(e) });
      return null;
    }
  }

  /** Advances one round by as many steps as its timing allows. */
  async step(t: Tracked): Promise<void> {
    const { pool } = this.o;
    // Compare against deadlines shifted by CHAIN_MARGIN_SEC, so the next block is surely past them.
    const now = this.now() - (this.o.chainMarginSec ?? CHAIN_MARGIN_SEC);
    if (now < t.endTime) return;
    let round = await pool.getRound(t.roundId);
    if (round.state !== 'Open') {
      t.done = true;
      this.emit({ kind: 'done', roundId: t.roundId, state: round.state });
      return;
    }
    if (!t.decrypted && now < round.revealEnd) {
      t.decrypted = await this.revealAll(t);
      return;
    }
    if (now < round.revealEnd) return;

    if (!round.finalized) {
      const tx = await this.send(t, 'finalize', () => pool.finalize(t.roundId));
      if (tx) this.emit({ kind: 'finalized', roundId: t.roundId, txHash: tx });
      round = await pool.getRound(t.roundId);
      if (round.state !== 'Open') return;
    }

    if (t.kind === 'liquidation') {
      if (round.winner !== 255) {
        const tx = await this.send(t, 'settleLiquidation', () => pool.settleLiquidation(t.roundId));
        if (tx) this.emit({ kind: 'settled', roundId: t.roundId, how: 'settleLiquidation', txHash: tx });
        round = await pool.getRound(t.roundId);
      }
      // Only on a finalized read: a stale read right after finalize shows no winner yet.
      if (round.state === 'Open' && round.finalized && round.winner === 255 && this.o.backstop) {
        const loan = await pool.getLoan(round.loanId);
        const ok = await this.send(t, 'approve', () => pool.approve('tUSD', loan.debt));
        if (ok) {
          const tx = await this.send(t, 'backstopLiquidation', () => pool.backstopLiquidation(t.roundId));
          if (tx) this.emit({ kind: 'settled', roundId: t.roundId, how: 'backstopLiquidation', txHash: tx });
        }
      }
      return;
    }

    // Rescue: the borrower (or Agent_Delegate) accepts during the Consent_Window, from the phone.
    if (now < round.consentEnd) return;
    const loan = await pool.getLoan(round.loanId);
    const hf = await pool.healthFactor(round.loanId);
    const auto = autoAcceptApplies(loan.mandate, hf);
    if (auto && round.winner !== 255) {
      const tx = await this.send(t, 'settleAuto', () => pool.settleAuto(t.roundId));
      if (tx) this.emit({ kind: 'settled', roundId: t.roundId, how: 'settleAuto', txHash: tx });
      return;
    }
    if (!auto || now >= round.consentEnd + AUTO_SETTLE_GRACE_SEC) {
      const tx = await this.send(t, 'closeRound', () => pool.closeRound(t.roundId));
      if (tx) this.emit({ kind: 'closed', roundId: t.roundId, txHash: tx });
    }
  }

  /** One pass over every tracked round. */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const t of this.rounds.values()) {
        if (t.done) continue;
        try {
          await this.step(t);
        } catch (e) {
          this.emit({ kind: 'error', roundId: t.roundId, step: 'step', error: errMsg(e) });
        }
      }
    } finally {
      this.busy = false;
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.sub = this.o.bus.subscribe((m) => this.onMessage(m));
    const loop = async () => {
      if (!this.running) return;
      await this.tick();
      if (this.running) this.timer = setTimeout(loop, this.o.intervalMs ?? 1000);
    };
    void loop();
  }

  stop(): void {
    this.running = false;
    this.sub?.stop();
    if (this.timer) clearTimeout(this.timer);
  }
}

/** Network-type failures worth retrying (drand relay 5xx, resets, timeouts). */
export function isTransient(e: unknown): boolean {
  const m = errMsg(e);
  return /got 5\d\d|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|timed? ?out|network/i.test(m);
}

/** True when the HF is at or below Auto_Accept_HF and auto-accept is on. Exposed for the UI and tests. */
export function autoAcceptApplies(m: { autoAccept: boolean; autoAcceptHF: bigint }, hf: bigint): boolean {
  return m.autoAccept && hf <= m.autoAcceptHF;
}
