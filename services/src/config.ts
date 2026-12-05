/**
 * Services configuration from environment variables (see `.env.example`). Pure: {@link loadConfig}
 * takes an env object and returns either a config or the list of missing variables, so a missing
 * secret produces a clear message instead of a crash deep in a client.
 */
import { readFileSync } from 'node:fs';
import { parseDeployments, type Deployments } from '@soft-landing/core';
import { privateKeyToAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';

export type AgentConfig = { name: string; role: 'rescuer' | 'liquidator'; accountId: string; key: Hex; address: Address };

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
};

export type LoadResult = { ok: true; config: ServicesConfig } | { ok: false; missing: string[]; errors: string[] };

const ACCOUNT_RE = /^0\.0\.[0-9]+$/;
const KEY_RE = /^(0x)?[0-9a-fA-F]{64}$/;

export const RESCUER_NAMES = ['undercutter', 'fixed-margin', 'volatility-priced'] as const;
export const LIQUIDATOR_NAMES = ['steady-discount', 'depth-priced'] as const;

const hex = (k: string): Hex => (k.startsWith('0x') ? k : `0x${k}`) as Hex;

export function loadConfig(env: Record<string, string | undefined>, readFile: (p: string) => string = (p) => readFileSync(p, 'utf8')): LoadResult {
  const missing: string[] = [];
  const errors: string[] = [];
  const need = (name: string): string => {
    const v = env[name]?.trim();
    if (!v) missing.push(name);
    return v ?? '';
  };

  const deploymentsPath = env['DEPLOYMENTS_FILE'] ?? new URL('../../deployments/testnet.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  let deployments: Deployments | undefined;
  try {
    deployments = parseDeployments(JSON.parse(readFile(deploymentsPath)));
  } catch (e) {
    errors.push(`deployments (${deploymentsPath}): ${(e as Error).message}. Run contracts/script/Deploy.s.sol first.`);
  }

  const bidTopicId = need('BID_TOPIC_ID');
  if (bidTopicId && !ACCOUNT_RE.test(bidTopicId)) errors.push('BID_TOPIC_ID must look like 0.0.12345');
  const operatorId = need('OPERATOR_ID');
  const operatorKey = need('OPERATOR_KEY');
  const serviceKey = need('EVM_PRIVATE_KEY');
  if (serviceKey && !KEY_RE.test(serviceKey)) errors.push('EVM_PRIVATE_KEY must be a 32-byte hex key');

  const agents: AgentConfig[] = [];
  const agentVars = (prefix: string, names: readonly string[], role: AgentConfig['role']) => {
    names.forEach((name, i) => {
      const accountId = need(`${prefix}_${i + 1}_ACCOUNT_ID`);
      const key = need(`${prefix}_${i + 1}_KEY`);
      if (accountId && !ACCOUNT_RE.test(accountId)) errors.push(`${prefix}_${i + 1}_ACCOUNT_ID must look like 0.0.12345`);
      if (key && !KEY_RE.test(key)) errors.push(`${prefix}_${i + 1}_KEY must be a 32-byte ECDSA hex key`);
      if (accountId && key && KEY_RE.test(key)) {
        agents.push({ name, role, accountId, key: hex(key), address: privateKeyToAccount(hex(key)).address });
      }
    });
  };
  agentVars('RESCUER', RESCUER_NAMES, 'rescuer');
  agentVars('LIQUIDATOR', LIQUIDATOR_NAMES, 'liquidator');
  const addrs = new Set(agents.map((a) => a.address));
  if (addrs.size !== agents.length) errors.push('every agent needs its own key (distinct accounts, Requirement 5.1)');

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
    },
  };
}
