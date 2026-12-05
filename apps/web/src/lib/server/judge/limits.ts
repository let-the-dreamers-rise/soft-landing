/**
 * Judge_Mode limits (Req 13.4): at most 3 loans per visitor per 24 h, and a daily testnet HBAR
 * budget for the project account. In memory, per server instance: a restart or a second instance
 * resets the counts, which is acceptable for testnet HBAR and documented in the README.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const LOANS_PER_DAY = 3;
export const CRASHES_PER_DAY = 6;

export type LimitResult = { ok: true } | { ok: false; reason: 'loan_limit' | 'crash_limit' | 'budget' };

export interface JudgeLimiterOptions {
  /** Daily spend cap in tinybars (1 HBAR = 1e8 tinybars). */
  dailyBudgetTinybar: bigint;
  loansPerDay?: number;
  crashesPerDay?: number;
}

export class JudgeLimiter {
  private loans = new Map<string, number[]>();
  private crashes = new Map<string, number[]>();
  private spend: { at: number; tinybar: bigint }[] = [];
  private readonly loansPerDay: number;
  private readonly crashesPerDay: number;

  constructor(private readonly opts: JudgeLimiterOptions) {
    this.loansPerDay = opts.loansPerDay ?? LOANS_PER_DAY;
    this.crashesPerDay = opts.crashesPerDay ?? CRASHES_PER_DAY;
  }

  private recent(map: Map<string, number[]>, key: string, now: number): number[] {
    const list = (map.get(key) ?? []).filter((t) => now - t < DAY_MS);
    map.set(key, list);
    return list;
  }

  /** Spend in the last 24 h, tinybars. */
  spent(now: number): bigint {
    this.spend = this.spend.filter((s) => now - s.at < DAY_MS);
    return this.spend.reduce((a, s) => a + s.tinybar, 0n);
  }

  /** Checks and, if allowed, records a loan for `client` costing up to `estimateTinybar`. */
  reserveLoan(client: string, now: number, estimateTinybar: bigint): LimitResult {
    const list = this.recent(this.loans, client, now);
    if (list.length >= this.loansPerDay) return { ok: false, reason: 'loan_limit' };
    if (this.spent(now) + estimateTinybar > this.opts.dailyBudgetTinybar) return { ok: false, reason: 'budget' };
    list.push(now);
    this.spend.push({ at: now, tinybar: estimateTinybar });
    return { ok: true };
  }

  reserveCrash(client: string, now: number, estimateTinybar: bigint): LimitResult {
    const list = this.recent(this.crashes, client, now);
    if (list.length >= this.crashesPerDay) return { ok: false, reason: 'crash_limit' };
    if (this.spent(now) + estimateTinybar > this.opts.dailyBudgetTinybar) return { ok: false, reason: 'budget' };
    list.push(now);
    this.spend.push({ at: now, tinybar: estimateTinybar });
    return { ok: true };
  }

  /** Gives back a reservation whose chain work failed, so a visitor is not charged for our error. */
  release(kind: 'loan' | 'crash', client: string, at: number, estimateTinybar: bigint): void {
    const map = kind === 'loan' ? this.loans : this.crashes;
    const list = map.get(client);
    const i = list?.lastIndexOf(at) ?? -1;
    if (list && i >= 0) list.splice(i, 1);
    const j = this.spend.findIndex((s) => s.at === at && s.tinybar === estimateTinybar);
    if (j >= 0) this.spend.splice(j, 1);
  }
}
