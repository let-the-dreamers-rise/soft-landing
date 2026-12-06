/**
 * End-to-end rescue (task 7.6). Opens a loan, starts a labelled crash simulation, lets the Watcher,
 * three Rescuer_Agents and the Settler run, accepts the winning rescue as the borrower's
 * Agent_Delegate (the on-chain half of "land it"), and prints every transaction.
 *
 * Two targets:
 * - `testnet`: Hedera testnet through hashio, real HCS Bid_Topic, real drand. Needs the .env secrets.
 * - `local`: the same contracts on a local anvil node started with chain id 296, an in-process
 *   Bid_Topic, and real drand quicknet. Needs no secrets; proves the contracts, the agents, tlock and
 *   the settler work together. It is labelled LOCAL in its output and is never shown as testnet.
 *
 * Scenario `liquidation` crashes below HF 1 instead and reports the Borrower_Refund.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client, PrivateKey } from '@hiero-ledger/sdk';
import {
  WAD,
  createPoolClient,
  hashscanEvmTxUrl,
  hashscanTopicUrl,
  hederaTestnet,
  lendingPoolAbi,
  parseDeployments,
  savingsEstimate,
  simulatedFeedAbi,
  testTokenAbi,
  type Deployments,
} from '@soft-landing/core';
import { createPublicClient, createWalletClient, decodeEventLog, formatUnits, http, parseEventLogs, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { BidderAgent, type BidderEvent } from './agents/bidder.js';
import { HcsBus, MemoryBus, type Bus } from './bus.js';
import { LIQUIDATOR_STRATEGY_PARAMS, RESCUER_STRATEGY_PARAMS } from './agents/profiles.js';
import { createAnthropicLlm } from './agents/llm.js';
import { paramsStrategy } from './agents/roundStrategy.js';
import type { Strategy } from './agents/bidder.js';
import { sepolia } from 'viem/chains';
import { FleetDirectory } from './agents/ens.js';
import { loadConfig, selectActiveAgents, type AgentConfig } from './config.js';
import { agentStrategy } from './index.js';
import { Settler, type SettlerEvent } from './settler.js';
import { Watcher, type WatcherEvent } from './watcher.js';

export type E2EOptions = { target: 'local' | 'testnet'; scenario: 'rescue' | 'liquidation'; port?: number };

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** anvil's well-known dev keys (public, test-only). */
const ANVIL_KEYS: Hex[] = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba',
  '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
  '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356',
];

const line = (s = '') => console.log(s);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Ctx = {
  label: string;
  rpcUrl: string;
  deployments: Deployments;
  ownerKey: Hex;
  borrowerKey: Hex;
  delegateKey: Hex;
  agents: AgentConfig[];
  bus: Bus;
  agentBus: (a: AgentConfig) => { bus: Bus; client?: Client };
  strategyFor: (a: AgentConfig, client?: Client) => Strategy;
  txUrl: (h: Hex) => string;
  cleanup: () => void;
};

async function startAnvil(port: number): Promise<ChildProcess> {
  const p = spawn('anvil', ['--chain-id', '296', '--block-time', '1', '--port', String(port), '--silent'], { stdio: 'ignore' });
  const rpc = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) });
      if (r.ok) return p;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  p.kill();
  throw new Error('anvil did not start (is Foundry installed?)');
}

