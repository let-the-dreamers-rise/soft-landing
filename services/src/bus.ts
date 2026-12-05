/**
 * Bid_Topic transport for the services process.
 *
 * {@link HcsBus} is the real one: `submitMessage` through `@hiero-ledger/sdk` and a mirror-node poll
 * (about 1 s) through `pollTopic`, both from `@soft-landing/core`. {@link MemoryBus} has the same
 * interface for tests and for the local anvil run, and stamps each message with a consensus-style
 * timestamp so late-bid rules still apply.
 */
import type { Client } from '@hiero-ledger/sdk';
import {
  hashscanMessageUrl,
  pollTopic,
  submitMessage,
  type HcsMessage,
  type ReceivedMessage,
} from '@soft-landing/core';

/** Where a published message landed. */
export type Published = { consensusTimestamp: string; sequenceNumber: number; hashscanUrl: string; transactionId?: string };

export type MessageHandler = (m: ReceivedMessage) => void | Promise<void>;

export interface Bus {
  readonly topicId: string;
  publish(msg: HcsMessage, client?: Client): Promise<Published>;
  /** Calls `handler` for every message on the topic, in consensus order, until `stop()`. */
  subscribe(handler: MessageHandler): { stop(): void };
}

/** Bid_Topic on Hedera testnet. `client` pays for submits unless a per-call client is passed. */
export class HcsBus implements Bus {
  constructor(
    readonly topicId: string,
    private readonly client: Client,
    private readonly opts: { afterTimestamp?: string; intervalMs?: number; onError?: (e: unknown) => void } = {},
  ) {}

  async publish(msg: HcsMessage, client?: Client): Promise<Published> {
    const r = await submitMessage(client ?? this.client, this.topicId, msg);
    return { consensusTimestamp: r.consensusTimestamp, sequenceNumber: r.sequenceNumber, hashscanUrl: r.hashscanUrl, transactionId: r.transactionId };
  }

  subscribe(handler: MessageHandler): { stop(): void } {
    const ac = new AbortController();
    // Start from "now" by default so a restart does not replay old rounds.
    const after = this.opts.afterTimestamp ?? `${Math.floor(Date.now() / 1000) - 120}.000000000`;
    void pollTopic(this.topicId, handler, {
      afterTimestamp: after,
      intervalMs: this.opts.intervalMs ?? 1000,
      signal: ac.signal,
      onError: (e) => this.opts.onError?.(e),
    });
    return { stop: () => ac.abort() };
  }
}

/** In-process topic with the same semantics. Timestamps come from `now()` (unix seconds, fractional). */
export class MemoryBus implements Bus {
  readonly topicId: string;
  readonly messages: ReceivedMessage[] = [];
  private handlers = new Set<MessageHandler>();
  private lastNanos = 0n;

  constructor(opts: { topicId?: string; now?: () => number } = {}) {
    this.topicId = opts.topicId ?? '0.0.0';
    this.now = opts.now ?? (() => Date.now() / 1000);
  }
  private readonly now: () => number;

  async publish(msg: HcsMessage): Promise<Published> {
    let nanos = BigInt(Math.floor(this.now() * 1e9));
    if (nanos <= this.lastNanos) nanos = this.lastNanos + 1n;
    this.lastNanos = nanos;
    const ts = `${nanos / 1_000_000_000n}.${(nanos % 1_000_000_000n).toString().padStart(9, '0')}`;
    const sequenceNumber = this.messages.length + 1;
    const received: ReceivedMessage = {
      topicId: this.topicId,
      message: structuredClone(msg),
      consensusTimestamp: ts,
      sequenceNumber,
      hashscanUrl: hashscanMessageUrl(this.topicId, sequenceNumber),
      payerAccountId: null,
      chunks: 1,
    };
    this.messages.push(received);
    for (const h of [...this.handlers]) await h(received);
    return { consensusTimestamp: ts, sequenceNumber, hashscanUrl: received.hashscanUrl };
  }

  /** Inject a recorded message as-is (for replaying fixtures). */
  async inject(m: ReceivedMessage): Promise<void> {
    this.messages.push(m);
    for (const h of [...this.handlers]) await h(m);
  }

  subscribe(handler: MessageHandler): { stop(): void } {
    for (const m of this.messages) void handler(m);
    this.handlers.add(handler);
    return { stop: () => this.handlers.delete(handler) };
  }
}
