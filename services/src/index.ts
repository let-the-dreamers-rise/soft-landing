/**
 * Soft Landing services: one process (`pnpm services`) running against Hedera testnet:
 *
 * - the Watcher (opens rounds, publishes Mayday) and the Settler (decrypts, reveals, settles);
 * - the Rescuer_Agents and Liquidator_Agents from the ENS fleet (Requirement 5.1, 15.2, 20.6). On
 *   each Mayday a rescuer runs its full round: x402 data purchase, Claude fee decision clamped to
 *   Fee_Bounds, inference payment, tlock-sealed Decision_Record, then its sealed bid and commitment;
 * - the x402 BTC volatility data desk the rescuers buy from (Requirement 19);
 * - the earnings watcher, which posts each winning agent's revenue to the Agent_Ledger;
 * - the Phone_Call_Service (`services/src/phone`, Twilio) when its env is set: a Mayday on a phone
 *   loan rings the borrower's real phone. `PHONE_IN_SERVICES=false` keeps it in its own process
 *   (`pnpm phone`).
 *
 * Every agent has its own Hedera account: its EVM alias signs pool transactions and its Hedera
 * client pays for its own HCS messages, x402 purchases and inference.
 */
import './env.js';
import { Client, PrivateKey } from '@hiero-ledger/sdk';
import { createPoolClient, hashscanTopicUrl, submitMessage } from '@soft-landing/core';
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { BidderAgent, type Strategy } from './agents/bidder.js';
import { EarningsWatcher } from './agents/earnings.js';
import { FleetDirectory } from './agents/ens.js';
import { sdkHbarTransfer } from './agents/inference.js';
import { AgentLedger, ProjectAccounts } from './agents/ledger.js';
import { createAnthropicLlm } from './agents/llm.js';
import { economyStrategy, paramsStrategy } from './agents/roundStrategy.js';
import { buyVolatility, createAgentPaidFetch } from './agents/x402Buyer.js';
import { HcsBus, type Bus } from './bus.js';
import { loadPhoneConfig } from './phone/config.js';
import { FleetSync } from './fleetSync.js';
import { readDeployments } from './phone/grounding.js';
import { loadConfig, selectActiveAgents, type AgentConfig, type ServicesConfig } from './config.js';
import { startDataDesk } from './data/marketData.js';
import { Settler } from './settler.js';
import { Watcher, type Log } from './watcher.js';

export const log: Log = (event, data) => {
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));
};

export function parseKey(k: string): PrivateKey {
  const raw = k.startsWith('0x') ? k.slice(2) : k;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return PrivateKey.fromStringECDSA(raw);
  return PrivateKey.fromStringDer(k);
}

/** Per-agent runtime pieces: its own Hedera client and buses. */
export type AgentRuntime = { bus: Bus; client?: Client; strategy: Strategy; ledger?: AgentLedger };

/** Builds an agent's strategy. Rescuers with the economy configured run the full round. */
export function agentStrategy(a: AgentConfig, cfg: ServicesConfig, client: Client | undefined, dataDeskUrl: string | undefined): { strategy: Strategy; ledger?: AgentLedger } {
  const llm = createAnthropicLlm();
  const eco = cfg.economy;
  if (a.role !== 'rescuer' || !eco || !client) return { strategy: paramsStrategy(a.profile.strategy, llm) };
  const ledger = new AgentLedger(client, eco.ledgerTopicId, new ProjectAccounts(eco.projectAccounts));
  const paidFetch = createAgentPaidFetch(a.accountId, a.key);
  const strategy = economyStrategy(
    a.profile,
    {
      ...(llm ? { llm } : {}),
      ...(dataDeskUrl
        ? { buyVolatility: () => buyVolatility({ paidFetch, url: dataDeskUrl, agent: a.accountId, priceTinybars: eco.dataPriceTinybars, hbarUsdMicros: eco.hbarUsdMicros, seller: eco.dataDeskAccount }) }
        : {}),
      transfer: sdkHbarTransfer(client),
      inferenceDesk: eco.inferenceDesk,
      hbarUsdMicros: eco.hbarUsdMicros,
      postLedger: (entry) => ledger.post(entry),
      postDecision: (m) => submitMessage(client, eco.decisionTopicId, m),
      log: (msg) => log('agent.round', { agent: a.name, msg }),
    },
    log,
  );
  return { strategy, ledger };
}

export type Running = { watcher: Watcher; settler: Settler; fleet: FleetSync; readonly agents: BidderAgent[]; earnings?: EarningsWatcher; stop(): void };

