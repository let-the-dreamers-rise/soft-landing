/**
 * Rescuer_Agents and Liquidator_Agents (Requirements 5.1 to 5.4, 15.2, 15.3).
 *
 * A {@link BidderAgent} listens for Mayday messages of its role, reads the live loan, round and price
 * from the pool, asks its strategy for a fee (rescue) or discount (liquidation), and, if it bids:
 *
 * 1. approves the pool for the tUSD it would repay (`soft_landing_approve_repay`);
 * 2. seals and posts its bid to the Bid_Topic (`soft_landing_seal_and_post_bid`);
 * 3. commits the bid hash to the pool (`soft_landing_commit_bid`),
 *
 * all through Hedera Agent Kit V4 tools and all before the round end time. Each agent signs with its
 * own Hedera account (an ECDSA account whose EVM alias is the bidder address).
 */
import { AgentMode, type Context } from '@hashgraph/hedera-agent-kit';
import type { Client } from '@hiero-ledger/sdk';
import { type Loan, type MaydayMessage, type PoolClient, type ReceivedMessage, type Round } from '@soft-landing/core';
import type { Address } from 'viem';
import type { Bus } from '../bus.js';
import { errMsg, type Log } from '../watcher.js';
import { createTools, runTool, type ApproveRaw, type CommitRaw, type SealRaw, type ToolDeps } from './tools.js';

export type Role = 'rescuer' | 'liquidator';

/** How often a strategy's paid inputs are refreshed (just under the reuse window in roundStrategy.ts). */
export const PREFETCH_INTERVAL_MS = 9 * 60_000;

/** What a strategy sees. All values are live reads taken when the Mayday arrived. */
export type BidContext = {
  role: Role;
  roundId: bigint;
  loanId: bigint;
  loan: Loan;
  round: Round;
  hf: bigint;
  priceWad: bigint;
  /** Fee cap for this round: the mandate's Max_Rescue_Fee snapshot, or Max_Bonus for a liquidation. */
  maxBps: number;
  secondsLeft: number;
  /** Recent prices seen by this agent (oldest first), for volatility-aware strategies. */
  priceHistory: readonly bigint[];
};

export type BidDecision =
  | { bid: true; bps: number; rationale: string; source: string }
  | { bid: false; rationale: string; source: string };

export type Strategy = {
  id: string;
  description: string;
  decide(ctx: BidContext): Promise<BidDecision> | BidDecision;
  /** Optional: buy inputs ahead of rounds (paid data). Called at start and on a timer. */
  prefetch?: () => Promise<unknown>;
};

export type BidderPool = Pick<PoolClient, 'getLoan' | 'getRound' | 'healthFactor' | 'price' | 'repayQuote' | 'approve' | 'commit' | 'waitFor'>;

export type BidderAgentOptions = {
  name: string;
  role: Role;
  /** The agent's Hedera account id, e.g. 0.0.12345 (shown in the UI as a HashScan link). */
  accountId: string;
  bidder: Address;
  strategy: Strategy;
  pool: BidderPool;
  bus: Bus;
  /** The agent's own Hedera client (operator = the agent's account). */
  hcsClient?: Client;
  toolDeps?: Partial<ToolDeps>;
  now?: () => number;
  /** Do not start a bid with less than this many seconds left (HCS + EVM confirmations). */
  minSecondsLeft?: number;
  log?: Log;
  onEvent?: (e: BidderEvent) => void;
};

export type BidderEvent =
  | { kind: 'decided'; agent: string; roundId: bigint; decision: BidDecision; ctx: BidContext }
  | { kind: 'bid_posted'; agent: string; roundId: bigint; bps: number; approve?: ApproveRaw; seal: SealRaw; commit: CommitRaw }
  | { kind: 'skipped'; agent: string; roundId: bigint; reason: string }
  | { kind: 'error'; agent: string; roundId: bigint; error: string };

export class BidderAgent {
  private readonly tools;
  private readonly context: Context;
  private readonly seen = new Set<string>();
  private readonly prices: bigint[] = [];
  private sub: { stop(): void } | undefined;
  private prefetchTimer: ReturnType<typeof setInterval> | undefined;

