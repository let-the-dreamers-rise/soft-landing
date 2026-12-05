/**
 * Soft Landing services: one process (`pnpm services`) running the Watcher, the Settler, three
 * Rescuer_Agents and two Liquidator_Agents against Hedera testnet (Requirement 5.1).
 *
 * Every agent has its own Hedera account: its EVM alias signs pool transactions and its Hedera
 * client pays for its own Bid_Topic messages.
 */
import './env.js';
import { Client, PrivateKey } from '@hiero-ledger/sdk';
import { createPoolClient, hashscanTopicUrl } from '@soft-landing/core';
import { BidderAgent, LIQUIDATOR_STRATEGIES, RESCUER_STRATEGIES, type Strategy } from './agents/bidder.js';
import { HcsBus, type Bus } from './bus.js';
import { loadConfig, type AgentConfig, type ServicesConfig } from './config.js';
import { Settler } from './settler.js';
import { Watcher, type Log } from './watcher.js';

export const log: Log = (event, data) => {
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));
};

function parseKey(k: string): PrivateKey {
  const raw = k.startsWith('0x') ? k.slice(2) : k;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return PrivateKey.fromStringECDSA(raw);
  return PrivateKey.fromStringDer(k);
}

export function strategyFor(a: AgentConfig): Strategy {
  const list = a.role === 'rescuer' ? RESCUER_STRATEGIES : LIQUIDATOR_STRATEGIES;
  const s = list.find((x) => x.id === a.name);
  if (!s) throw new Error(`no strategy named ${a.name}`);
  return s;
}

export type Running = { watcher: Watcher; settler: Settler; agents: BidderAgent[]; stop(): void };

/** Wires everything. `bus` and `makeAgentBus` can be swapped for tests or a local run. */
export function startServices(cfg: ServicesConfig, opts: { bus: Bus; agentBus?: (a: AgentConfig) => { bus: Bus; client?: Client } } ): Running {
  const servicePool = createPoolClient({ deployments: cfg.deployments, rpcUrl: cfg.rpcUrl, privateKey: cfg.serviceKey });
  const watcher = new Watcher({ pool: servicePool, bus: opts.bus, log });
  const settler = new Settler({ pool: servicePool, bus: opts.bus, backstop: cfg.backstop, log });
  const agents = cfg.agents.map((a) => {
    const pool = createPoolClient({ deployments: cfg.deployments, rpcUrl: cfg.rpcUrl, privateKey: a.key });
    const ab = opts.agentBus?.(a) ?? { bus: opts.bus };
    return new BidderAgent({ name: a.name, role: a.role, accountId: a.accountId, bidder: a.address, strategy: strategyFor(a), pool, bus: ab.bus, hcsClient: ab.client, log });
  });
  settler.start();
  for (const a of agents) a.start();
  watcher.start();
  return {
    watcher,
    settler,
    agents,
    stop() {
      watcher.stop();
      settler.stop();
      for (const a of agents) a.stop();
    },
  };
}

async function main(): Promise<void> {
  const r = loadConfig(process.env);
  if (!r.ok) {
    console.error('services: cannot start on Hedera testnet.');
    if (r.missing.length) console.error(`  missing env: ${r.missing.join(', ')}`);
    for (const e of r.errors) console.error(`  ${e}`);
    console.error('  Fill .env (see .env.example and docs/NEEDS_ASH.md). For a no-secrets run use: pnpm e2e:local');
    process.exit(1);
  }
  const cfg = r.config;
  const operator = Client.forTestnet().setOperator(cfg.operatorId, parseKey(cfg.operatorKey));
  const onError = (e: unknown) => log('mirror.error', { error: String(e) });
  const bus = new HcsBus(cfg.bidTopicId, operator, { onError });
  const running = startServices(cfg, {
    bus,
    agentBus: (a) => {
      const client = Client.forTestnet().setOperator(a.accountId, parseKey(a.key));
      return { bus: new HcsBus(cfg.bidTopicId, client, { onError }), client };
    },
  });
  log('services.started', {
    pool: cfg.deployments.LendingPool,
    bidTopic: hashscanTopicUrl(cfg.bidTopicId),
    agents: running.agents.map((a) => `${a.name}:${a.o.accountId}:${a.o.bidder}`),
  });
  const shutdown = () => {
    running.stop();
    operator.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop()!);
if (isMain) void main();
