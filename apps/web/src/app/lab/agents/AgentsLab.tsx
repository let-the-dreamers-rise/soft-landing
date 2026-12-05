'use client';

/**
 * Design lab for the agent economy views, rendered with FIXTURE data (clearly labelled). The live
 * page at /agents reads the same components from HCS, ENS and drand.
 */
import { agentRecords, buildLeaderboard, DEFAULT_STRATEGIES, parseAgentContext, roundForEndTime, type AgentProfile, type DecisionRecord, type LedgerMessage, type ReceivedMessage, type SealedDecisionMessage } from '@soft-landing/core';
import { useMemo, useSyncExternalStore } from 'react';
import { AgentsBoardView } from '@/components/agents/AgentsBoard';
import { groupByRound, readEconomyConfig } from '@/lib/agents/view';

const ROOT = 'softlanding.eth';
const LEDGER = '0.0.7000001';
const DECISIONS = '0.0.7000002';
const REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432' as const;

const profiles: AgentProfile[] = [
  ...DEFAULT_STRATEGIES.map((s, i) => ({ name: s.id, role: 'rescuer' as const, accountId: `0.0.500${i + 1}`, ensName: `${s.id}.rescuers.${ROOT}`, strategy: s, endpoint: `https://soft-landing.example/quote/${s.id}` })),
  { name: 'quick-close', role: 'liquidator', accountId: '0.0.5101', ensName: `quick-close.liquidators.${ROOT}`, strategy: { id: 'quick-close', description: 'Takes a small discount to clear bad debt fast.', bounds: { minBps: 100, maxBps: 600 }, baseBps: 200, volatilityBps: 150, urgencyBps: 0 }, endpoint: '' },
];

const fleetAgents = profiles.map((p, i) => {
  const { texts } = agentRecords(p, { agentLedgerTopic: LEDGER, decisionTopic: DECISIONS, identity: { registry: REGISTRY, agentId: String(i + 1) } });
  return parseAgentContext(texts[0]![1], p.ensName)!;
});

let seq = 0;
function received<M extends ReceivedMessage['message']>(topicId: string, message: M, ts: number): ReceivedMessage<M> {
  seq += 1;
  return { topicId, message, consensusTimestamp: `${ts}.000000000`, sequenceNumber: seq, hashscanUrl: `https://hashscan.io/testnet/topic/${topicId}/message/${seq}`, payerAccountId: null, chunks: 1 };
}

const L = (agent: string, action: string, revenue: number, costs: number, revenueKind?: 'external' | 'builder_funded'): LedgerMessage => ({
  type: 'ledger', v: 1, agent, action, revenue: String(revenue), costs: String(costs), txRef: `${agent}@1765000000.1`, ...(revenue > 0 ? { payer: revenueKind === 'external' ? '0.0.880011' : '0.0.6001', revenueKind } : {}),
});

const ledger = [
  L('0.0.5001', 'rescue_fee', 18_400_000, 0, 'external'),
  L('0.0.5001', 'data_purchase', 0, 500),
  L('0.0.5001', 'llm_inference', 0, 412),
  L('0.0.5001', 'gas', 0, 61_000),
  L('0.0.5002', 'rescue_fee', 9_100_000, 0, 'builder_funded'),
  L('0.0.5002', 'gas', 0, 58_000),
  L('0.0.5003', 'rescue_fee', 6_250_000, 0, 'external'),
  L('0.0.5003', 'data_purchase', 0, 500),
  L('0.0.5003', 'gas', 0, 7_400_000),
  L('0.0.5101', 'liquidation_discount', 2_100_000, 40_000, 'external'),
].map((m, i) => received(LEDGER, m, 1_765_000_000 + i));

