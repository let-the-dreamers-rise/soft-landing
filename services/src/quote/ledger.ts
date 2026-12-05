import type { LedgerSink, QuoteSaleEntry, RevenueFlag } from './types.js';

const HEDERA_ID = /^\d+\.\d+\.\d+$/;
const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;

/** Lowercases EVM addresses so the same account always compares equal. Hedera ids are kept as written. */
export function normalizeAccount(account: string): string {
  const a = account.trim();
  return EVM_ADDR.test(a) ? a.toLowerCase() : a;
}

/**
 * Requirement 18.6 and 24.9: revenue from a Project_Account is Builder_Funded_Revenue, revenue from anyone
 * else is External_Revenue. An unknown or malformed payer is never counted as external, because that would
 * inflate the Most Profitable Agent numbers.
 */
export function classifyRevenue(payer: string | undefined, projectAccounts: Iterable<string>): RevenueFlag {
  if (!payer) return 'builder_funded';
  const p = normalizeAccount(payer);
  if (!HEDERA_ID.test(p) && !EVM_ADDR.test(p)) return 'builder_funded';
  for (const a of projectAccounts) {
    if (normalizeAccount(a) === p) return 'builder_funded';
  }
  return 'external';
}

/** A sink that keeps entries in memory. Used by tests and as a fallback when no topic is configured. */
export class MemoryLedgerSink implements LedgerSink {
  readonly entries: QuoteSaleEntry[] = [];
  async post(entry: QuoteSaleEntry): Promise<void> {
    this.entries.push(entry);
  }
}
