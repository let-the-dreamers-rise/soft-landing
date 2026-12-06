/**
 * Fleet_Manager evolutionary loop (Requirements 20.8, 20.9, 20.10).
 *
 * For each active Rescuer_Agent, the Pruning_Window starts at the consensus time of the agent's
 * N-th most recent Decision_Record (N = 10 by default, owner-configurable) and runs to now. Its net
 * profit over the window is External_Revenue minus costs from Agent_Ledger entries in that window.
 * Agents below zero are pruned from the Agent_Fleet_Subtree and replaced by a new subname with a
 * mutated strategy. Every prune and spawn is posted to the Decision_Topic with the Sepolia tx.
 */
import { timestampToNanos, type FleetEventMessage, type LedgerMessage, type ReceivedMessage, type SealedDecisionMessage } from '@soft-landing/core';
import { externalRevenueOf, type ProjectAccountSet } from './leaderboard.js';
import type { AgentProfile, StrategyParams } from './types.js';

export const DEFAULT_PRUNING_WINDOW_ROUNDS = 10;

/** A timestamped message: what the Fleet_Manager reads from the mirror node. */
export type Timed<M> = { message: M; consensusTimestamp: string };

/** Net profit of one agent over its Pruning_Window, or null when it has no Decision_Record yet. */
export type WindowResult = { agent: string; windowStart: string | null; rounds: number; netProfit: bigint | null };

function nanos(ts: string): bigint {
  const n = timestampToNanos(ts);
  if (n === null) throw new TypeError(`Bad consensus timestamp ${ts}`);
  return n;
}

/**
 * Computes each agent's net profit over its Pruning_Window. Decision_Records count once per round
 * (an agent's later duplicate for the same round does not extend its window).
 *
 * An agent may appear under several ids: its Decision_Records carry its EVM address (the bidder)
 * and its ledger entries its Hedera account. Pass `[accountId, evmAddress]` to match both; the
 * first id is the one reported.
 */
