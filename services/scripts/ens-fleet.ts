/**
 * Publishes the Agent_Fleet_Subtree on Sepolia ENSv2 (Requirements 20.1 to 20.4).
 *
 * Prerequisite (one manual step, see docs/NEEDS_ASH.md): register ENS_ROOT (for example
 * softlanding.eth) on https://sepolia.app.ens.domains with the SEPOLIA_PRIVATE_KEY wallet. The ENS
 * App sets the wallet's Permissioned Resolver on the name.
 *
 * This script then writes, in one resolver multicall, every agent's records under
 * `<label>.rescuers.<root>` and `<label>.liquidators.<root>` plus the `agent-fleet` index on
 * `rescuers.<root>` and `liquidators.<root>`, and checks resolution through the Universal Resolver.
 *
 * Usage: pnpm --filter @soft-landing/services ens:fleet
 */
import { createWalletClient, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { normalize } from 'viem/ens';
import { agentRecordCalls, fleetIndexCall, PERMISSIONED_RESOLVER_ABI, resolveFleet, SEPOLIA_CHAIN_ID, type FleetLinks } from '../src/agents/ens.js';
import { AGENTS_FILE, loadEnv, need, readAgentsFile, sepoliaClients, writeJson } from './lib.js';

async function main() {
  loadEnv();
  const file = readAgentsFile();
  if (!file) throw new Error('Run agents:setup first');
  const root = normalize(need('ENS_ROOT'));
  const account = privateKeyToAccount(need('SEPOLIA_PRIVATE_KEY') as Hex);
  const { pub, transport } = sepoliaClients();
  if ((await pub.getChainId()) !== SEPOLIA_CHAIN_ID) throw new Error('SEPOLIA_RPC_URL is not Sepolia');
  const wallet = createWalletClient({ account, chain: sepolia, transport });

  const resolver = (await pub.getEnsResolver({ name: root })) as Address;
  if (!resolver || /^0x0+$/.test(resolver)) throw new Error(`${root} has no resolver on Sepolia. Register it on sepolia.app.ens.domains first.`);

  const links: FleetLinks = {
    agentLedgerTopic: file.topics.ledger ?? '',
    decisionTopic: file.topics.decision ?? '',
  };
  const calls: Hex[] = [];
  for (const agent of file.agents) {
    const l: FleetLinks = agent.identity && file.identityRegistry
      ? { ...links, identity: { registry: file.identityRegistry as Address, agentId: agent.identity.agentId, uaid: agent.identity.uaid } }
      : links;
    calls.push(...agentRecordCalls(agent, l));
  }
  calls.push(fleetIndexCall('rescuer', root, file.agents.filter((a) => a.role === 'rescuer').map((a) => a.name)));
  calls.push(fleetIndexCall('liquidator', root, file.agents.filter((a) => a.role === 'liquidator').map((a) => a.name)));

  const hash = await wallet.writeContract({ address: resolver, abi: PERMISSIONED_RESOLVER_ABI, functionName: 'multicall', args: [calls] });
  await pub.waitForTransactionReceipt({ hash });
  console.log(`Fleet records: https://sepolia.etherscan.io/tx/${hash}`);
  file.ens = { root, resolver, txs: [...(file.ens?.txs ?? []), hash] };
  writeJson(AGENTS_FILE, file);

  for (const role of ['rescuer', 'liquidator'] as const) {
    const agents = await resolveFleet(pub, root, role);
    console.log(`${role}s resolved from ENS: ${agents.map((a) => `${a.ensName} -> ${a.accountId}`).join(', ') || '(none)'}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
