/**
 * Leaderboard from Agent_Ledger messages only (Requirements 18.2, 18.3, 18.7, 18.8).
 *
 * Net profit = sum of External_Revenue - sum of costs. Builder_Funded_Revenue is reported
 * separately and never counts toward the rank. A revenue entry without a flag is treated as
 * builder-funded, so a missing flag can never inflate a score.
 *
 * The flag on a message is the poster's claim at posting time. HCS is append-only, so a payer later
 * found to be a Project_Account cannot be corrected on the topic. Readers pass the current
 * Project_Account list, and any revenue whose payer is on it counts as builder-funded, whatever the
 * stored flag says. The reclassification only ever moves revenue out of External_Revenue.
 *
 * Pure: the same function runs in the services process and in the Cockpit_UI.
 */
import type { LedgerMessage, ReceivedMessage } from './hcs.js';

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

/** Lower-cased set of Project_Accounts (Hedera ids and EVM addresses). */
export type ProjectAccountSet = ReadonlySet<string>;

export function projectAccountSet(ids: Iterable<string>): ProjectAccountSet {
  return new Set([...ids].map((s) => s.trim().toLowerCase()).filter(Boolean));
}

function isExternal(m: LedgerMessage, projects?: ProjectAccountSet): boolean {
  if (m.revenueKind !== 'external') return false;
  return !(projects && m.payer && projects.has(m.payer.toLowerCase()));
}

/** Revenue in an entry that counts as External_Revenue. */
export function externalRevenueOf(m: LedgerMessage, projects?: ProjectAccountSet): bigint {
  return isExternal(m, projects) ? BigInt(m.revenue) : 0n;
}

/** Revenue in an entry that counts as Builder_Funded_Revenue (flagged so, unflagged, or paid by a Project_Account). */
export function builderRevenueOf(m: LedgerMessage, projects?: ProjectAccountSet): bigint {
  return isExternal(m, projects) ? 0n : BigInt(m.revenue);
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
export function buildLeaderboard(items: readonly Item[], projects?: ProjectAccountSet): LeaderboardRow[] {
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
    row.externalRevenue += externalRevenueOf(message, projects);
    row.builderFundedRevenue += builderRevenueOf(message, projects);
    row.costs += BigInt(message.costs);
    row.netProfit = row.externalRevenue - row.costs;
    row.entries += 1;
    if (link) row.links.push(link);
  }
  return [...rows.values()].sort((a, b) => (a.netProfit === b.netProfit ? (a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0) : a.netProfit > b.netProfit ? -1 : 1));
}
