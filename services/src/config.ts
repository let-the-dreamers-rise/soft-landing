/**
 * Services configuration from environment variables and deployment files (see `.env.example`).
 * Pure: {@link loadConfig} takes an env object and a file reader and returns either a config or the
 * list of what is missing, so a missing secret produces a clear message instead of a crash deep in
 * a client.
 *
 * The agent set is not hard-coded. `agents:setup` writes `deployments/agents-testnet.json` (public
 * profiles) and `.env.agents` (one `AGENT_KEY_<NAME>` per agent). At start-up the services process
 * narrows that set to the agents the ENS Agent_Fleet_Subtree lists ({@link selectActiveAgents}).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseDeployments, type AgentProfile, type Deployments, type FleetSnapshot } from '@soft-landing/core';
import { privateKeyToAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';

export type AgentConfig = {
  name: string;
  role: 'rescuer' | 'liquidator';
  accountId: string;
  key: Hex;
  address: Address;
  profile: AgentProfile;
};

/** Agent economy settings. Null when the topics or desks are not set up yet (then agents still bid, without records). */
export type EconomyConfig = {
  ledgerTopicId: string;
  decisionTopicId: string;
  inferenceDesk: string;
  dataDeskAccount: string;
  dataPriceTinybars: bigint;
  /** HBAR price in micro-USD, for HBAR costs on the ledger (labelled estimate). */
  hbarUsdMicros: bigint;
  projectAccounts: string[];
  /** Data desk URL agents buy from. Default: the one this process starts. */
  dataDeskUrl?: string;
  dataDeskPort: number;
};

export type ServicesConfig = {
  rpcUrl: string;
  deployments: Deployments;
  bidTopicId: string;
  operatorId: string;
  operatorKey: string;
  /** Signs the Watcher and Settler transactions (both permissionless). */
  serviceKey: Hex;
  agents: AgentConfig[];
  backstop: boolean;
  economy: EconomyConfig | null;
  /** Why the economy is off, when it is. */
  economyMissing: string[];
  ens: { root: string; rpcUrl: string } | null;
};

export type LoadResult = { ok: true; config: ServicesConfig } | { ok: false; missing: string[]; errors: string[] };

type AgentsFile = {
  topics?: { bid?: string; decision?: string; ledger?: string; identity?: string };
  desks?: { inference?: string; data?: string };
  agents?: AgentProfile[];
};

const ACCOUNT_RE = /^0\.0\.[0-9]+$/;
const KEY_RE = /^(0x)?[0-9a-fA-F]{64}$/;
const hex = (k: string): Hex => (k.startsWith('0x') ? k : `0x${k}`) as Hex;
const repoPath = (rel: string) => fileURLToPath(new URL(`../../${rel}`, import.meta.url));

/** Env var holding an agent's key, e.g. AGENT_KEY_VOLATILITY_HUNTER (same rule as scripts/lib.ts). */
export function agentKeyVar(label: string): string {
  return `AGENT_KEY_${label.toUpperCase().replace(/-/g, '_')}`;
}