const now = Math.floor(Date.now() / 1000);
const pastRound = roundForEndTime(now - 60);
const futureRound = roundForEndTime(now + 45);
const dec = (agent: string, round: string, drandRound: number, ts: number) => received<SealedDecisionMessage>(DECISIONS, { type: 'sealed_decision', v: 1, roundId: round, agent, drandRound, ct: 'YWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IHRsb2NrIDE4MjQ1NTQ4IDUyZGI5YmE3MGUwY2MwZjZlYWY3ODAzZGQwNzQ0N2ExZjU0Nzc3MzVmZDNmNjYxNzkyYmE5NDYwMGM4NGU5NzE' }, ts);
const decisions = [dec('0.0.5001', '41', futureRound, now), dec('0.0.5002', '41', futureRound, now), dec('0.0.5001', '40', pastRound, now - 120), dec('0.0.5002', '40', pastRound, now - 119), dec('0.0.5003', '40', pastRound, now - 118)];

const records: Record<string, DecisionRecord> = {
  '0.0.5001': { version: 1, roundId: 40n, agent: '0.0.5001', inputs: { hf: 1_031n * 10n ** 15n, price: 58_210n * 10n ** 18n, debt: 41_000n * 10n ** 18n, maxFeeBps: 200, volatility: 1.9 }, decision: 'bid', feeBps: 47, source: 'llm', rationale: 'Volatility is extreme but the cap leaves room; a tight fee near my floor should still win.', model: 'claude-3-5-haiku-latest', tokenCost: { inputTokens: 312, outputTokens: 41, costUsdMicros: 414 } },
  '0.0.5002': { version: 1, roundId: 40n, agent: '0.0.5002', inputs: { hf: 1_031n * 10n ** 15n, price: 58_210n * 10n ** 18n, debt: 41_000n * 10n ** 18n, maxFeeBps: 200, volatility: 1.9 }, decision: 'bid', feeBps: 200, source: 'llm_clamped', rationale: 'Wild market, rivals may sit out. (LLM proposed 340 bps; clamped to 200.)', model: 'claude-3-5-haiku-latest', tokenCost: { inputTokens: 309, outputTokens: 38, costUsdMicros: 400 } },
  '0.0.5003': { version: 1, roundId: 40n, agent: '0.0.5003', inputs: { hf: 1_031n * 10n ** 15n, price: 58_210n * 10n ** 18n, debt: 41_000n * 10n ** 18n, maxFeeBps: 200 }, decision: 'no_bid', source: 'deterministic', rationale: 'Round cap 200 bps; LLM timed out after 4 s, deterministic strategy declined.' },
};

const events = [
  received(DECISIONS, { type: 'fleet_event', v: 1, event: 'spawn', ens: `volatility-hunter-g2.rescuers.${ROOT}`, agent: '0.0.5004', netProfit: '0', strategy: 'volatility-hunter-g2', txRef: `0x${'ab'.repeat(32)}` }, now - 30),
  received(DECISIONS, { type: 'fleet_event', v: 1, event: 'prune', ens: `volatility-hunter.rescuers.${ROOT}`, agent: '0.0.5003', netProfit: '-1150500', strategy: 'volatility-hunter', txRef: `0x${'cd'.repeat(32)}` }, now - 31),
];

const RESOLVED_AT = new Date((now - 3600) * 1000).toISOString();
const subscribeNoop = () => () => {};

export function AgentsLab() {
  // Fixture times depend on the clock, so render on the client only (no hydration mismatch).
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const data = useMemo(
    () => ({
      cfg: readEconomyConfig({ NEXT_PUBLIC_LEDGER_TOPIC_ID: LEDGER, NEXT_PUBLIC_DECISION_TOPIC_ID: DECISIONS, NEXT_PUBLIC_ENS_ROOT: ROOT, NEXT_PUBLIC_IDENTITY_REGISTRY: REGISTRY }),
      ledger: { messages: ledger, error: null, loaded: true },
      decisions: { messages: [...decisions, ...events], error: null, loaded: true },
      fleet: { agents: fleetAgents, resolvedAt: RESOLVED_AT, cached: true, error: 'fixture: simulated Sepolia outage', loaded: true },
      leaderboard: buildLeaderboard(ledger),
      rounds: groupByRound(decisions),
      events,
      openRecord: async (m: SealedDecisionMessage) => records[m.agent]!,
    }),
    [],
  );
  return mounted ? <AgentsBoardView {...data} /> : null;
}