export function windowProfits(
  agents: readonly (string | readonly string[])[],
  decisions: readonly Timed<SealedDecisionMessage>[],
  ledger: readonly Timed<LedgerMessage>[],
  windowRounds = DEFAULT_PRUNING_WINDOW_ROUNDS,
  projects?: ProjectAccountSet,
): WindowResult[] {
  if (!Number.isInteger(windowRounds) || windowRounds < 1) throw new RangeError('windowRounds must be a positive integer');
  return agents.map((entry) => {
    const ids = (typeof entry === 'string' ? [entry] : [...entry]).filter(Boolean).map((s) => s.toLowerCase());
    const agent = typeof entry === 'string' ? entry : entry[0]!;
    const mine = (id: string) => ids.includes(id.toLowerCase());
    // First Decision_Record per round, then the most recent `windowRounds` rounds.
    const firstPerRound = new Map<string, bigint>();
    for (const d of decisions) {
      if (!mine(d.message.agent)) continue;
      const t = nanos(d.consensusTimestamp);
      const prev = firstPerRound.get(d.message.roundId);
      if (prev === undefined || t < prev) firstPerRound.set(d.message.roundId, t);
    }
    const times = [...firstPerRound.values()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    if (times.length === 0) return { agent, windowStart: null, rounds: 0, netProfit: null };
    const start = times[Math.min(windowRounds, times.length) - 1]!;
    let net = 0n;
    for (const e of ledger) {
      if (!mine(e.message.agent)) continue;
      if (nanos(e.consensusTimestamp) < start) continue;
      net += externalRevenueOf(e.message, projects) - BigInt(e.message.costs);
    }
    const startStr = `${start / 1_000_000_000n}.${(start % 1_000_000_000n).toString().padStart(9, '0')}`;
    return { agent, windowStart: startStr, rounds: Math.min(windowRounds, times.length), netProfit: net };
  });
}

/** The agents to prune: exactly those whose window net profit is below zero (Requirement 20.10). */
export function selectForPruning(results: readonly WindowResult[]): WindowResult[] {
  return results.filter((r) => r.netProfit !== null && r.netProfit < 0n);
}

/**
 * A changed strategy for the replacement agent. A loss means the agent's fees did not cover its
 * costs or it lost too many rounds; the child keeps the parent's shape and moves its base fee to the
 * other side of the parent's bounds midpoint, so the fleet explores both directions over generations.
 */
export function mutateStrategy(parent: StrategyParams, generation: number): StrategyParams {
  const mid = Math.round((parent.bounds.minBps + parent.bounds.maxBps) / 2);
  const towardsMid = parent.baseBps < mid ? Math.min(parent.bounds.maxBps, parent.baseBps + Math.max(5, Math.round((mid - parent.baseBps) / 2))) : Math.max(parent.bounds.minBps, parent.baseBps - Math.max(5, Math.round((parent.baseBps - mid) / 2)));
  const root = parent.id.replace(/-g\d+$/, '');
  return {
    ...parent,
    id: `${root}-g${generation}`,
    description: `Generation ${generation} of ${root}: base fee ${towardsMid} bps (parent ${parent.baseBps} bps).`,
    baseBps: towardsMid,
    volatilityBps: Math.max(0, Math.round(parent.volatilityBps * (generation % 2 === 0 ? 1.25 : 0.8))),
  };
}

/** ENS writes the Fleet_Manager needs. Implemented on Sepolia by `ens.ts`. */
export type FleetRegistry = {
  remove(agent: AgentProfile): Promise<{ txHash: string }>;
  add(agent: AgentProfile): Promise<{ txHash: string }>;
};

/** Creates a funded Hedera account for a new agent. */
export type AccountFactory = (label: string) => Promise<{ accountId: string; evmAddress?: string }>;

export type FleetCycleOptions = {
  fleet: readonly AgentProfile[];
  decisions: readonly Timed<SealedDecisionMessage>[];
  ledger: readonly Timed<LedgerMessage>[];
  registry: FleetRegistry;
  createAccount: AccountFactory;
  postEvent: (event: FleetEventMessage) => Promise<unknown>;
  windowRounds?: number;
  /** Current Project_Account list: revenue paid by these never counts as External_Revenue. */
  projects?: ProjectAccountSet;
  /** Generation number for the spawned agents' names. */
  generation: number;
};

/** Runs one prune-and-spawn cycle. Returns the new fleet and the events posted. */
export async function runFleetCycle(o: FleetCycleOptions): Promise<{ fleet: AgentProfile[]; events: FleetEventMessage[] }> {
  const rescuers = o.fleet.filter((a) => a.role === 'rescuer');
  const results = windowProfits(rescuers.map((a) => [a.accountId, a.evmAddress ?? '']), o.decisions, o.ledger, o.windowRounds, o.projects);
  const losers = new Set(selectForPruning(results).map((r) => r.agent.toLowerCase()));
  const events: FleetEventMessage[] = [];
  const next: AgentProfile[] = [];
  for (const agent of o.fleet) {
    if (agent.role !== 'rescuer' || !losers.has(agent.accountId.toLowerCase())) {
      next.push(agent);
      continue;
    }
    const net = results.find((r) => r.agent.toLowerCase() === agent.accountId.toLowerCase())!.netProfit!;
    const removed = await o.registry.remove(agent);
    const prune: FleetEventMessage = { type: 'fleet_event', v: 1, event: 'prune', ens: agent.ensName, agent: agent.accountId, netProfit: net.toString(), strategy: agent.strategy.id, txRef: removed.txHash };
    await o.postEvent(prune);
    events.push(prune);

    const strategy = mutateStrategy(agent.strategy, o.generation);
    const label = strategy.id;
    const parentSuffix = agent.ensName.slice(agent.name.length);
    const account = await o.createAccount(label);
    const child: AgentProfile = {
      name: label,
      role: 'rescuer',
      accountId: account.accountId,
      ensName: `${label}${parentSuffix}`,
      strategy,
      endpoint: agent.endpoint.replace(agent.name, label),
      ...(account.evmAddress ? { evmAddress: account.evmAddress } : {}),
    };
    const added = await o.registry.add(child);
    const spawn: FleetEventMessage = { type: 'fleet_event', v: 1, event: 'spawn', ens: child.ensName, agent: child.accountId, netProfit: '0', strategy: strategy.id, txRef: added.txHash };
    await o.postEvent(spawn);
    events.push(spawn);
    next.push(child);
  }
  return { fleet: next, events };
}

/** Helper for mirror-node data: keeps only messages of one type, with their timestamps. */
export function timedOfType<T extends ReceivedMessage['message']['type']>(items: readonly ReceivedMessage[], type: T): Timed<Extract<ReceivedMessage['message'], { type: T }>>[] {
  return items
    .filter((r) => r.message.type === type)
    .map((r) => ({ message: r.message as Extract<ReceivedMessage['message'], { type: T }>, consensusTimestamp: r.consensusTimestamp }));
}
