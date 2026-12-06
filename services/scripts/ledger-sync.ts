/**
 * Posts each winning agent's settlement revenue to the Agent_Ledger once, from the agent's own
 * account, by scanning the pool's RescueSettled and LiquidationSettled events (Requirements 18.1,
 * 18.4, 18.6). `pnpm services` does the same continuously; this one-shot covers settlements made
 * while it was not running (for example by `pnpm e2e`).
 *
 * Idempotent: rounds that already have a revenue entry on the Agent_Ledger (matched by txRef) are skipped.
 *
 *   pnpm --filter @soft-landing/services ledger:sync
 */
import '../src/env.js';
import { Client } from '@hiero-ledger/sdk';
import { createPoolClient, fetchMessages } from '@soft-landing/core';
import { EarningsWatcher } from '../src/agents/earnings.js';
import { AgentLedger, ProjectAccounts } from '../src/agents/ledger.js';
import { loadConfig } from '../src/config.js';
import { parseKey } from '../src/index.js';

const r = loadConfig(process.env);
if (!r.ok) {
  console.error(`blocked: ${[...r.missing, ...r.errors].join('; ')}`);
  process.exit(1);
}
const cfg = r.config;
if (!cfg.economy) {
  console.error(`blocked: economy not configured (${cfg.economyMissing.join(', ')})`);
  process.exit(1);
}
const eco = cfg.economy;
const pool = createPoolClient({ deployments: cfg.deployments, rpcUrl: cfg.rpcUrl });

// txRefs already on the ledger.
const existing = new Set<string>();
let cursor: string | undefined;
for (;;) {
  const page = await fetchMessages(eco.ledgerTopicId, cursor);
  for (const m of page.messages) if (m.message.type === 'ledger') existing.add(m.message.txRef.toLowerCase());
  if (!page.messages.length || page.lastTimestamp === cursor) break;
  cursor = page.lastTimestamp;
}

const clients: Client[] = [];
const agents = new Map(
  cfg.agents.map((a) => {
    const client = Client.forTestnet().setOperator(a.accountId, parseKey(a.key));
    clients.push(client);
    const ledger = new AgentLedger(client, eco.ledgerTopicId, new ProjectAccounts(eco.projectAccounts));
    return [
      a.address.toLowerCase(),
      {
        accountId: a.accountId,
        post: async (e: Parameters<AgentLedger['post']>[0]) => {
          if (existing.has(e.txRef.toLowerCase())) return console.log(`skip ${a.name}: ${e.txRef} already on the ledger`);
          const res = await ledger.post(e);
          console.log(`${a.name} ${e.action}: revenue ${e.revenue} costs ${e.costs} micro-USD -> ${res.hashscanUrl}`);
        },
      },
    ] as const;
  }),
);

const deployed = JSON.parse(await import('node:fs').then((fs) => fs.readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8'))) as { deployedAtBlock: number };
const pub = pool.publicClient;
const watcher = new EarningsWatcher(
  {
    agents,
    async getLogs(fromBlock) {
      const toBlock = await pub.getBlockNumber();
      const logs = await pub.getLogs({ address: cfg.deployments.LendingPool, fromBlock, toBlock });
      return { logs, toBlock };
    },
    borrowerOf: async (id) => (await pool.getLoan(id)).borrower,
  },
  BigInt(deployed.deployedAtBlock),
);
const posted = await watcher.tick();
console.log(`done: ${posted} settlement(s) processed`);
for (const c of clients) c.close();
process.exit(0);
