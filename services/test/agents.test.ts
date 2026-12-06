import { describe, expect, it, vi } from 'vitest';
import { WAD, QUICKNET, decodeBid, fixtureChainClient, openBid, type SealedBidMessage } from '@soft-landing/core';
import { privateKeyToAccount } from 'viem/accounts';
import { MemoryBus } from '../src/bus.js';
import { BidderAgent, type BidContext, type BidderEvent } from '../src/agents/bidder.js';
import { LIQUIDATOR_STRATEGY_PARAMS, RESCUER_STRATEGY_PARAMS } from '../src/agents/profiles.js';
import { economyStrategy, paramsStrategy } from '../src/agents/roundStrategy.js';

const RESCUER_STRATEGIES = RESCUER_STRATEGY_PARAMS.map((p) => paramsStrategy(p));
const LIQUIDATOR_STRATEGIES = LIQUIDATOR_STRATEGY_PARAMS.map((p) => paramsStrategy(p));
import { createTools, runTool, softLandingPlugin } from '../src/agents/tools.js';
import { Settler, type SettlerEvent } from '../src/settler.js';
import { Watcher } from '../src/watcher.js';
import { FakePool } from './fakePool.js';

// drand quicknet round 1,000,000 has a pinned fixture beacon; start so the round ends exactly then.
const END = QUICKNET.genesisTime + (1_000_000 - 1) * QUICKNET.period;
const keys = [1, 2, 3, 4, 5].map((i) => privateKeyToAccount(`0x${i.toString(16).padStart(64, '0')}`).address);

function ctx(over: Partial<BidContext> = {}): BidContext {
  return {
    role: 'rescuer',
    roundId: 1n,
    loanId: 1n,
    loan: { debt: 40_000n * WAD } as never,
    round: { drandRound: 1_000_000, endTime: 100 } as never,
    hf: (103n * WAD) / 100n,
    priceWad: 60_000n * WAD,
    maxBps: 500,
    secondsLeft: 25,
    priceHistory: [],
    ...over,
  };
}

describe('strategies', () => {
  it('are distinct and documented', () => {
    const all = [...RESCUER_STRATEGIES, ...LIQUIDATOR_STRATEGIES];
    expect(new Set(all.map((s) => s.id)).size).toBe(5);
    for (const s of all) expect(s.description.length).toBeGreaterThan(20);
  });
  it('never exceed the cap', async () => {
    for (const maxBps of [0, 10, 25, 80, 500, 1000]) {
      for (const s of [...RESCUER_STRATEGIES, ...LIQUIDATOR_STRATEGIES]) {
        const d = await s.decide(ctx({ maxBps, hf: (95n * WAD) / 100n, priceHistory: [100n, 150n, 60n] }));
        if (d.bid) expect(d.bps).toBeLessThanOrEqual(maxBps);
      }
    }
  });
  it('rescuers use the LLM through the Fee_Bounds guardrail; liquidators never do', async () => {
    const llm = async () => ({ text: '{"action":"bid","fee_bps":9999,"rationale":"greedy"}', model: 'm', tokenCost: { inputTokens: 1, outputTokens: 1, costUsdMicros: 1 } });
    const r = await paramsStrategy(RESCUER_STRATEGY_PARAMS[0]!, llm).decide(ctx({ maxBps: 500 }));
    expect(r).toMatchObject({ bid: true, bps: RESCUER_STRATEGY_PARAMS[0]!.bounds.maxBps, source: 'llm_clamped' });
    let called = false;
    const spy = async () => {
      called = true;
      return llm();
    };
    await paramsStrategy(LIQUIDATOR_STRATEGY_PARAMS[0]!, spy).decide(ctx({ role: 'liquidator', maxBps: 1000, hf: (95n * WAD) / 100n }));
    expect(called).toBe(false);
  });
  it('economyStrategy runs the full rescuer round and maps its choice to the bid', async () => {
    const profile = { name: 'undercutter', role: 'rescuer' as const, accountId: '0.0.5001', ensName: 'undercutter.rescuers.softlanding.eth', strategy: RESCUER_STRATEGY_PARAMS[0]!, endpoint: '' };
    const posted: unknown[] = [];
    const s = economyStrategy(profile, {
      transfer: async () => 'tx',
      inferenceDesk: '0.0.7002',
      hbarUsdMicros: 50_000n,
      postLedger: async () => {},
      postDecision: async (m) => {
        posted.push(m);
        return { hashscanUrl: 'h', consensusTimestamp: '1.0', sequenceNumber: 1 };
      },
      nowSec: () => 1,
      drandClient: fixtureChainClient(),
    });
    const d = await s.decide(ctx({ round: { drandRound: 1_000_000, endTime: 100 } as never, loan: { debt: 1_000n * WAD } as never }));
    expect(d.bid).toBe(true);
    // The sealed record is posted in parallel with the bid.
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect((posted[0] as { type: string }).type).toBe('sealed_decision');
  });});

