/**
 * Vault_Agent entry: `pnpm --filter @soft-landing/services tachi`.
 *
 * 1. Deploys VaultToken and RescueVault on Tachi Signet from TACHI_BORROWER_KEY (or reuses
 *    TACHI_RESCUE_VAULT / TACHI_VAULT_TOKEN), funds the vault and writes the Vault_Mandate naming the agent.
 * 2. Watches Hedera testnet: Mayday messages for HEDERA_LOAN_ID on BID_TOPIC_ID, and the SimulatedFeed price.
 * 3. On a trigger, posts the proposal to DECISION_TOPIC_ID on HCS, submits it from TACHI_AGENT_KEY, then submits
 *    one out-of-mandate action, which the vault rejects.
 * 4. Writes everything with Tachiscan links to deployments/tachi-signet.json.
 *
 * Both Tachi keys pay gas in signet sats. Testnet and signet only; nothing here has real value.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TachiClient } from '@tachibtc/tachi-sdk-ts';
import { fetchMessages } from '@soft-landing/core';
import { createPublicClient, http, parseAbi, keccak256, stringToHex, type Address, type Hex } from 'viem';
import { createHieroSubmit } from '../quote/hcsLedger.js';
import { TACHI_SIGNET_CHAIN_ID, TACHI_SIGNET_RPC_URL, createTachiExecutor, tachiKey } from './tachiExec.js';
import { DEFAULT_SETUP, buildResult, deployVault, runAgentOnce, type Artifacts } from './runVault.js';
import { priceDropTrigger, type PricePoint, type Trigger } from './vaultAgent.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const env = process.env;

function need(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`${name} is not set. See .env.example and docs/NEEDS_ASH.md.`);
  return v;
}

async function artifact(name: string): Promise<Hex> {
  const file = path.join(repo, 'contracts/out', `${name}.sol`, `${name}.json`);
  const json = JSON.parse(await readFile(file, 'utf8')) as { bytecode: { object: string } };
  return json.bytecode.object as Hex;
}

/** Stand-in destinations: deterministic addresses nobody holds a key for, named for what they represent. */
function standIn(label: string): Address {
  return `0x${keccak256(stringToHex(`soft-landing:${label}`)).slice(-40)}` as Address;
}

async function maydayFor(loanId: string, topic: string, sinceSec: number): Promise<Trigger | null> {
  const { messages } = await fetchMessages(topic, `${sinceSec}.000000000`);
  for (const m of messages.reverse()) {
    if (m.message.type === 'mayday' && m.message.loanId === loanId) {
      return { kind: 'mayday', roundId: m.message.roundId, loanId };
    }
  }
  return null;
}

async function main() {
  const rpc = new TachiClient({ baseUrl: env['TACHI_RPC_URL'] ?? TACHI_SIGNET_RPC_URL });
  const borrowerKey = tachiKey(need('TACHI_BORROWER_KEY'));
  const agentKey = tachiKey(need('TACHI_AGENT_KEY'));
  const borrower = createTachiExecutor(rpc, borrowerKey);
  const agent = createTachiExecutor(rpc, agentKey);
  const setup = {
    ...DEFAULT_SETUP,
    escrow: (env['TACHI_ESCROW'] as Address | undefined) ?? standIn('hedera-loan-escrow'),
    safeVault: (env['TACHI_SAFE_VAULT'] as Address | undefined) ?? standIn('safe-sub-vault'),
  };

  let token = env['TACHI_VAULT_TOKEN'] as Address | undefined;
  let vault = env['TACHI_RESCUE_VAULT'] as Address | undefined;
  let setupRecords: Awaited<ReturnType<typeof deployVault>>['records'] = [];
  if (!token || !vault) {
    const art: Artifacts = { vaultToken: await artifact('VaultToken'), rescueVault: await artifact('RescueVault') };
    const d = await deployVault(borrower, agentKey.address as Address, art, setup);
    ({ token, vault, records: setupRecords } = d);
    console.log(`RescueVault ${vault}, VaultToken ${token}`);
  }

  // Hedera-side signals.
  const loanId = need('HEDERA_LOAN_ID');
  const bidTopic = need('BID_TOPIC_ID');
  const feed = env['SIMULATED_FEED_ADDRESS'] as Address | undefined;
  const hedera = createPublicClient({ transport: http(env['HEDERA_RPC_URL'] ?? 'https://testnet.hashio.io/api') });
  const feedAbi = parseAbi(['function latestPrice() view returns (uint256)']);
  const prices: PricePoint[] = [];
  const started = Math.floor(Date.now() / 1000);
  const deadline = Date.now() + Number(env['VAULT_AGENT_WATCH_MS'] ?? 15 * 60_000);
  let trigger: Trigger | null = null;
  while (!trigger && Date.now() < deadline) {
    const now = Math.floor(Date.now() / 1000);
    if (feed) prices.push({ t: now, priceWad: await hedera.readContract({ address: feed, abi: feedAbi, functionName: 'latestPrice' }) });
    trigger = (await maydayFor(loanId, bidTopic, started - 3600)) ?? priceDropTrigger(prices, now);
    if (!trigger) await new Promise((r) => setTimeout(r, 15_000));
  }
  if (!trigger) console.log('No Mayday or 5 % drop seen; only the out-of-mandate guard demo runs.');

  const submit = await createHieroSubmit(need('OPERATOR_ID'), need('OPERATOR_KEY'));
  const decisionTopic = need('DECISION_TOPIC_ID');
  const run = await runAgentOnce({
    agent,
    vault,
    borrower: borrowerKey.address as Address,
    trigger,
    postDecision: async (msg) => submit(decisionTopic, JSON.stringify(msg)),
  });

  const result = buildResult({
    token,
    vault,
    borrower: borrowerKey.address as Address,
    agent: agentKey.address as Address,
    setupRecords,
    setup,
    run,
    chainId: TACHI_SIGNET_CHAIN_ID,
  });
  const out = path.join(repo, 'deployments/tachi-signet.json');
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({ ...result, decisionTopic }, null, 2) + '\n');
  console.log(`Wrote ${out}`);
  if (run.allowed) console.log(`Allowed: ${run.allowed.url}`);
  if (run.rejected) console.log(`Rejected: ${run.rejected.url}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
