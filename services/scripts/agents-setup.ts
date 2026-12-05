/**
 * Creates the agent economy on Hedera TESTNET:
 * - the Decision_Topic, the Agent_Identity topic and (if missing) the Agent_Ledger topic;
 * - one Hedera account per agent (ECDSA key with EVM alias, so the same account bids on the pool),
 *   funded from the operator with AGENT_START_HBAR (default 5) test HBAR;
 * - deployments/agents-testnet.json (public data) and deployments/project-accounts.json;
 * - .env.agents with the agents' private keys (gitignored).
 *
 * Usage: pnpm --filter @soft-landing/services agents:setup
 * Idempotent: existing topics and agents in deployments/agents-testnet.json are kept.
 */
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from '@hiero-ledger/sdk';
import { createTopic } from '@soft-landing/core';
import { resolve } from 'node:path';
import { DEFAULT_STRATEGIES, type AgentProfile, type StrategyParams } from '../src/agents/types.js';
import { agentName } from '../src/agents/ens.js';
import { AGENTS_FILE, agentKeyVar, DEPLOYMENTS, loadEnv, need, readAgentsFile, writeAgentSecrets, writeJson, type AgentRecordFile } from './lib.js';

/** Liquidator strategies: bounds are discounts in bps of seized collateral. */
const LIQUIDATOR_STRATEGIES: StrategyParams[] = [
  { id: 'deep-discount', description: 'Asks for a large discount and wins only thin auctions.', bounds: { minBps: 300, maxBps: 1000 }, baseBps: 600, volatilityBps: 200, urgencyBps: 0 },
  { id: 'quick-close', description: 'Takes a small discount to clear bad debt fast.', bounds: { minBps: 100, maxBps: 600 }, baseBps: 200, volatilityBps: 150, urgencyBps: 0 },
];

async function main() {
  loadEnv();
  const operatorId = need('OPERATOR_ID');
  const operatorKey = PrivateKey.fromString(need('OPERATOR_KEY'));
  const root = process.env['ENS_ROOT'] ?? 'softlanding.eth';
  const quoteBase = (process.env['QUOTE_API_BASE_URL'] ?? '').replace(/\/$/, '');
  const startHbar = Number(process.env['AGENT_START_HBAR'] ?? '5');

  const client = Client.forTestnet().setOperator(AccountId.fromString(operatorId), operatorKey);
  const existing = readAgentsFile();
  const file: AgentRecordFile = existing ?? {
    network: 'testnet',
    topics: {},
    desks: { inference: process.env['INFERENCE_DESK_ACCOUNT'] ?? operatorId, data: process.env['DATA_DESK_ACCOUNT'] ?? operatorId },
    agents: [],
  };

  const topic = async (key: 'decision' | 'ledger' | 'identity', envName: string, memo: string) => {
    if (file.topics[key]) return;
    const fromEnv = process.env[envName];
    if (fromEnv) { file.topics[key] = fromEnv; return; }
    const t = await createTopic(client, memo);
    file.topics[key] = t.topicId;
    console.log(`${memo}: ${t.topicId} ${t.hashscanUrl}`);
  };
  await topic('decision', 'DECISION_TOPIC_ID', 'Soft Landing Decision_Topic (sealed Decision_Records, fleet events)');
  await topic('ledger', 'LEDGER_TOPIC_ID', 'Soft Landing Agent_Ledger (agent revenue and costs)');
  await topic('identity', 'IDENTITY_TOPIC_ID', 'Soft Landing Agent_Identity (HCS-14 UAIDs)');

  const wanted: { role: 'rescuer' | 'liquidator'; strategy: StrategyParams }[] = [
    ...DEFAULT_STRATEGIES.map((strategy) => ({ role: 'rescuer' as const, strategy })),
    ...LIQUIDATOR_STRATEGIES.map((strategy) => ({ role: 'liquidator' as const, strategy })),
  ];
  const secrets: Record<string, string> = {};
  for (const { role, strategy } of wanted) {
    if (file.agents.some((a) => a.name === strategy.id)) continue;
    const key = PrivateKey.generateECDSA();
    const response = await new AccountCreateTransaction()
      .setECDSAKeyWithAlias(key)
      .setInitialBalance(new Hbar(startHbar))
      .setAccountMemo(`soft-landing ${role} ${strategy.id}`)
      .execute(client);
    const receipt = await response.getReceipt(client);
    const accountId = receipt.accountId!.toString();
    const agent: AgentProfile = {
      name: strategy.id,
      role,
      accountId,
      evmAddress: `0x${key.publicKey.toEvmAddress()}`,
      ensName: agentName(strategy.id, role, root),
      strategy,
      endpoint: role === 'rescuer' && quoteBase ? `${quoteBase}/quote/${strategy.id}` : '',
    };
    file.agents.push(agent);
    secrets[agentKeyVar(strategy.id)] = key.toStringRaw();
    console.log(`${role} ${strategy.id}: ${accountId} https://hashscan.io/testnet/account/${accountId}`);
  }
  if (Object.keys(secrets).length > 0) writeAgentSecrets(secrets);
  writeJson(AGENTS_FILE, file);

  const projectAccounts = [
    { id: operatorId, role: 'operator' },
    { id: file.desks.inference, role: 'inference desk (holds the Anthropic key)' },
    { id: file.desks.data, role: 'x402 data desk' },
    ...file.agents.map((a) => ({ id: a.accountId, role: `${a.role} ${a.name}` })),
    ...file.agents.filter((a) => a.evmAddress).map((a) => ({ id: a.evmAddress!, role: `${a.role} ${a.name} (EVM alias)` })),
    ...(process.env['PROJECT_ACCOUNTS'] ?? '').split(',').filter(Boolean).map((id) => ({ id: id.trim(), role: 'listed in PROJECT_ACCOUNTS' })),
  ];
  const unique = [...new Map(projectAccounts.map((a) => [a.id.toLowerCase(), a])).values()];
  writeJson(resolve(DEPLOYMENTS, 'project-accounts.json'), { note: 'Accounts controlled by the Soft Landing team. Revenue from these is Builder_Funded_Revenue.', accounts: unique });
  console.log(`Wrote ${AGENTS_FILE}`);
  client.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
