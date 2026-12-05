/**
 * Shared helpers for the agent setup scripts. Hedera TESTNET and Sepolia only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import type { AgentProfile } from '../src/agents/types.js';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEPLOYMENTS = resolve(REPO_ROOT, 'deployments');
export const AGENTS_FILE = resolve(DEPLOYMENTS, 'agents-testnet.json');

/** Loads KEY=VALUE lines from the repo's .env and .env.agents into process.env (existing values win). */
export function loadEnv(): void {
  for (const file of ['.env', '.env.agents']) {
    const path = resolve(REPO_ROOT, file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!.replace(/^"(.*)"$/, '$1');
    }
  }
}

/** Reads a required env var or exits with a clear message naming the missing secret. */
export function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name}. Set it in .env (see .env.example and docs/NEEDS_ASH.md).`);
    process.exit(2);
  }
  return v;
}

export type AgentRecordFile = {
  network: 'testnet';
  topics: { bid?: string; decision?: string; ledger?: string; identity?: string };
  identityRegistry?: string;
  desks: { inference: string; data: string };
  agents: (AgentProfile & { identity?: { agentId: string; uaid: string; registerTx: string; hcsMessage: string } })[];
  ens?: { root: string; resolver: string; txs: string[] };
};

export function readAgentsFile(): AgentRecordFile | null {
  return existsSync(AGENTS_FILE) ? (JSON.parse(readFileSync(AGENTS_FILE, 'utf8')) as AgentRecordFile) : null;
}

export function writeJson(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

/** Appends or replaces KEY=VALUE lines in .env.agents (gitignored by `.env.*`). */
export function writeAgentSecrets(values: Record<string, string>): void {
  const path = resolve(REPO_ROOT, '.env.agents');
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split(/\r?\n/).filter((l) => l && !Object.keys(values).some((k) => l.startsWith(`${k}=`))) : ['# Agent private keys. Never commit. Hedera testnet only.'];
  for (const [k, v] of Object.entries(values)) lines.push(`${k}=${v}`);
  writeFileSync(path, `${lines.join('\n')}\n`, { mode: 0o600 });
}

/** Sepolia read client. Read-only RPC; writes use a wallet client on the same transport. */
export function sepoliaClients() {
  const transport = http(process.env['SEPOLIA_RPC_URL'] ?? 'https://ethereum-sepolia-rpc.publicnode.com');
  const pub = createPublicClient({ chain: sepolia, transport });
  return { pub, transport };
}

/** Env var name for an agent's private key, e.g. AGENT_KEY_UNDERCUTTER. */
export function agentKeyVar(label: string): string {
  return `AGENT_KEY_${label.toUpperCase().replace(/-/g, '_')}`;
}
