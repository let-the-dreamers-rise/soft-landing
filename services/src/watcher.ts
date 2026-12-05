/**
 * Watcher (Requirements 4.5, 4.6, 15.1).
 *
 * Polls every loan. When a loan's Health_Factor is in [1, 1.05) and no round is open, it opens a
 * Rescue_Round; when HF < 1 and no round is open, it opens a Liquidation_Auction. After each open
 * it publishes a Mayday {roundId, loanId, endTime, drandRound, kind} to the Bid_Topic.
 *
 * With the default 2 s poll and one block of confirmation, the open transaction goes out well
 * inside the 10 s required by Requirement 4.5. The Watcher holds no special rights: every call it
 * makes is permissionless on the pool.
 */
import { WAD, type MaydayMessage, type PoolClient } from '@soft-landing/core';
import type { Bus, Published } from './bus.js';

export const RESCUE_THRESHOLD_WAD = (105n * WAD) / 100n;

export type WatcherPool = Pick<
  PoolClient,
  'loanCount' | 'getLoan' | 'healthFactor' | 'getRound' | 'openRescueRound' | 'openLiquidation' | 'waitFor'
>;

export type Log = (event: string, data?: Record<string, unknown>) => void;

export type WatcherEvent =
  | { kind: 'opened'; roundKind: 'rescue' | 'liquidation'; loanId: bigint; roundId: bigint; txHash: string; mayday: MaydayMessage; published: Published }
  | { kind: 'error'; loanId: bigint; error: string };

export type WatcherOptions = {
  pool: WatcherPool;
  bus: Bus;
  intervalMs?: number;
  log?: Log;
  onEvent?: (e: WatcherEvent) => void;
};

/** What the Watcher should do for one loan, from its state. Pure, for tests. */
export function watcherAction(loan: { debt: bigint; openRoundId: bigint }, hf: bigint): 'none' | 'rescue' | 'liquidation' {
  if (loan.debt === 0n || loan.openRoundId !== 0n) return 'none';
  if (hf < WAD) return 'liquidation';
  if (hf < RESCUE_THRESHOLD_WAD) return 'rescue';
  return 'none';
}

export class Watcher {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private readonly inFlight = new Set<bigint>();
  /** Rounds already announced, so a restart or a slow receipt never double-publishes. */
  readonly announced = new Set<bigint>();

  constructor(private readonly o: WatcherOptions) {}

  /** One pass over all loans. Returns the rounds it opened. */
  async tick(): Promise<WatcherEvent[]> {
    const { pool } = this.o;
    const events: WatcherEvent[] = [];
    const n = await pool.loanCount();
    const ids: bigint[] = [];
    for (let id = 1n; id <= n; id++) ids.push(id);
    await Promise.all(
      ids.map(async (loanId) => {
        if (this.inFlight.has(loanId)) return;
        this.inFlight.add(loanId);
        try {
          const loan = await pool.getLoan(loanId);
          if (loan.debt === 0n) return;
          const hf = await pool.healthFactor(loanId);
          const action = watcherAction(loan, hf);
          if (action === 'none') return;
          const ev = await this.open(loanId, action);
          if (ev) events.push(ev);
        } catch (e) {
          const ev: WatcherEvent = { kind: 'error', loanId, error: errMsg(e) };
          events.push(ev);
          this.o.onEvent?.(ev);
          this.o.log?.('watcher.error', { loanId: loanId.toString(), error: errMsg(e) });
        } finally {
          this.inFlight.delete(loanId);
        }
      }),
    );
    return events;
  }

  private async open(loanId: bigint, action: 'rescue' | 'liquidation'): Promise<WatcherEvent | null> {
    const { pool, bus } = this.o;
    const txHash = action === 'rescue' ? await pool.openRescueRound(loanId) : await pool.openLiquidation(loanId);
    const receipt = await pool.waitFor(txHash);
    if (receipt.status !== 'success') throw new Error(`open ${action} round reverted (tx ${txHash})`);
    const loan = await pool.getLoan(loanId);
    const roundId = loan.openRoundId;
    if (roundId === 0n || this.announced.has(roundId)) return null;
    const round = await pool.getRound(roundId);
    const mayday: MaydayMessage = {
      type: 'mayday',
      v: 1,
      roundId: roundId.toString(),
      loanId: loanId.toString(),
      endTime: round.endTime,
      drandRound: round.drandRound,
      kind: action,
    };
    this.announced.add(roundId);
    const published = await bus.publish(mayday);
    const ev: WatcherEvent = { kind: 'opened', roundKind: action, loanId, roundId, txHash, mayday, published };
    this.o.log?.('watcher.opened', { kind: action, loanId: loanId.toString(), roundId: roundId.toString(), tx: txHash, mayday: published.hashscanUrl });
    this.o.onEvent?.(ev);
    return ev;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = async () => {
      if (!this.running) return;
      try {
        await this.tick();
      } catch (e) {
        this.o.log?.('watcher.tick_failed', { error: errMsg(e) });
      }
      if (this.running) this.timer = setTimeout(loop, this.o.intervalMs ?? 2000);
    };
    void loop();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }
}

export function errMsg(e: unknown): string {
  if (e && typeof e === 'object' && 'shortMessage' in e && typeof (e as { shortMessage: unknown }).shortMessage === 'string') {
    return (e as { shortMessage: string }).shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}
