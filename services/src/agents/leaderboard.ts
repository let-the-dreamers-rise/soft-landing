/**
 * Leaderboard from Agent_Ledger messages only (Requirements 18.2, 18.3, 18.7, 18.8).
 *
 * Net profit = sum of External_Revenue - sum of costs. Builder_Funded_Revenue is reported
 * separately and never counts toward the rank. A revenue entry without a flag is treated as
 * builder-funded, so a missing flag can never inflate a score.
 *
 * Pure: the same function runs in the services process and in the Cockpit_UI.
 */
import type { LedgerMessage, ReceivedMessage } from '@soft-landing/core';

export type LeaderboardRow = {
  agent: string;
  externalRevenue: bigint;
  builderFundedRevenue: bigint;
  costs: bigint;
  netProfit: bigint;
  entries: number;
  /** HashScan links of the agent's ledger messages, oldest first. */
  links: string[];
};

/** Revenue in an entry that counts as External_Revenue. */
export function externalRevenueOf(m: LedgerMessage): bigint {
  return m.revenueKind === 'external' ? BigInt(m.revenue) : 0n;
}

/** Revenue in an entry that counts as Builder_Funded_Revenue (flagged so, or unflagged). */
export function builderRevenueOf(m: LedgerMessage): bigint {
  return m.revenueKind === 'external' ? 0n : BigInt(m.revenue);
}

type Item = LedgerMessage | ReceivedMessage<LedgerMessage>;

function unwrap(item: Item): { message: LedgerMessage; link: string | null } {
  if ('message' in item && typeof item.message === 'object') return { message: item.message, link: item.hashscanUrl };
  return { message: item as LedgerMessage, link: null };
}

/**
 * Ranks agents by net profit, highest first; ties break by agent id so the order is stable.
 * Non-ledger messages are ignored.
 */
export function buildLeaderboard(items: readonly Item[]): LeaderboardRow[] {
  const rows = new Map<string, LeaderboardRow>();
  for (const item of items) {
    const { message, link } = unwrap(item);
    if (message.type !== 'ledger') continue;
    const key = message.agent.toLowerCase();
    let row = rows.get(key);
    if (!row) {
      row = { agent: message.agent, externalRevenue: 0n, builderFundedRevenue: 0n, costs: 0n, netProfit: 0n, entries: 0, links: [] };
      rows.set(key, row);
    }
    row.externalRevenue += externalRevenueOf(message);
    row.builderFundedRevenue += builderRevenueOf(message);
    row.costs += BigInt(message.costs);
    row.netProfit = row.externalRevenue - row.costs;
    row.entries += 1;
    if (link) row.links.push(link);
  }
  return [...rows.values()].sort((a, b) => (a.netProfit === b.netProfit ? (a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0) : a.netProfit > b.netProfit ? -1 : 1));
}