async function localCtx(port: number): Promise<Ctx> {
  const anvil = await startAnvil(port);
  const rpcUrl = `http://127.0.0.1:${port}`;
  const file = `${ROOT}deployments/local.json`;
  const r = spawnSync('forge', ['script', 'script/Deploy.s.sol:Deploy', '--rpc-url', rpcUrl, '--broadcast', '--slow'], {
    cwd: `${ROOT}contracts`,
    env: { ...process.env, EVM_PRIVATE_KEY: ANVIL_KEYS[0], DEPLOYMENTS_FILE: file },
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) {
    anvil.kill();
    throw new Error(`forge script failed:\n${r.stdout}\n${r.stderr}`);
  }
  const deployments = parseDeployments(JSON.parse(readFileSync(file, 'utf8')));
  const params = [...RESCUER_STRATEGY_PARAMS.map((s) => ['rescuer', s] as const), ...LIQUIDATOR_STRATEGY_PARAMS.map((s) => ['liquidator', s] as const)];
  const agents: AgentConfig[] = params.map(([role, strategy], i) => {
    const key = ANVIL_KEYS[3 + i]!;
    const address = privateKeyToAccount(key).address;
    const accountId = `local-${i + 1}`;
    const profile = { name: strategy.id, role, accountId, evmAddress: address, ensName: `(local) ${strategy.id}`, strategy, endpoint: '' };
    return { name: strategy.id, role, accountId, key, address, profile };
  });
  const llm = createAnthropicLlm();
  const bus = new MemoryBus({ topicId: '0.0.0' });
  return {
    label: 'LOCAL anvil (chain id 296), in-process Bid_Topic, real drand quicknet',
    rpcUrl,
    deployments,
    ownerKey: ANVIL_KEYS[0]!,
    borrowerKey: ANVIL_KEYS[1]!,
    delegateKey: ANVIL_KEYS[2]!,
    agents,
    bus,
    agentBus: () => ({ bus }),
    strategyFor: (a) => paramsStrategy(a.profile.strategy, llm),
    txUrl: (h) => `(local) ${h}`,
    cleanup: () => anvil.kill(),
  };
}

function parseHederaKey(k: string): PrivateKey {
  const raw = k.startsWith('0x') ? k.slice(2) : k;
  return /^[0-9a-fA-F]{64}$/.test(raw) ? PrivateKey.fromStringECDSA(raw) : PrivateKey.fromStringDer(k);
}

async function testnetCtx(): Promise<Ctx> {
  const r = loadConfig(process.env);
  const extra = ['E2E_BORROWER_KEY', 'E2E_DELEGATE_KEY'].filter((k) => !process.env[k]);
  if (!r.ok || extra.length) {
    const missing = r.ok ? extra : [...r.missing, ...extra];
    throw new Error(`blocked: missing ${missing.join(', ')}${r.ok ? '' : ' ' + r.errors.join('; ')}. See docs/NEEDS_ASH.md, or run with --local.`);
  }
  const cfg = r.config;
  // The active agents are the ones the ENS fleet on Sepolia lists, as in pnpm services (Requirement 20.6).
  let fleets = null;
  if (cfg.ens) {
    const reader = createPublicClient({ chain: sepolia, transport: http(cfg.ens.rpcUrl) });
    const [rescuer, liquidator] = await Promise.all([
      new FleetDirectory(reader, cfg.ens.root, 'rescuer').get(),
      new FleetDirectory(reader, cfg.ens.root, 'liquidator').get(),
    ]);
    fleets = { rescuer, liquidator };
  }
  const active = selectActiveAgents(cfg.agents, fleets);
  line(`Agents (${active.source}): ${active.agents.map((a) => a.profile.ensName).join(', ')}`);
  const operator = Client.forTestnet().setOperator(cfg.operatorId, parseHederaKey(cfg.operatorKey));
  return {
    label: 'Hedera testnet (hashio, chain 296), HCS Bid_Topic ' + hashscanTopicUrl(cfg.bidTopicId),
    rpcUrl: cfg.rpcUrl,
    deployments: cfg.deployments,
    ownerKey: cfg.serviceKey,
    borrowerKey: process.env['E2E_BORROWER_KEY'] as Hex,
    delegateKey: process.env['E2E_DELEGATE_KEY'] as Hex,
    agents: active.agents,
    bus: new HcsBus(cfg.bidTopicId, operator),
    agentBus: (a) => {
      const client = Client.forTestnet().setOperator(a.accountId, parseHederaKey(a.key));
      return { bus: new HcsBus(cfg.bidTopicId, client), client };
    },
    strategyFor: (a, client) => agentStrategy(a, cfg, client, cfg.economy?.dataDeskUrl).strategy,
    txUrl: hashscanEvmTxUrl,
    cleanup: () => operator.close(),
  };
}

export async function runE2E(o: E2EOptions): Promise<{ ok: boolean; summary: Record<string, unknown> }> {
  const ctx = o.target === 'local' ? await localCtx(o.port ?? 8546) : await testnetCtx();
  const summary: Record<string, unknown> = { target: ctx.label, scenario: o.scenario };
  try {
    return await scenario(ctx, o, summary);
  } finally {
    ctx.cleanup();
  }
}

async function scenario(ctx: Ctx, o: E2EOptions, summary: Record<string, unknown>) {
  const d = ctx.deployments;
  const transport = http(ctx.rpcUrl);
  const pub = createPublicClient({ chain: hederaTestnet, transport });
  const wallet = (key: Hex) => createWalletClient({ account: privateKeyToAccount(key), chain: hederaTestnet, transport });
  const owner = wallet(ctx.ownerKey);
  const borrower = wallet(ctx.borrowerKey);
  const delegate = privateKeyToAccount(ctx.delegateKey);
  const tx = async (label: string, p: Promise<Hex>) => {
    const h = await p;
    const rc = await pub.waitForTransactionReceipt({ hash: h });
    if (rc.status !== 'success') throw new Error(`${label} reverted: ${h}`);
    line(`  ${label.padEnd(34)} ${ctx.txUrl(h)}`);
    return rc;
  };

  line(`Soft Landing end-to-end ${o.scenario} on ${ctx.label}`);
  line('Price source: SimulatedFeed crash simulation (owner-set, labelled; not a market price).');
  line();
  line('1. Fund agents and borrower (test tokens only)');
  const rescuers = ctx.agents.filter((a) => a.role === (o.scenario === 'rescue' ? 'rescuer' : 'liquidator'));
  for (const a of rescuers) {
    await tx(`mint 100,000 tUSD -> ${a.name}`, owner.writeContract({ address: d.tUSD, abi: testTokenAbi, functionName: 'mint', args: [a.address, 100_000n * WAD] }));
  }
  await tx('mint 1 tBTC -> borrower', owner.writeContract({ address: d.tBTC, abi: testTokenAbi, functionName: 'mint', args: [borrower.account.address, WAD] }));
  await tx('set price 60,000 (simulated)', owner.writeContract({ address: d.SimulatedFeed, abi: simulatedFeedAbi, functionName: 'setPrice', args: [60_000n * WAD] }));

  line('2. Open the loan: 1 tBTC collateral, 38,400 tUSD debt (HF 1.25), mandate: fee cap 5%, target HF 1.20');
  await tx('approve tBTC', borrower.writeContract({ address: d.tBTC, abi: testTokenAbi, functionName: 'approve', args: [d.LendingPool, WAD] }));
  const debt = 38_400n * WAD;
  const openRc = await tx(
    'openLoan',
    borrower.writeContract({
      address: d.LendingPool,
      abi: lendingPoolAbi,
      functionName: 'openLoan',
      args: [WAD, debt, { maxRescueFeeBps: 500, targetHF: (120n * WAD) / 100n, autoAccept: false, autoAcceptHF: WAD, delegate: delegate.address, perCommandTopUp: 0n }],
    }),
  );
  const opened = parseEventLogs({ abi: lendingPoolAbi, logs: openRc.logs, eventName: 'LoanOpened' })[0];
  const loanId = (opened?.args as { loanId: bigint }).loanId;
  summary['loanId'] = loanId.toString();

  line('3. Start services: Watcher, Settler, agents');
  const servicePool = createPoolClient({ deployments: d, rpcUrl: ctx.rpcUrl, privateKey: ctx.ownerKey });
  const events: (WatcherEvent | SettlerEvent | BidderEvent)[] = [];
  const show = (e: WatcherEvent | SettlerEvent | BidderEvent) => {
    events.push(e);
    if (e.kind === 'opened') line(`  Mayday: ${e.roundKind} round ${e.roundId} for loan ${e.loanId} (${ctx.txUrl(e.txHash as Hex)})`);
    if (e.kind === 'bid_posted') line(`  ${e.agent} sealed bid posted: ${e.seal.ciphertextPrefix}... commit ${ctx.txUrl(e.commit.txHash)}`);
    if (e.kind === 'decided' && !e.decision.bid) line(`  ${e.agent} declined: ${e.decision.rationale}`);
    if (e.kind === 'revealed') line(`  revealed ${e.bidder} at ${e.feeBps} bps ${ctx.txUrl(e.txHash)}`);
    if (e.kind === 'invalid_bid') line(`  invalid bid from ${e.bid.bidder}: ${e.bid.reason}`);
    if (e.kind === 'finalized') line(`  finalized ${ctx.txUrl(e.txHash)}`);
    if (e.kind === 'settled') line(`  ${e.how} ${ctx.txUrl(e.txHash)}`);
    if (e.kind === 'error') line(`  ! ${'agent' in e ? e.agent : 'step' in e ? e.step : 'watcher'}: ${e.error}`);
  };
  const watcher = new Watcher({ pool: servicePool, bus: ctx.bus, onEvent: show });
  const settler = new Settler({ pool: servicePool, bus: ctx.bus, backstop: true, onEvent: show });
  const agents = rescuers.map((a) => {
    const ab = ctx.agentBus(a);
    return new BidderAgent({
      name: a.name,
      role: a.role,
      accountId: a.accountId,
      bidder: a.address,
      strategy: ctx.strategyFor(a, ab.client),
      pool: createPoolClient({ deployments: d, rpcUrl: ctx.rpcUrl, privateKey: a.key }),
      bus: ab.bus,
      hcsClient: ab.client,
      onEvent: show,
    });
  });
  settler.start();
  for (const a of agents) a.start();
  watcher.start();

  try {
    const target = o.scenario === 'rescue' ? 49_500n : 46_000n; // HF 1.031 (rescue band) or 0.958 (liquidation)
    if (o.scenario === 'rescue') {
      line(`4. Crash simulation: 60,000 -> ${target.toLocaleString()} over 12 s`);
      await tx('startCrash (simulated)', owner.writeContract({ address: d.SimulatedFeed, abi: simulatedFeedAbi, functionName: 'startCrash', args: [60_000n * WAD, target * WAD, 12n] }));
    } else {
      // A gap-down: the price jumps straight below HF 1, so no rescue round can open first.
      line(`4. Gap-down crash simulation: 60,000 -> ${target.toLocaleString()} in one update`);
      await tx('setPrice (simulated)', owner.writeContract({ address: d.SimulatedFeed, abi: simulatedFeedAbi, functionName: 'setPrice', args: [target * WAD] }));
    }
    line('5. Waiting for the round (30 s bidding, 60 s reveal)');
    const deadline = Date.now() + 240_000;
    let roundId: bigint | undefined;
    while (Date.now() < deadline) {
      const wanted = o.scenario === 'rescue' ? 'rescue' : 'liquidation';
      // Our loan only: older loans on the shared simulated feed may open rounds of their own.
      const ev = events.find((e) => e.kind === 'opened' && e.roundKind === wanted && e.loanId === loanId) as Extract<WatcherEvent, { kind: 'opened' }> | undefined;
      roundId = ev?.roundId;
      if (roundId) {
        const round = await servicePool.getRound(roundId);
        // Consent opens when every bid is revealed (early close) or at revealEnd; accept finalizes itself.
        if (o.scenario === 'rescue' && round.state === 'Open' && (await servicePool.roundPhase(roundId)) === 'Consent') break;
        if (round.state !== 'Open') break;
      }
      await sleep(500);
    }
    if (!roundId) throw new Error('no round opened');
    summary['roundId'] = roundId.toString();
    summary['bids'] = events.filter((e) => e.kind === 'bid_posted').length;
    summary['revealed'] = events.filter((e) => e.kind === 'revealed').length;

    if (o.scenario === 'rescue') {
      line('6. "Land it": the Agent_Delegate accepts the winning rescue');
      const rc = await tx(
        'accept (delegate)',
        wallet(ctx.delegateKey).writeContract({ address: d.LendingPool, abi: lendingPoolAbi, functionName: 'accept', args: [roundId] }),
      );
      const settled = parseEventLogs({ abi: lendingPoolAbi, logs: rc.logs, eventName: 'RescueSettled' })[0];
      if (!settled) throw new Error('accept did not settle (see RoundClosed / RescueBidFailed)');
      const a = settled.args as { winner: Address; feeBps: number; repay: bigint; collateralOut: bigint };
      const hfAfter = await servicePool.healthFactor(loanId);
      const winner = rescuers.find((r) => r.address.toLowerCase() === a.winner.toLowerCase());
      // Saved = the 10% Max_Bonus a fixed-bonus liquidation of the whole debt takes, minus the fee paid (hfMath.savingsEstimate).
      const saved = savingsEstimate(debt, a.repay, BigInt(a.feeBps), 1000n);
      Object.assign(summary, {
        winner: winner?.name ?? a.winner,
        feeBps: a.feeBps,
        repay: formatUnits(a.repay, 18),
        collateralOut: formatUnits(a.collateralOut, 18),
        hfAfter: formatUnits(hfAfter, 18),
        savedEstimateTusd: formatUnits(saved, 18),
        settleTx: ctx.txUrl(rc.transactionHash),
      });
      line();
      line(`RESCUED. Winner ${summary['winner']} at ${a.feeBps} bps; repaid ${summary['repay']} tUSD; HF now ${Number(summary['hfAfter']).toFixed(3)}.`);
      line(`Saved (estimate vs a 10% fixed liquidation bonus): ${Number(summary['savedEstimateTusd']).toFixed(2)} tUSD`);
    } else {
      line('6. Liquidation auction settles with a Borrower_Refund');
      const logs = await pub.getContractEvents({ address: d.LendingPool, abi: lendingPoolAbi, fromBlock: openRc.blockNumber }); // hashio caps getLogs at 7 days
      const settled = logs.find((l) => l.eventName === 'LiquidationSettled' || l.eventName === 'BackstopLiquidation');
      if (!settled) throw new Error('liquidation did not settle');
      const ev = decodeEventLog({ abi: lendingPoolAbi, data: settled.data, topics: settled.topics });
      const a = ev.args as unknown as { borrowerRefund: bigint; seized: bigint; discountBps?: number };
      Object.assign(summary, { event: ev.eventName, discountBps: a.discountBps, seized: formatUnits(a.seized, 18), borrowerRefundTbtc: formatUnits(a.borrowerRefund, 18), tx: ctx.txUrl(settled.transactionHash!) });
      line();
      line(`LIQUIDATED by sealed auction at ${a.discountBps ?? 1000} bps; Borrower_Refund ${summary['borrowerRefundTbtc']} tBTC.`);
    }
    return { ok: true, summary };
  } finally {
    watcher.stop();
    settler.stop();
    for (const a of agents) a.stop();
  }
}
