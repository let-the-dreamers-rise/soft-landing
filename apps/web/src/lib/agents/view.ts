/**
 * Pure helpers for the agent economy views: config, display formats and grouping. No React, no DOM.
 */
import type { AgentProfile, AgentContext, DecisionRecord, DecisionSource, FleetEventMessage, ReceivedMessage, SealedDecisionMessage } from '@soft-landing/core';

export const HASHSCAN = 'https://hashscan.io/testnet';
export const SEPOLIA_ETHERSCAN = 'https://sepolia.etherscan.io';
export const ENS_APP_SEPOLIA = 'https://sepolia.app.ens.domains';

/** Public deployment ids. Empty strings mean "not deployed yet" and the UI says so. */
export type EconomyConfig = {
  ledgerTopic: string;
  decisionTopic: string;
  ensRoot: string;
  sepoliaRpc: string;
  identityRegistry: string;
};

const TOPIC_RE = /^0\.0\.\d+$/;

export function readEconomyConfig(env: Record<string, string | undefined>): EconomyConfig {
  const topic = (v?: string) => (v && TOPIC_RE.test(v.trim()) ? v.trim() : '');
  return {
    ledgerTopic: topic(env['NEXT_PUBLIC_LEDGER_TOPIC_ID']),
    decisionTopic: topic(env['NEXT_PUBLIC_DECISION_TOPIC_ID']),
    ensRoot: (env['NEXT_PUBLIC_ENS_ROOT'] ?? '').trim().toLowerCase(),
    sepoliaRpc: (env['NEXT_PUBLIC_SEPOLIA_RPC_URL'] ?? 'https://ethereum-sepolia-rpc.publicnode.com').trim(),
    identityRegistry: /^0x[0-9a-fA-F]{40}$/.test(env['NEXT_PUBLIC_IDENTITY_REGISTRY'] ?? '') ? env['NEXT_PUBLIC_IDENTITY_REGISTRY']! : '',
  };
}

/** Agent_Ledger amounts are micro-USD. Formats with sign and two decimals, or four under one cent. */
export function formatUsdMicros(v: bigint, opts: { sign?: boolean } = {}): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const dollars = Number(abs) / 1e6;
  const digits = dollars > 0 && dollars < 0.01 ? 4 : 2;
  const body = `$${dollars.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  if (neg) return `−${body}`;
  return opts.sign && v > 0n ? `+${body}` : body;
}

export const SOURCE_LABEL: Record<DecisionSource, string> = {
  llm: 'LLM, within bounds',
  llm_clamped: 'LLM, clamped to bounds',
  deterministic: 'Deterministic fallback',
};

/** Maps account ids and EVM addresses to the agent that owns them, for ENS display names. */
export function agentIndex(agents: readonly AgentProfile[]): Map<string, AgentProfile> {
  const m = new Map<string, AgentProfile>();
  for (const a of agents) {
    m.set(a.accountId.toLowerCase(), a);
    if (a.evmAddress) m.set(a.evmAddress.toLowerCase(), a);
  }
  return m;
}

/** Display name: the ENS name when the agent is in the fleet, else the raw id shortened. */
export function displayName(id: string, index: Map<string, AgentProfile>): string {
  const a = index.get(id.toLowerCase());
  if (a) return a.ensName;
  return id.startsWith('0x') ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
}

/** HashScan link for an agent id (account or EVM address). */
export function accountUrl(id: string): string {
  return `${HASHSCAN}/account/${id}`;
}

/** Groups sealed decisions by round, newest round first (by the latest consensus time in it). */
export function groupByRound(items: readonly ReceivedMessage<SealedDecisionMessage>[]): { roundId: string; drandRound: number; items: ReceivedMessage<SealedDecisionMessage>[] }[] {
  const by = new Map<string, ReceivedMessage<SealedDecisionMessage>[]>();
  for (const r of items) {
    const list = by.get(r.message.roundId) ?? [];
    // One decision per agent per round: keep the first (on-time) one.
    if (!list.some((x) => x.message.agent.toLowerCase() === r.message.agent.toLowerCase())) list.push(r);
    by.set(r.message.roundId, list);
  }
  return [...by.entries()]
    .map(([roundId, list]) => ({ roundId, drandRound: Math.max(...list.map((x) => x.message.drandRound)), items: list, last: Math.max(...list.map((x) => Number(x.consensusTimestamp))) }))
    .sort((a, b) => b.last - a.last)
    .map(({ roundId, drandRound, items }) => ({ roundId, drandRound, items }));
}

/** WAD (1e18) bigint to a number for display. */
export function wadToNumber(v: bigint): number {
  return Number(v / 10n ** 12n) / 1e6;
}

/** The input rows shown for a decrypted Decision_Record. */
export function decisionInputRows(r: DecisionRecord): { label: string; value: string }[] {
  const rows = [
    { label: 'Health factor', value: wadToNumber(r.inputs.hf).toFixed(4) },
    { label: 'Collateral price (simulated feed)', value: `$${wadToNumber(r.inputs.price).toLocaleString('en-US', { maximumFractionDigits: 2 })}` },
    { label: 'Debt', value: `${wadToNumber(r.inputs.debt).toLocaleString('en-US', { maximumFractionDigits: 2 })} tUSD` },
    { label: 'Round max fee', value: `${r.inputs.maxFeeBps} bps` },
  ];
  rows.push({ label: 'BTC volatility (x402)', value: r.inputs.volatility === undefined ? 'not bought' : `${(r.inputs.volatility * 100).toFixed(0)}% annualised` });
  return rows;
}

/** Fleet events, newest first. */
export function fleetEvents(items: readonly ReceivedMessage[]): ReceivedMessage<FleetEventMessage>[] {
  return items.filter((r): r is ReceivedMessage<FleetEventMessage> => r.message.type === 'fleet_event').sort((a, b) => Number(b.consensusTimestamp) - Number(a.consensusTimestamp));
}

/** Agent_Identity link and label from the ENS agent-context record. */
export function identityLink(ctx: AgentContext | undefined, fallbackRegistry: string): { url: string; label: string } | null {
  const reg = ctx?.identity?.registry ?? fallbackRegistry;
  if (!reg) return null;
  const id = ctx?.identity?.agentId;
  return { url: `${HASHSCAN}/contract/${reg}`, label: id ? `ERC-8004 agent #${id}` : 'ERC-8004 registry' };
}
