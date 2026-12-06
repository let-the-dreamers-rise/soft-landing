'use client';

/**
 * Live agent-economy data for the browser:
 * - Agent_Ledger and Decision_Topic messages from the Hedera testnet mirror node (every 5 s);
 * - the active fleet resolved from the Sepolia ENS subtree (every 60 s), with the last good set kept
 *   in localStorage and labelled "Cached ENS data" when Sepolia fails (Requirement 20.7).
 */
import { useEffect, useMemo, useState } from 'react';
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import {
  buildLeaderboard,
  projectAccountSet,
  fetchMessages,
  resolveFleet,
  type FleetSnapshot,
  type LedgerMessage,
  type ReceivedMessage,
  type SealedDecisionMessage,
} from '@soft-landing/core';
import projectAccountsFile from '@/data/project-accounts.json';
import { fleetEvents, groupByRound, readEconomyConfig, type EconomyConfig } from './view';

const CACHE_KEY = 'soft-landing.ens-fleet.v1';

/** Current Project_Account list (copy of deployments/project-accounts.json): their payments are builder-funded. */
const PROJECT_ACCOUNTS = projectAccountSet(projectAccountsFile.accounts.map((a) => a.id));

type TopicState = { messages: ReceivedMessage[]; error: string | null; loaded: boolean };

function useTopic(topicId: string, intervalMs: number): TopicState {
  const [state, setState] = useState<TopicState>({ messages: [], error: null, loaded: false });
  useEffect(() => {
    if (!topicId) return;
    let cancelled = false;
    let cursor: string | undefined;
    let all: ReceivedMessage[] = [];
    const tick = async () => {
      try {
        const r = await fetchMessages(topicId, cursor);
        cursor = r.lastTimestamp;
        if (r.messages.length > 0) all = [...all, ...r.messages];
        if (!cancelled) setState({ messages: all, error: null, loaded: true });
      } catch (e) {
        if (!cancelled) setState((s) => ({ ...s, error: (e as Error).message, loaded: true }));
      }
    };
    void tick();
    const id = setInterval(tick, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [topicId, intervalMs]);
  return state;
}

function readCache(): Omit<FleetSnapshot, 'cached'> | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as Omit<FleetSnapshot, 'cached'>) : null;
  } catch {
    return null;
  }
}

/** Active agents of both roles from Sepolia ENS. */
function useFleet(cfg: EconomyConfig): FleetSnapshot & { loaded: boolean } {
  const [snap, setSnap] = useState<FleetSnapshot & { loaded: boolean }>({ agents: [], resolvedAt: '', cached: false, loaded: false });
  useEffect(() => {
    if (!cfg.ensRoot) return;
    let cancelled = false;
    const client = createPublicClient({ chain: sepolia, transport: http(cfg.sepoliaRpc) });
    const tick = async () => {
      try {
        const [r, l] = await Promise.all([resolveFleet(client, cfg.ensRoot, 'rescuer'), resolveFleet(client, cfg.ensRoot, 'liquidator')]);
        const next = { agents: [...r, ...l], resolvedAt: new Date().toISOString() };
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(next));
        } catch {
          // Private mode: no cache, still live.
        }
        if (!cancelled) setSnap({ ...next, cached: false, loaded: true });
      } catch (e) {
        const cached = readCache();
        if (!cancelled) setSnap({ agents: cached?.agents ?? [], resolvedAt: cached?.resolvedAt ?? '', cached: true, error: (e as Error).message, loaded: true });
      }
    };
    void tick();
    const id = setInterval(tick, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [cfg.ensRoot, cfg.sepoliaRpc]);
  return snap;
}

/**
 * Names for bidder addresses from the ENS fleet (Requirement 20.6): the cockpit bid feed shows the
 * full ENS name and the Voice_Agent says the subname label. Unknown addresses get null, so callers
 * fall back to a short address. `cached` is true when the names come from the last good resolution.
 */
export function useEnsNames(): { ensName: (address: string) => string | null; label: (address: string) => string | null; cached: boolean } {
  const cfg = useMemo(
    () =>
      readEconomyConfig({
        NEXT_PUBLIC_LEDGER_TOPIC_ID: process.env.NEXT_PUBLIC_LEDGER_TOPIC_ID,
        NEXT_PUBLIC_DECISION_TOPIC_ID: process.env.NEXT_PUBLIC_DECISION_TOPIC_ID,
        NEXT_PUBLIC_ENS_ROOT: process.env.NEXT_PUBLIC_ENS_ROOT,
        NEXT_PUBLIC_SEPOLIA_RPC_URL: process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL,
        NEXT_PUBLIC_IDENTITY_REGISTRY: process.env.NEXT_PUBLIC_IDENTITY_REGISTRY,
      }),
    [],
  );
  const fleet = useFleet(cfg);
  return useMemo(() => {
    const byAddress = new Map(fleet.agents.filter((a) => a.evmAddress).map((a) => [a.evmAddress!.toLowerCase(), a]));
    return {
      ensName: (address: string) => byAddress.get(address.toLowerCase())?.ensName ?? null,
      label: (address: string) => byAddress.get(address.toLowerCase())?.name ?? null,
      cached: fleet.cached,
    };
  }, [fleet]);
}

export function useAgentEconomy() {
  const cfg = useMemo(
    () =>
      readEconomyConfig({
        NEXT_PUBLIC_LEDGER_TOPIC_ID: process.env.NEXT_PUBLIC_LEDGER_TOPIC_ID,
        NEXT_PUBLIC_DECISION_TOPIC_ID: process.env.NEXT_PUBLIC_DECISION_TOPIC_ID,
        NEXT_PUBLIC_ENS_ROOT: process.env.NEXT_PUBLIC_ENS_ROOT,
        NEXT_PUBLIC_SEPOLIA_RPC_URL: process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL,
        NEXT_PUBLIC_IDENTITY_REGISTRY: process.env.NEXT_PUBLIC_IDENTITY_REGISTRY,
      }),
    [],
  );
  const ledger = useTopic(cfg.ledgerTopic, 5000);
  const decisions = useTopic(cfg.decisionTopic, 5000);
  const fleet = useFleet(cfg);

  const leaderboard = useMemo(
    () =>
      buildLeaderboard(
        ledger.messages.filter((m): m is ReceivedMessage<LedgerMessage> => m.message.type === 'ledger'),
        PROJECT_ACCOUNTS,
      ),
    [ledger.messages],
  );
  const rounds = useMemo(
    () => groupByRound(decisions.messages.filter((m): m is ReceivedMessage<SealedDecisionMessage> => m.message.type === 'sealed_decision')),
    [decisions.messages],
  );
  const events = useMemo(() => fleetEvents(decisions.messages), [decisions.messages]);
  return { cfg, ledger, decisions, fleet, leaderboard, rounds, events };
}
