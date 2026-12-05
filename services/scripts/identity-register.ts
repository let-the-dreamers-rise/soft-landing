/**
 * Registers every agent's Agent_Identity on Hedera TESTNET (Requirement 25.1):
 * 1. an ERC-8004 entry in AgentIdentityRegistry (IDENTITY_REGISTRY_ADDRESS, deployed with
 *    contracts/script/DeployIdentity.s.sol) with the Hedera account, ENS name, quote endpoint and UAID;
 * 2. an HCS-14 `agent_identity` message on the identity topic.
 * Writes agentId, UAID and links back to deployments/agents-testnet.json.
 *
 * Usage: pnpm --filter @soft-landing/services identity:register
 */
import { AccountId, Client, PrivateKey } from '@hiero-ledger/sdk';
import { hashscanTxUrl, submitMessage } from '@soft-landing/core';
import { createPublicClient, createWalletClient, defineChain, http, parseEventLogs, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { agentHcs14Data, dataUri, hcs14Uaid, identityMessage, identityMetadata, IDENTITY_REGISTRY_ABI, registrationFile } from '../src/agents/identity.js';
import { AGENTS_FILE, loadEnv, need, readAgentsFile, writeJson } from './lib.js';

export const hederaTestnet = defineChain({
  id: 296,
  name: 'Hedera Testnet',
  nativeCurrency: { name: 'HBAR', symbol: 'HBAR', decimals: 18 },
  rpcUrls: { default: { http: [process.env['HEDERA_RPC_URL'] ?? 'https://testnet.hashio.io/api'] } },
});

async function main() {
  loadEnv();
  const file = readAgentsFile();
  if (!file) throw new Error('Run agents:setup first');
  const registry = (process.env['IDENTITY_REGISTRY_ADDRESS'] ?? file.identityRegistry) as Address | undefined;
  if (!registry) throw new Error('Set IDENTITY_REGISTRY_ADDRESS (deploy contracts/script/DeployIdentity.s.sol first)');
  file.identityRegistry = registry;
  const account = privateKeyToAccount(need('EVM_PRIVATE_KEY') as Hex);
  const pub = createPublicClient({ chain: hederaTestnet, transport: http() });
  if ((await pub.getChainId()) !== 296) throw new Error('RPC is not Hedera testnet (296)');
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport: http() });
  const hcs = Client.forTestnet().setOperator(AccountId.fromString(need('OPERATOR_ID')), PrivateKey.fromString(need('OPERATOR_KEY')));

  for (const agent of file.agents) {
    if (agent.identity) continue;
    const next = (await pub.readContract({ address: registry, abi: IDENTITY_REGISTRY_ABI, functionName: 'totalAgents' })) + 1n;
    const uaid = hcs14Uaid(agentHcs14Data(agent), { uid: next.toString(), domain: agent.ensName });
    const hash = await wallet.writeContract({
      address: registry,
      abi: IDENTITY_REGISTRY_ABI,
      functionName: 'register',
      args: [dataUri(registrationFile(agent, registry, next)), identityMetadata(agent, uaid)],
    });
    const receipt = await pub.waitForTransactionReceipt({ hash });
    const [registered] = parseEventLogs({ abi: IDENTITY_REGISTRY_ABI, eventName: 'Registered', logs: receipt.logs });
    const agentId = registered!.args.agentId.toString();
    const finalUaid = agentId === next.toString() ? uaid : hcs14Uaid(agentHcs14Data(agent), { uid: agentId, domain: agent.ensName });
    const posted = await submitMessage(hcs, file.topics.identity!, identityMessage(agent, finalUaid));
    agent.identity = { agentId, uaid: finalUaid, registerTx: `https://hashscan.io/testnet/transaction/${hash}`, hcsMessage: posted.hashscanUrl };
    console.log(`${agent.ensName}: agentId ${agentId} ${agent.identity.registerTx} ${posted.hashscanUrl} (${hashscanTxUrl(posted.transactionId)})`);
    writeJson(AGENTS_FILE, file);
  }
  hcs.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