describe('Agent Kit tools', () => {
  it('expose kit metadata and register as a plugin', () => {
    const pool = new FakePool();
    const plugin = softLandingPlugin({ pool: pool as never, bidder: keys[0]!, bus: new MemoryBus() });
    const tools = plugin.tools({});
    expect(tools.map((t) => t.method)).toEqual(['soft_landing_approve_repay', 'soft_landing_seal_and_post_bid', 'soft_landing_commit_bid']);
    for (const t of tools) expect(t.parameters).toBeDefined();
  });
  it('return raw.status ERROR through the kit pipeline on bad params or a revert', async () => {
    const pool = new FakePool();
    const t = createTools({ pool: pool as never, bidder: keys[0]!, bus: new MemoryBus() });
    const bad = await t.commit.execute({} as never, {}, { roundId: '-1', commitment: '0x' });
    expect(bad.raw.status).toBe('ERROR');
    await expect(runTool(t.commit, {} as never, {}, { roundId: '9', commitment: `0x${'00'.repeat(32)}` })).rejects.toThrow();
  });
  it('seal-and-post produces a ciphertext that opens to the agent\u2019s payload', async () => {
    const bus = new MemoryBus();
    const t = createTools({ pool: new FakePool() as never, bidder: keys[0]!, bus, drand: fixtureChainClient() });
    const raw = await runTool<{ salt: string }>(t.seal, {} as never, {}, { kind: 'rescue', roundId: '7', bps: 42, drandRound: 1_000_000 });
    const msg = bus.messages[0]!.message as SealedBidMessage;
    const d = decodeBid(await openBid(msg.ct, fixtureChainClient()));
    expect(d.ok && d.bid).toMatchObject({ roundId: 7n, bps: 42, bidder: keys[0], salt: raw.salt });
  });
});

describe('end to end with a fake pool: liquidation with two liquidators', () => {
  it('both liquidators bid on a liquidation Mayday and the settler settles the lowest discount', async () => {
    const pool = new FakePool(undefined, END - 30);
    const bus = new MemoryBus({ now: () => pool.now });
    const drand = fixtureChainClient();
    pool.addLoan(10n ** 18n, 50_000n * WAD); // HF 0.96
    const events: BidderEvent[] = [];
    const pending: Promise<void>[] = [];
    LIQUIDATOR_STRATEGIES.forEach((strategy, i) => {
      const a = new BidderAgent({ name: strategy.id, role: 'liquidator', accountId: `0.0.${3001 + i}`, bidder: keys[i]!, strategy, pool: pool.as(keys[i]!) as never, bus, toolDeps: { drand }, now: () => pool.now, onEvent: (e) => events.push(e) });
      bus.subscribe((m) => void pending.push(a.onMessage(m)));
    });
    const settlerEvents: SettlerEvent[] = [];
    const settler = new Settler({ chainMarginSec: 0, pool: pool as never, bus, drand, now: () => pool.now, backstop: true, onEvent: (e) => settlerEvents.push(e) });
    bus.subscribe((m) => settler.onMessage(m));
    await new Watcher({ pool: pool as never, bus }).tick();
    await Promise.all(pending);
    expect(events.filter((e) => e.kind === 'bid_posted')).toHaveLength(2);
    // Liquidators approve the whole debt.
    expect([...pool.approvals.values()]).toEqual([50_000n * WAD, 50_000n * WAD]);
    for (const t of [END + 1, END + 60]) {
      pool.now = t;
      await settler.tick();
    }
    expect(settlerEvents.find((e) => e.kind === 'settled')).toMatchObject({ how: 'settleLiquidation' });
    const r = pool.rounds.get(1n)!;
    expect(r.bids[r.winner]!.feeBps).toBe(Math.min(...r.bids.map((b) => b.feeBps)));
  });
});