export function loadConfig(env: Record<string, string | undefined>, readFile: (p: string) => string = (p) => readFileSync(p, 'utf8')): LoadResult {
  const missing: string[] = [];
  const errors: string[] = [];
  const need = (name: string): string => {
    const v = env[name]?.trim();
    if (!v) missing.push(name);
    return v ?? '';
  };
  const readJson = <T>(path: string): T | null => {
    try {
      return JSON.parse(readFile(path)) as T;
    } catch {
      return null;
    }
  };

  const deploymentsPath = env['DEPLOYMENTS_FILE'] || repoPath('deployments/testnet.json');
  let deployments: Deployments | undefined;
  try {
    deployments = parseDeployments(JSON.parse(readFile(deploymentsPath)));
  } catch (e) {
    errors.push(`deployments (${deploymentsPath}): ${(e as Error).message}. Run contracts/script/Deploy.s.sol first.`);
  }

  const operatorId = need('OPERATOR_ID');
  const operatorKey = need('OPERATOR_KEY');
  const serviceKey = need('EVM_PRIVATE_KEY');
  if (serviceKey && !KEY_RE.test(serviceKey)) errors.push('EVM_PRIVATE_KEY must be a 32-byte hex key');

  // Agents: profiles from the setup file, keys from env.
  const agentsPath = env['AGENTS_FILE'] || repoPath('deployments/agents-testnet.json');
  const file = readJson<AgentsFile>(agentsPath);
  const bidTopicId = env['BID_TOPIC_ID']?.trim() || file?.topics?.bid || need('BID_TOPIC_ID');
  if (bidTopicId && !ACCOUNT_RE.test(bidTopicId)) errors.push('BID_TOPIC_ID must look like 0.0.12345');
  const agents: AgentConfig[] = [];
  if (!file?.agents?.length) {
    errors.push(`no agents in ${agentsPath}. Run: pnpm --filter @soft-landing/services agents:setup`);
  } else {
    for (const p of file.agents) {
      const keyVar = agentKeyVar(p.name);
      const key = env[keyVar]?.trim();
      if (!key) {
        missing.push(keyVar);
        continue;
      }
      if (!KEY_RE.test(key)) {
        errors.push(`${keyVar} must be a 32-byte ECDSA hex key`);
        continue;
      }
      const address = privateKeyToAccount(hex(key)).address;
      if (p.evmAddress && p.evmAddress.toLowerCase() !== address.toLowerCase()) {
        errors.push(`${keyVar} does not match ${p.name}'s EVM address ${p.evmAddress}`);
        continue;
      }
      agents.push({ name: p.name, role: p.role, accountId: p.accountId, key: hex(key), address, profile: p });
    }
    if (new Set(agents.map((a) => a.address)).size !== agents.length) errors.push('every agent needs its own key (distinct accounts, Requirement 5.1)');
    if (agents.length && agents.filter((a) => a.role === 'rescuer').length < 3) errors.push('at least three Rescuer_Agents are required (Requirement 5.1)');
  }

  // Economy: optional, but every missing piece is reported.
  const economyMissing: string[] = [];
  const pick = (name: string, fallback?: string) => {
    const v = env[name]?.trim() || fallback;
    if (!v) economyMissing.push(name);
    return v ?? '';
  };
  const ledgerTopicId = pick('LEDGER_TOPIC_ID', file?.topics?.ledger);
  const decisionTopicId = pick('DECISION_TOPIC_ID', file?.topics?.decision);
  const hbarUsd = pick('HBAR_USD_MICROS');
  const projectFile = readJson<{ accounts?: { id: string }[] }>(env['PROJECT_ACCOUNTS_FILE'] || repoPath('deployments/project-accounts.json'));
  const projectAccounts = [
    ...(projectFile?.accounts ?? []).map((a) => a.id),
    ...(env['PROJECT_ACCOUNTS'] ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    ...(operatorId ? [operatorId] : []),
  ];
  const economy: EconomyConfig | null =
    economyMissing.length === 0 && /^[0-9]+$/.test(hbarUsd)
      ? {
          ledgerTopicId,
          decisionTopicId,
          inferenceDesk: env['INFERENCE_DESK_ACCOUNT']?.trim() || file?.desks?.inference || operatorId,
          dataDeskAccount: env['DATA_DESK_ACCOUNT']?.trim() || file?.desks?.data || operatorId,
          dataPriceTinybars: BigInt(env['DATA_PRICE_TINYBARS']?.trim() || '1000000'),
          hbarUsdMicros: BigInt(hbarUsd),
          projectAccounts: [...new Set(projectAccounts)],
          ...(env['DATA_DESK_URL']?.trim() ? { dataDeskUrl: env['DATA_DESK_URL']!.trim() } : {}),
          dataDeskPort: Number(env['DATA_DESK_PORT']?.trim() || '8403'),
        }
      : null;
  if (hbarUsd && !/^[0-9]+$/.test(hbarUsd)) economyMissing.push('HBAR_USD_MICROS (integer micro-USD per HBAR)');

  const ensRoot = env['ENS_ROOT']?.trim();
  const ens = ensRoot ? { root: ensRoot, rpcUrl: env['SEPOLIA_RPC_URL']?.trim() || 'https://ethereum-sepolia-rpc.publicnode.com' } : null;

  if (missing.length || errors.length || !deployments) return { ok: false, missing, errors };
  return {
    ok: true,
    config: {
      rpcUrl: env['HEDERA_RPC_URL'] || 'https://testnet.hashio.io/api',
      deployments,
      bidTopicId,
      operatorId,
      operatorKey,
      serviceKey: hex(serviceKey),
      agents,
      backstop: env['SETTLER_BACKSTOP'] !== 'false',
      economy,
      economyMissing,
      ens,
    },
  };
}

export type ActiveSet = { agents: AgentConfig[]; source: 'ens' | 'ens-cached' | 'agents-file'; note: string; external: string[] };

/**
 * Narrows the configured agents to those the ENS fleet lists for their role (Requirement 20.6).
 * ENS names we hold no key for are reported as `external` (another operator's agents). When ENS is
 * not configured, the setup file's agents run and the note says so. On an ENS failure the last
 * resolved set is used and labelled "Cached ENS data" (Requirement 20.7).
 */
export function selectActiveAgents(configured: AgentConfig[], fleets: { rescuer: FleetSnapshot; liquidator: FleetSnapshot } | null): ActiveSet {
  if (!fleets) return { agents: configured, source: 'agents-file', note: 'ENS_ROOT not set: running the agents in deployments/agents-testnet.json', external: [] };
  const listed = [...fleets.rescuer.agents, ...fleets.liquidator.agents];
  const byName = new Set(listed.map((a) => a.ensName.toLowerCase()));
  const byAccount = new Set(listed.map((a) => a.accountId));
  const listedFor = (a: AgentConfig) => listed.find((l) => l.ensName.toLowerCase() === a.profile.ensName.toLowerCase() || l.accountId === a.accountId);
  // The ENS record is the source of truth for the strategy: the Fleet_Manager may have mutated it.
  const active = configured
    .filter((a) => byName.has(a.profile.ensName.toLowerCase()) || byAccount.has(a.accountId))
    .map((a) => ({ ...a, profile: { ...a.profile, strategy: listedFor(a)?.strategy ?? a.profile.strategy } }));
  const ours = new Set(active.map((a) => a.profile.ensName.toLowerCase()));
  const external = listed.filter((a) => !ours.has(a.ensName.toLowerCase())).map((a) => a.ensName);
  const cached = fleets.rescuer.cached || fleets.liquidator.cached;
  return {
    agents: active,
    source: cached ? 'ens-cached' : 'ens',
    note: cached ? `Cached ENS data (resolved ${fleets.rescuer.resolvedAt || 'never'}): ${fleets.rescuer.error ?? fleets.liquidator.error ?? ''}` : 'Agent set resolved from the ENS fleet on Sepolia',
    external,
  };
}