/** Wires everything. untime builds each agent's bus, client and strategy (swappable for tests and local runs). */
export function startServices(cfg: ServicesConfig, agents: AgentConfig[], opts: { bus: Bus; runtime: (a: AgentConfig) => AgentRuntime }): Running {
  const servicePool = createPoolClient({ deployments: cfg.deployments, rpcUrl: cfg.rpcUrl, privateKey: cfg.serviceKey });
  const watcher = new Watcher({ pool: servicePool, bus: opts.bus, log });
  const settler = new Settler({ pool: servicePool, bus: opts.bus, backstop: cfg.backstop, log });
  const fleet = new FleetSync(
    (a) => {
      const pool = createPoolClient({ deployments: cfg.deployments, rpcUrl: cfg.rpcUrl, privateKey: a.key });
      const rt = opts.runtime(a);
      const bidder = new BidderAgent({ name: a.name, role: a.role, accountId: a.accountId, bidder: a.address, strategy: rt.strategy, pool, bus: rt.bus, hcsClient: rt.client, log });
      return { bidder, ...(rt.ledger ? { poster: { accountId: a.accountId, post: (e: Parameters<AgentLedger['post']>[0]) => rt.ledger!.post(e) } } : {}) };
    },
    new Map(),
    log,
  );
  let earnings: EarningsWatcher | undefined;
  if (cfg.economy) {
    const pub = servicePool.publicClient;
    earnings = new EarningsWatcher({
      agents: fleet.posters,
      async getLogs(fromBlock) {
        const toBlock = await pub.getBlockNumber();
        const from = fromBlock === 0n ? toBlock : fromBlock;
        if (from > toBlock) return { logs: [], toBlock: from - 1n };
        const logs = await pub.getLogs({ address: cfg.deployments.LendingPool, fromBlock: from, toBlock });
        return { logs, toBlock };
      },
      borrowerOf: async (id) => (await servicePool.getLoan(id)).borrower,
      log,
    });
    earnings.start();
  }
  settler.start();
  fleet.apply(agents);
  watcher.start();
  return {
    watcher,
    settler,
    fleet,
    get agents() {
      return fleet.bidders;
    },
    ...(earnings ? { earnings } : {}),
    stop() {
      watcher.stop();
      settler.stop();
      earnings?.stop();
      fleet.stopAll();
    },
  };
}

/** Resolves both ENS subtrees, keeping the last good set on disk (labelled cached on failure). */
async function resolveEnsFleets(cfg: ServicesConfig) {
  if (!cfg.ens) return null;
  const reader = createPublicClient({ chain: sepolia, transport: http(cfg.ens.rpcUrl) });
  const cache = (role: string) => new URL(`../../deployments/.ens-cache-${role}.json`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const [rescuer, liquidator] = await Promise.all([
    new FleetDirectory(reader, cfg.ens.root, 'rescuer', cache('rescuer')).get(),
    new FleetDirectory(reader, cfg.ens.root, 'liquidator', cache('liquidator')).get(),
  ]);
  return { rescuer, liquidator };
}

/** How often pnpm services re-reads the ENS fleet. */
export const ENS_REFRESH_MS = 60_000;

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
  if (!cfg.economy) log('economy.off', { missing: cfg.economyMissing, effect: 'agents bid without x402 data, Decision_Records or ledger entries' });

  // Active agent set from the ENS fleet (no hard-coded list).
  const active = selectActiveAgents(cfg.agents, await resolveEnsFleets(cfg));
  log('fleet.active', { source: active.source, note: active.note, agents: active.agents.map((a) => a.profile.ensName), external: active.external });

  // x402 data desk.
  let dataDeskUrl = cfg.economy?.dataDeskUrl;
  if (cfg.economy && !dataDeskUrl && process.env['DATA_DESK_DISABLE'] !== 'true') {
    const desk = await startDataDesk(
      { payTo: cfg.economy.dataDeskAccount, priceTinybars: cfg.economy.dataPriceTinybars, ...(process.env['X402_FACILITATOR_URL'] ? { facilitatorUrl: process.env['X402_FACILITATOR_URL'] } : {}) },
      cfg.economy.dataDeskPort,
    );
    dataDeskUrl = desk.url;
    log('data_desk.started', { url: desk.url, payTo: cfg.economy.dataDeskAccount, priceTinybars: String(cfg.economy.dataPriceTinybars) });
  }

  // Phone_Call_Service in the same process when configured (it runs its own HTTP server and Mayday watch).
  if (process.env['PHONE_IN_SERVICES'] !== 'false') {
    const phone = loadPhoneConfig(process.env, { deployments: readDeployments() });
    if (phone.ok) {
      process.env['PHONE_EMBEDDED'] = '1';
      await import('./phone/main.js');
      log('phone.started', { port: phone.config.port, mode: phone.config.mode });
    } else {
      log('phone.off', { reasons: phone.errors, hint: 'see docs/PHONE_CALL.md, or run pnpm phone separately' });
    }
  }

  const operator = Client.forTestnet().setOperator(cfg.operatorId, parseKey(cfg.operatorKey));
  const onError = (e: unknown) => log('mirror.error', { error: String(e) });
  const bus = new HcsBus(cfg.bidTopicId, operator, { onError });
  const clients: Client[] = [operator];
  const running = startServices(cfg, active.agents, {
    bus,
    runtime: (a) => {
      const client = Client.forTestnet().setOperator(a.accountId, parseKey(a.key));
      clients.push(client);
      return { bus: new HcsBus(cfg.bidTopicId, client, { onError }), client, ...agentStrategy(a, cfg, client, dataDeskUrl) };
    },
  });
  log('services.started', {
    pool: cfg.deployments.LendingPool,
    bidTopic: hashscanTopicUrl(cfg.bidTopicId),
    agents: running.agents.map((a) => `${a.name}:${a.o.accountId}:${a.o.bidder}`),
  });
  // ENS stays the live source of truth: a pruned subname stops bidding, a spawned one starts, within a minute.
  const refresh = setInterval(() => {
    void (async () => {
      try {
        const envAgents = new URL('../../.env.agents', import.meta.url);
        try {
          process.loadEnvFile(envAgents); // keys of agents the Fleet_Manager just spawned
        } catch {
          /* no file yet */
        }
        const next = loadConfig(process.env);
        if (!next.ok) return log('fleet.refresh_skipped', { missing: next.missing, errors: next.errors });
        const now = selectActiveAgents(next.config.agents, await resolveEnsFleets(next.config));
        running.fleet.apply(now.agents);
      } catch (e) {
        log('fleet.refresh_error', { error: (e as Error).message });
      }
    })();
  }, ENS_REFRESH_MS);
  const shutdown = () => {
    clearInterval(refresh);
    running.stop();
    for (const c of clients) c.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop()!);
if (isMain) void main();
