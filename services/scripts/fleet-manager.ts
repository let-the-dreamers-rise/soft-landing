/**
 * Fleet_Manager: one prune-and-spawn cycle (Requirements 20.8, 20.9).
 *
 * Reads the active rescuers from ENS (not from config), the Decision_Topic and the Agent_Ledger
 * from the Hedera mirror node, computes each rescuer's net profit over the Pruning_Window
 * (PRUNING_WINDOW_ROUNDS, default 10), prunes the negative ones from the Sepolia subtree, spawns a
 * replacement with a mutated strategy and a new funded Hedera account, and posts each event with
 * its Sepolia tx to the Decision_Topic.
 *
 * Usage: pnpm --filter @soft-landing/services fleet:cycle [--dry-run]
 */
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from '@hiero-ledger/sdk';
import { fetchMessages, submitMessage } from '@soft-landing/core';
import { createWalletClient, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { normalize } from 'viem/ens';
import { PERMISSIONED_RESOLVER_ABI, resolveFleet, SepoliaFleetRegistry } from '../src/agents/ens.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { projectAccountSet } from '../src/agents/leaderboard.js';
import { DEFAULT_PRUNING_WINDOW_ROUNDS, runFleetCycle, selectForPruning, timedOfType, windowProfits } from '../src/agents/fleet.js';
import { agentKeyVar, AGENTS_FILE, DEPLOYMENTS, loadEnv, need, readAgentsFile, sepoliaClients, writeAgentSecrets, writeJson } from './lib.js';

async function main() {
  loadEnv();
  const dryRun = process.argv.includes('--dry-run');
  const file = readAgentsFile();
  if (!file?.topics.decision || !file.topics.ledger) throw new Error('Run agents:setup first');
  const root = normalize(need('ENS_ROOT'));
  const window = Number(process.env['PRUNING_WINDOW_ROUNDS']?.trim() || DEFAULT_PRUNING_WINDOW_ROUNDS);
  const { pub, transport } = sepoliaClients();

  const rescuers = await resolveFleet(pub, root, 'rescuer');
  const liquidators = await resolveFleet(pub, root, 'liquidator');
  const decisions = timedOfType((await fetchMessages(file.topics.decision)).messages, 'sealed_decision');
  const ledger = timedOfType((await fetchMessages(file.topics.ledger)).messages, 'ledger');
  const projectsFile = JSON.parse(readFileSync(resolve(DEPLOYMENTS, 'project-accounts.json'), 'utf8')) as { accounts: { id: string }[] };
  const projects = projectAccountSet([...projectsFile.accounts.map((a) => a.id), ...(process.env['PROJECT_ACCOUNTS'] ?? '').split(',')]);
  const results = windowProfits(rescuers.map((a) => [a.accountId, a.evmAddress ?? '']), decisions, ledger, window, projects);
  for (const r of results) console.log(`${r.agent}: ${r.rounds} rounds, net ${r.netProfit ?? 'n/a'} usd_micros since ${r.windowStart ?? '-'}`);
  console.log(`To prune: ${selectForPruning(results).map((r) => r.agent).join(', ') || 'none'}`);
  if (dryRun) return;

  const account = privateKeyToAccount(need('SEPOLIA_PRIVATE_KEY') as Hex);
  const wallet = createWalletClient({ account, chain: sepolia, transport });
  const resolver = (await pub.getEnsResolver({ name: root })) as Address;
  const registry = new SepoliaFleetRegistry(
    async (calls) => {
      const hash = await wallet.writeContract({ address: resolver, abi: PERMISSIONED_RESOLVER_ABI, functionName: 'multicall', args: [calls] });
      await pub.waitForTransactionReceipt({ hash });
      return { txHash: hash };
    },
    root,
    { agentLedgerTopic: file.topics.ledger, decisionTopic: file.topics.decision },
    { rescuer: rescuers.map((a) => a.name), liquidator: liquidators.map((a) => a.name) },
  );
  const hcs = Client.forTestnet().setOperator(AccountId.fromString(need('OPERATOR_ID')), PrivateKey.fromString(need('OPERATOR_KEY')));
  const generation = Number(process.env['FLEET_GENERATION'] ?? Math.floor(Date.now() / 1000));

  const { fleet, events } = await runFleetCycle({
    fleet: [...rescuers, ...liquidators],
    decisions,
    ledger,
    registry,
    windowRounds: window,
    projects,
    generation,
    createAccount: async (label) => {
      const key = PrivateKey.generateECDSA();
      const r = await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(Number(process.env['AGENT_START_HBAR']?.trim() || '5'))).setAccountMemo(`soft-landing rescuer ${label}`).execute(hcs);
      const accountId = (await r.getReceipt(hcs)).accountId!.toString();
      writeAgentSecrets({ [agentKeyVar(label)]: key.toStringRaw() });
      return { accountId, evmAddress: `0x${key.publicKey.toEvmAddress()}` };
    },
    postEvent: async (e) => {
      const posted = await submitMessage(hcs, file.topics.decision!, e);
      console.log(`${e.event} ${e.ens} net ${e.netProfit}: ${posted.hashscanUrl} sepolia ${e.txRef}`);
    },
  });
  if (events.length > 0) {
    const kept = new Map(fleet.map((a) => [a.name, a]));
    file.agents = [...file.agents.filter((a) => kept.has(a.name)), ...fleet.filter((a) => !file.agents.some((b) => b.name === a.name))];
    writeJson(AGENTS_FILE, file);
  }
  hcs.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