describe('end to end with a fake pool: watcher, three rescuers, settler', () => {
  it('opens, bids sealed, reveals at zero, picks the lowest fee', async () => {
    const pool = new FakePool(undefined, END - 30);
    const bus = new MemoryBus({ now: () => pool.now });
    const drand = fixtureChainClient();
    pool.addLoan(10n ** 18n, 46_000n * WAD, { maxRescueFeeBps: 500 });

    const events: BidderEvent[] = [];
    const agents = RESCUER_STRATEGIES.map(
      (strategy, i) =>
        new BidderAgent({
          name: strategy.id,
          role: 'rescuer',
          accountId: `0.0.${1001 + i}`,
          bidder: keys[i]!,
          strategy,
          pool: pool.as(keys[i]!) as never,
          bus,
          toolDeps: { drand },
          now: () => pool.now,
          onEvent: (e) => events.push(e),
        }),
    );
    // A liquidator must ignore a rescue Mayday.
    const liq = new BidderAgent({ name: 'liq', role: 'liquidator', accountId: '0.0.2001', bidder: keys[3]!, strategy: LIQUIDATOR_STRATEGIES[0]!, pool: pool.as(keys[3]!) as never, bus, now: () => pool.now, onEvent: (e) => events.push(e) });
    const settlerEvents: SettlerEvent[] = [];
    const settler = new Settler({ chainMarginSec: 0, pool: pool as never, bus, drand, now: () => pool.now, onEvent: (e) => settlerEvents.push(e) });
    bus.subscribe((m) => settler.onMessage(m));

    const pending: Promise<void>[] = [];
    for (const a of [...agents, liq]) bus.subscribe((m) => void pending.push(a.onMessage(m)));
    await new Watcher({ pool: pool as never, bus }).tick();
    await Promise.all(pending);

    const posted = events.filter((e) => e.kind === 'bid_posted');
    expect(posted, JSON.stringify(events.filter((e) => e.kind !== 'decided'), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toHaveLength(3);
    expect(events.some((e) => e.agent === 'liq')).toBe(false);
    expect(pool.rounds.get(1n)!.bids).toHaveLength(3);
    expect(pool.approvals.size).toBe(3);
    // Ciphertext only, nothing readable on the topic before the end.
    const sealed = bus.messages.filter((m) => m.message.type === 'bid');
    for (const m of sealed) expect(JSON.stringify(m.message)).not.toMatch(/"bps"/);

    // Reveal at the first tick after the beacon; all three revealed closes the Reveal_Window early,
    // so the next tick (2 s later) finalizes and consent is open: "land it" within seconds of zero.
    pool.now = END + 1;
    await settler.tick();
    pool.now = END + 3;
    await settler.tick();
    expect(settlerEvents.some((e) => e.kind === 'finalized')).toBe(true);
    expect(await pool.roundPhase(1n)).toBe('Consent');
    expect(settlerEvents.filter((e) => e.kind === 'revealed')).toHaveLength(3);
    const r = pool.rounds.get(1n)!;
    const fees = r.bids.map((b) => b.feeBps);
    expect(r.bids[r.winner]!.feeBps).toBe(Math.min(...fees));
    // The winner is whoever bid lowest; with no volatility the deterministic fees follow each strategy's base.
    const lowest = RESCUER_STRATEGY_PARAMS.reduce((m, p, i) => (p.baseBps < RESCUER_STRATEGY_PARAMS[m]!.baseBps ? i : m), 0);
    expect(r.bids[r.winner]!.bidder).toBe(keys[lowest]);
  });
});

describe('economyStrategy deadline (second live run)', () => {
  it('drops a slow x402 purchase so the decision is made with time left to bid', async () => {
    const profile = { name: 'undercutter', role: 'rescuer' as const, accountId: '0.0.5001', ensName: 'undercutter.rescuers.softlanding.eth', strategy: RESCUER_STRATEGY_PARAMS[0]!, endpoint: '' };
    const errors: unknown[] = [];
    const s = economyStrategy(
      profile,
      {
        buyVolatility: () => new Promise(() => {}), // never settles
        transfer: async () => 'tx',
        inferenceDesk: '0.0.7002',
        hbarUsdMicros: 50_000n,
        postLedger: async () => {},
        postDecision: async () => ({ hashscanUrl: 'h', consensusTimestamp: '1.0', sequenceNumber: 1 }),
        nowSec: () => 1,
        drandClient: fixtureChainClient(),
      },
      (event, data) => event === 'agent.economy_errors' && errors.push(data),
    );
    const t0 = Date.now();
    const d = await s.decide(ctx({ secondsLeft: 15, round: { drandRound: 1_000_000, endTime: 100 } as never, loan: { debt: 1_000n * WAD } as never }));
    expect(Date.now() - t0).toBeLessThan(3000); // 15 s left - 14 s reserve = 1 s budget
    expect(d.bid).toBe(true);
    await vi.waitFor(() => expect(JSON.stringify(errors)).toMatch(/still settling after the 1 s budget/));
  });
});

describe('PaidDataCache (paid data never costs a bid, every payment is logged once)', () => {
  it('reuses a fresh quote, logs a late purchase when it settles, and buys again after it ages', async () => {
    const { PaidDataCache, DATA_MAX_AGE_MS } = await import('../src/agents/roundStrategy.js');
    const posted: unknown[] = [];
    let buys = 0;
    let release!: () => void;
    const quote = { data: { pair: 'BTC-USD' as const, annualisedVolatility: 0.5, hours: 24, source: 's', asOf: 'now' }, transaction: 't', amountTinybars: 1_000_000n, ledger: { agent: '0.0.1', action: 'data_purchase' as const, costs: 494n, txRef: 't' } };
    let now = 0;
    const cache = new PaidDataCache(
      { buyVolatility: () => { buys++; return new Promise((r) => (release = () => r(quote))); }, postLedger: async (e) => void posted.push(e) },
      undefined,
      'a',
      () => now,
    );
    await expect(cache.get(10)).rejects.toThrow(/still settling/); // slow facilitator: decide without it
    release();
    await vi.waitFor(() => expect(posted).toHaveLength(1)); // late purchase still logged as a cost
    expect((await cache.get(10)).reused).toBe(true);
    expect(buys).toBe(1);
    now += DATA_MAX_AGE_MS + 1;
    const again = cache.get(1000);
    release();
    await again;
    expect(buys).toBe(2);
    expect(posted).toHaveLength(2);
  });
});