  constructor(readonly o: BidderAgentOptions) {
    this.tools = createTools({ pool: o.pool, bidder: o.bidder, bus: o.bus, hcsClient: o.hcsClient, ...o.toolDeps });
    this.context = { accountId: o.accountId, mode: AgentMode.AUTONOMOUS } as Context;
  }

  get name(): string {
    return this.o.name;
  }

  private now(): number {
    return this.o.now ? this.o.now() : Date.now() / 1000;
  }

  private emit(e: BidderEvent): void {
    this.o.onEvent?.(e);
    const { kind, ...rest } = e;
    this.o.log?.(`agent.${kind}`, JSON.parse(JSON.stringify(rest, (k, v) => (k === 'ctx' ? undefined : typeof v === 'bigint' ? v.toString() : v))));
  }

  /** Handles one Bid_Topic message. Resolves when this agent's bid (if any) is committed. */
  async onMessage(m: ReceivedMessage): Promise<void> {
    const msg = m.message;
    if (msg.type !== 'mayday') return;
    const wanted = this.o.role === 'rescuer' ? 'rescue' : 'liquidation';
    if (msg.kind !== wanted || this.seen.has(msg.roundId)) return;
    this.seen.add(msg.roundId);
    await this.handleMayday(msg);
  }

  async handleMayday(msg: MaydayMessage): Promise<void> {
    const roundId = BigInt(msg.roundId);
    const agent = this.o.name;
    try {
      const minLeft = this.o.minSecondsLeft ?? 8;
      if (msg.endTime - this.now() < minLeft) {
        this.emit({ kind: 'skipped', agent, roundId, reason: `only ${Math.floor(msg.endTime - this.now())} s left` });
        return;
      }
      const { pool } = this.o;
      const [round, priceWad] = await Promise.all([pool.getRound(roundId), pool.price()]);
      const loanId = round.loanId;
      const [loan, hf] = await Promise.all([pool.getLoan(loanId), pool.healthFactor(loanId)]);
      this.prices.push(priceWad);
      if (this.prices.length > 32) this.prices.shift();
      const ctx: BidContext = {
        role: this.o.role,
        roundId,
        loanId,
        loan,
        round,
        hf,
        priceWad,
        maxBps: round.maxFeeBps,
        secondsLeft: msg.endTime - this.now(),
        priceHistory: [...this.prices],
      };
      const decision = await this.o.strategy.decide(ctx);
      this.emit({ kind: 'decided', agent, roundId, decision, ctx });
      if (!decision.bid) return;
      if (!Number.isInteger(decision.bps) || decision.bps < 0 || decision.bps > ctx.maxBps) {
        throw new Error(`strategy returned ${decision.bps} bps, outside 0..${ctx.maxBps}`);
      }

      // The repay this agent must fund if it wins: the rescue repay to Target_HF, or the whole debt.
      const repay = this.o.role === 'rescuer' ? await pool.repayQuote(loanId, decision.bps) : loan.debt;
      const client = (this.o.hcsClient ?? {}) as Client;
      const [approve, seal] = await Promise.all([
        runTool<ApproveRaw>(this.tools.approve, client, this.context, { amount: repay.toString() }),
        runTool<SealRaw>(this.tools.seal, client, this.context, {
          kind: msg.kind,
          roundId: msg.roundId,
          bps: decision.bps,
          drandRound: msg.drandRound,
        }),
      ]);
      const commit = await runTool<CommitRaw>(this.tools.commit, client, this.context, { roundId: msg.roundId, commitment: seal.commitment });
      this.emit({ kind: 'bid_posted', agent, roundId, bps: decision.bps, approve, seal, commit });
    } catch (e) {
      this.emit({ kind: 'error', agent, roundId, error: errMsg(e) });
    }
  }

  start(): void {
    this.sub = this.o.bus.subscribe((m) => this.onMessage(m));
    const pre = this.o.strategy.prefetch;
    if (pre) {
      const run = () => void pre().catch(() => {});
      run();
      this.prefetchTimer = setInterval(run, PREFETCH_INTERVAL_MS);
      this.prefetchTimer.unref?.();
    }
  }

  stop(): void {
    this.sub?.stop();
    if (this.prefetchTimer) clearInterval(this.prefetchTimer);
  }
}
