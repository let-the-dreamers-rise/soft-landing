/**
 * Agent revenue on the Agent_Ledger (Requirements 18.1, 18.4, 18.6).
 *
 * When a rescue or liquidation settles, the winning agent posts a revenue entry from its own account:
 *
 * - Rescue (`rescue_fee`): the collateral it received is worth `collateralOut x price`; it paid
 *   `repay` tUSD. Revenue is the difference, the fee portion.
 * - Liquidation (`liquidation_discount`): collateral received is `seized - borrowerRefund -
 *   protocolFee`; revenue is its value minus the debt it repaid.
 *
 * The payer is the loan's borrower, so revenue from a judge loan (borrowed by the project account)
 * is flagged Builder_Funded_Revenue by the Project_Account list, and revenue from a visitor's own
 * loan is External_Revenue. Amounts are in micro-USD at 1 tUSD = 1 USD and the SimulatedFeed price:
 * test tokens, labelled as such on the leaderboard.
 */
import { WAD, lendingPoolAbi } from '@soft-landing/core';
import { decodeEventLog, type Address, type Hex, type Log } from 'viem';
import type { LedgerEntryInput } from './ledger.js';

/** 18-decimal tUSD to micro-USD (1 tUSD = 1 USD, test token). Rounds down. */
export function tusdWeiToUsdMicros(wei: bigint): bigint {
  return wei / 10n ** 12n;
}

export type Settled =
  | { kind: 'rescue'; roundId: bigint; loanId: bigint; winner: Address; repay: bigint; collateralOut: bigint; txHash: Hex }
  | { kind: 'liquidation'; roundId: bigint; loanId: bigint; winner: Address; repay: bigint; received: bigint; txHash: Hex };

/** Decodes RescueSettled and LiquidationSettled logs. Other logs give null. */
export function decodeSettled(log: Pick<Log, 'data' | 'topics' | 'transactionHash'>): Settled | null {
  try {
    const ev = decodeEventLog({ abi: lendingPoolAbi, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
    const a = ev.args as unknown as Record<string, bigint | Address>;
    if (ev.eventName === 'RescueSettled') {
      return { kind: 'rescue', roundId: a['roundId'] as bigint, loanId: a['loanId'] as bigint, winner: a['winner'] as Address, repay: a['repay'] as bigint, collateralOut: a['collateralOut'] as bigint, txHash: log.transactionHash! };
    }
    if (ev.eventName === 'LiquidationSettled') {
      const received = (a['seized'] as bigint) - (a['borrowerRefund'] as bigint) - (a['protocolFee'] as bigint);
      return { kind: 'liquidation', roundId: a['roundId'] as bigint, loanId: a['loanId'] as bigint, winner: a['winner'] as Address, repay: a['repay'] as bigint, received, txHash: log.transactionHash! };
    }
  } catch {
    // not one of ours
  }
  return null;
}

/** The ledger entry for a settlement the agent won. Revenue is never negative; a loss is a cost. */
export function earningsEntry(s: Settled, agentAccountId: string, borrower: string, priceWad: bigint): LedgerEntryInput {
  const collateral = s.kind === 'rescue' ? s.collateralOut : s.received;
  const value = (collateral * priceWad) / WAD;
  const pnl = tusdWeiToUsdMicros(value) - tusdWeiToUsdMicros(s.repay);
  return {
    agent: agentAccountId,
    action: s.kind === 'rescue' ? 'rescue_fee' : 'liquidation_discount',
    revenue: pnl > 0n ? pnl : 0n,
    costs: pnl < 0n ? -pnl : 0n,
    txRef: s.txHash,
    payer: borrower,
  };
}

export type EarningsDeps = {
  /** Pool logs since `fromBlock` (inclusive). */
  getLogs(fromBlock: bigint): Promise<{ logs: Pick<Log, 'data' | 'topics' | 'transactionHash'>[]; toBlock: bigint }>;
  borrowerOf(loanId: bigint): Promise<string>;
  price(): Promise<bigint>;
  /** Our agents by lowercase EVM address: Hedera account and a ledger poster paying from that account. */
  agents: Map<string, { accountId: string; post(entry: LedgerEntryInput): Promise<unknown> }>;
  log?: (event: string, data: Record<string, unknown>) => void;
};

/** Polls the pool for settlements and posts each winning agent's revenue once. */
export class EarningsWatcher {
  private next: bigint | undefined;
  private readonly done = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;

  constructor(private readonly d: EarningsDeps, startBlock?: bigint) {
    this.next = startBlock;
  }

  async tick(): Promise<number> {
    const { logs, toBlock } = await this.d.getLogs(this.next ?? 0n);
    let posted = 0;
    for (const l of logs) {
      const s = decodeSettled(l);
      if (!s) continue;
      const key = `${s.kind}:${s.roundId}`;
      if (this.done.has(key)) continue;
      const agent = this.d.agents.get(s.winner.toLowerCase());
      if (!agent) {
        this.done.add(key); // another team's agent won: their ledger, not ours
        continue;
      }
      const [borrower, price] = await Promise.all([this.d.borrowerOf(s.loanId), this.d.price()]);
      const entry = earningsEntry(s, agent.accountId, borrower, price);
      await agent.post(entry);
      this.done.add(key);
      posted++;
      this.d.log?.('ledger.revenue', { agent: agent.accountId, action: entry.action, revenue: String(entry.revenue), costs: String(entry.costs), tx: s.txHash });
    }
    this.next = toBlock + 1n;
    return posted;
  }

  start(intervalMs = 5000): void {
    if (this.running) return;
    this.running = true;
    const loop = async () => {
      if (!this.running) return;
      try {
        await this.tick();
      } catch (e) {
        this.d.log?.('ledger.revenue_error', { error: (e as Error).message });
      }
      if (this.running) this.timer = setTimeout(loop, intervalMs);
    };
    void loop();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }
}
