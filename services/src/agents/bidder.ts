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
import { WAD, type Loan, type MaydayMessage, type PoolClient, type ReceivedMessage, type Round } from '@soft-landing/core';
import type { Address } from 'viem';
import type { Bus } from '../bus.js';
import { errMsg, type Log } from '../watcher.js';
import { createTools, runTool, type ApproveRaw, type CommitRaw, type SealRaw, type ToolDeps } from './tools.js';

export type Role = 'rescuer' | 'liquidator';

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
  }

  stop(): void {
    this.sub?.stop();
  }
}

// ---------------------------------------------------------------------------
// Deterministic strategies (documented in the README "How the agents decide")
// ---------------------------------------------------------------------------

const clampBps = (x: number, max: number, min = 0) => Math.max(min, Math.min(max, Math.round(x)));

/** Absolute mean step of recent prices, as a fraction (0.01 is 1 % per observation). */
export function realisedMove(history: readonly bigint[]): number {
  if (history.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < history.length; i++) {
    const a = Number(history[i - 1]!) || 1;
    sum += Math.abs(Number(history[i]!) - a) / a;
  }
  return sum / (history.length - 1);
}

/** How far the HF sits below the rescue threshold, from 0 (HF 1.05) to 1 (HF 1.00 or lower). */
export function urgency(hf: bigint): number {
  const x = Number(((105n * WAD) / 100n - hf) * 10_000n / WAD) / 500;
  return Math.max(0, Math.min(1, x));
}

/** Rescuer 1: bids a quarter of the cap, never under 20 bps, to win on price. */
export const undercutter: Strategy = {
  id: 'undercutter',
  description: 'Bids a quarter of the borrower\u2019s fee cap (at least 20 bps) to win most rounds on price.',
  decide(ctx) {
    if (ctx.maxBps < 20) return { bid: false, rationale: `cap ${ctx.maxBps} bps is under the 20 bps floor`, source: 'deterministic' };
    const bps = clampBps(ctx.maxBps / 4, ctx.maxBps, 20);
    return { bid: true, bps, rationale: `quarter of the ${ctx.maxBps} bps cap`, source: 'deterministic' };
  },
};

/** Rescuer 2: a flat 60 bps margin, plus up to 40 bps for urgency. */
export const fixedMargin: Strategy = {
  id: 'fixed-margin',
  description: 'Charges a flat 60 bps margin plus up to 40 bps as the loan nears HF 1.0.',
  decide(ctx) {
    const raw = 60 + 40 * urgency(ctx.hf);
    if (raw > ctx.maxBps) return { bid: false, rationale: `needs ${Math.round(raw)} bps, cap is ${ctx.maxBps}`, source: 'deterministic' };
    return { bid: true, bps: clampBps(raw, ctx.maxBps), rationale: `60 bps margin + ${Math.round(40 * urgency(ctx.hf))} bps urgency`, source: 'deterministic' };
  },
};

/** Rescuer 3: prices the risk of holding the collateral: 30 bps plus 50x the recent per-tick price move. */
export const volatilityPriced: Strategy = {
  id: 'volatility-priced',
  description: 'Prices the fee off recent price moves: 30 bps plus 50x the mean per-tick move, capped at the mandate.',
  decide(ctx) {
    if (ctx.maxBps < 1) return { bid: false, rationale: 'fee cap is 0 bps', source: 'deterministic' };
    const move = realisedMove(ctx.priceHistory);
    const raw = 30 + 50 * move * 10_000;
    const bps = clampBps(raw, ctx.maxBps, 1);
    return { bid: true, bps, rationale: `30 bps + 50 x ${(move * 100).toFixed(3)} % mean move${raw > ctx.maxBps ? ', capped' : ''}`, source: 'deterministic' };
  },
};

/** Liquidator 1: a steady 300 bps discount. */
export const steadyDiscount: Strategy = {
  id: 'steady-discount',
  description: 'Asks a steady 300 bps liquidation discount, leaving 700 bps of the bonus for the borrower.',
  decide(ctx) {
    return { bid: true, bps: clampBps(300, ctx.maxBps), rationale: 'steady 300 bps discount', source: 'deterministic' };
  },
};

/** Liquidator 2: a larger discount the deeper the loan is under water (more price risk to absorb). */
export const depthPriced: Strategy = {
  id: 'depth-priced',
  description: 'Asks 150 bps plus 50 bps per 1 % the HF sits below 1.0, capped at Max_Bonus.',
  decide(ctx) {
    const below = ctx.hf >= WAD ? 0 : Number(((WAD - ctx.hf) * 10_000n) / WAD) / 100;
    const bps = clampBps(150 + 50 * below, ctx.maxBps);
    return { bid: true, bps, rationale: `150 bps + 50 x ${below.toFixed(2)} % below HF 1`, source: 'deterministic' };
  },
};

export const RESCUER_STRATEGIES: readonly Strategy[] = [undercutter, fixedMargin, volatilityPriced];
export const LIQUIDATOR_STRATEGIES: readonly Strategy[] = [steadyDiscount, depthPriced];
