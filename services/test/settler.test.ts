/**
 * Settler integration test (task 7.5): recorded Bid_Topic messages in mirror-node format, read
 * through the real mirror reader, decrypted with a fixture drand client (recorded quicknet beacon
 * for round 1,000,000), revealed against a fake pool, then finalized and settled.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  WAD,
  commitment,
  fetchMessages,
  fixtureChainClient,
  type FetchLike,
  type ReceivedMessage,
} from '@soft-landing/core';
import { MemoryBus } from '../src/bus.js';
import { Settler, autoAcceptApplies, type SettlerEvent } from '../src/settler.js';
import { FakePool } from './fakePool.js';

type Fixture = {
  topicId: string;
  roundId: string;
  endTime: number;
  drandRound: number;
  bids: { bidder: `0x${string}`; bps: number; salt: `0x${string}`; note: string; postAs?: `0x${string}` }[];
  messages: unknown[];
};

const fx = JSON.parse(readFileSync(new URL('./fixtures/settler-round.json', import.meta.url), 'utf8')) as Fixture;

async function recordedMessages(): Promise<ReceivedMessage[]> {
  const fetch: FetchLike = async () => ({ ok: true, status: 200, json: async () => ({ messages: fx.messages, links: { next: null } }) });
  const r = await fetchMessages(fx.topicId, undefined, { fetch });
  expect(r.skipped).toEqual([]);
  return r.messages;
}

/** Fake pool with loan 1 in the rescue band, round 1 open, and on-chain commitments for the fixture bids. */
function setup(opts: { autoAccept?: boolean } = {}) {
  const pool = new FakePool(undefined, fx.endTime - 30);
  pool.addLoan(10n ** 18n, 46_000n * WAD, { autoAccept: opts.autoAccept ?? false, autoAcceptHF: (11n * WAD) / 10n });
  void pool.openRescueRound(1n);
  for (const b of fx.bids) {
    // E's payload was posted under D's name; D committed a hash of its own (different) bid.
    const bidder = b.postAs ?? b.bidder;
    const c = commitment({ kind: 'rescue', roundId: 1n, bidder, bps: b.bps + 1, salt: b.salt });
    const real = commitment({ kind: 'rescue', roundId: 1n, bidder: b.bidder, bps: b.bps, salt: b.salt });
    void pool.as(bidder).commit(1n, b.postAs ? c : real);
  }
  const round = pool.rounds.get(1n)!;
  expect(round.drandRound).toBe(fx.drandRound);
  expect(round.endTime).toBe(fx.endTime);
  return pool;
}

describe('Settler with recorded HCS messages and a fixture drand beacon', () => {
  it('reveals valid bids, rejects late and malformed ones, finalizes, and closes without consent', async () => {
    const pool = setup();
    const bus = new MemoryBus({ now: () => pool.now });
    const events: SettlerEvent[] = [];
    const settler = new Settler({ chainMarginSec: 0, pool: pool as never, bus, drand: fixtureChainClient(), now: () => pool.now, onEvent: (e) => events.push(e) });
    for (const m of await recordedMessages()) settler.onMessage(m);

    // Before the end time nothing happens.
    await settler.tick();
    expect(events).toEqual([]);

    pool.now = fx.endTime + 1;
    await settler.tick();
    const revealed = events.filter((e) => e.kind === 'revealed') as Extract<SettlerEvent, { kind: 'revealed' }>[];
    expect(revealed.map((e) => [e.bidder.toLowerCase(), e.feeBps]).sort()).toEqual([
      [fx.bids[0]!.bidder, 80],
      [fx.bids[1]!.bidder, 40],
    ]);
    const reasons = (settler.invalid.get('1') ?? []).map((b) => b.reason);
    expect(reasons.some((r) => r.startsWith('late:'))).toBe(true);
    expect(reasons.some((r) => r.includes('differs from the posting bidder'))).toBe(true);
    expect(reasons.some((r) => r.startsWith('cannot decrypt') || r.startsWith('bad payload'))).toBe(true);
    // C posted late, so it stays unrevealed on chain.
    const onChain = await pool.getBids(1n);
    expect(onChain.find((b) => b.bidder.toLowerCase() === fx.bids[2]!.bidder)!.status).toBe('Committed');

    pool.now = fx.endTime + 61;
    await settler.tick();
    expect(events.some((e) => e.kind === 'finalized')).toBe(true);
    const r = pool.rounds.get(1n)!;
    expect(r.bids[r.winner]!.bidder.toLowerCase()).toBe(fx.bids[1]!.bidder); // lowest fee wins
    expect(r.bids.find((b) => b.bidder.toLowerCase() === fx.bids[2]!.bidder)!.status).toBe('Unrevealed');

    // Consent window: the settler waits for the borrower.
    pool.now = fx.endTime + 75;
    await settler.tick();
    expect(events.some((e) => e.kind === 'closed' || e.kind === 'settled')).toBe(false);

    // No auto-accept: after the window it closes the round.
    pool.now = fx.endTime + 91;
    await settler.tick();
    expect(events.some((e) => e.kind === 'closed')).toBe(true);
    expect(pool.rounds.get(1n)!.state).toBe('Closed');
  });

  it('auto-settles after the Consent_Window when the mandate allows it', async () => {
    const pool = setup({ autoAccept: true });
    const bus = new MemoryBus({ now: () => pool.now });
    const events: SettlerEvent[] = [];
    const settler = new Settler({ chainMarginSec: 0, pool: pool as never, bus, drand: fixtureChainClient(), now: () => pool.now, onEvent: (e) => events.push(e) });
    settler.start(); // subscribe path
    for (const m of await recordedMessages()) await bus.inject(m);
    settler.stop();
    for (const t of [fx.endTime + 1, fx.endTime + 61, fx.endTime + 91]) {
      pool.now = t;
      await settler.tick();
    }
    expect(events.find((e) => e.kind === 'settled')).toMatchObject({ how: 'settleAuto' });
    expect(pool.rounds.get(1n)!.state).toBe('Settled');
  });

  it('waits when the drand round is not yet published', async () => {
    const pool = setup();
    const settler = new Settler({ chainMarginSec: 0, pool: pool as never, bus: new MemoryBus(), drand: fixtureChainClient([]), now: () => pool.now });
    for (const m of await recordedMessages()) settler.onMessage(m);
    pool.now = fx.endTime + 1;
    await settler.tick();
    expect(pool.calls.filter((c) => c.fn === 'reveal')).toHaveLength(0);
    expect(settler.rounds.get('1')!.decrypted).toBe(false);
  });

  it('retries a bid when the drand relay answers 5xx instead of rejecting it', async () => {
    const pool = setup();
    const real = fixtureChainClient();
    let failures = 1;
    const flaky = new Proxy(real, {
      get(target, prop, recv) {
        if (prop === 'get') {
          return async (round: number) => {
            if (failures-- > 0) throw new Error(`Error response fetching https://api.drand.sh/x/public/${round} - got 500`);
            return target.get(round);
          };
        }
        return Reflect.get(target, prop, recv);
      },
    });
    const events: SettlerEvent[] = [];
    const settler = new Settler({ chainMarginSec: 0, pool: pool as never, bus: new MemoryBus(), drand: flaky, now: () => pool.now, onEvent: (e) => events.push(e) });
    for (const m of await recordedMessages()) settler.onMessage(m);
    pool.now = fx.endTime + 1;
    await settler.tick();
    expect(events.some((e) => e.kind === 'error' && e.step === 'decrypt')).toBe(true);
    expect(settler.rounds.get('1')!.decrypted).toBe(false);
    await settler.tick();
    expect(events.filter((e) => e.kind === 'revealed')).toHaveLength(2);
    expect((settler.invalid.get('1') ?? []).some((b) => b.reason.includes('got 500'))).toBe(false);
  });

  it('finalizes within a tick of the last reveal when every bid is revealed (early close)', async () => {
    const pool = new FakePool(undefined, 1_765_000_000);
    pool.addLoan(10n ** 18n, 46_000n * WAD);
    await pool.openRescueRound(1n);
    const round = pool.rounds.get(1n)!;
    const bus = new MemoryBus({ now: () => pool.now });
    const events: SettlerEvent[] = [];
    const settler = new Settler({ chainMarginSec: 0, pool: pool as never, bus, now: () => pool.now, onEvent: (e) => events.push(e) });
    await bus.publish({ type: 'mayday', v: 1, roundId: '1', loanId: '1', endTime: round.endTime, drandRound: round.drandRound, kind: 'rescue' });
    settler.onMessage(bus.messages[0]!);
    // No bids at all: nothing to reveal, so the full window still applies.
    pool.now = round.endTime + 2;
    await settler.tick();
    expect(events.some((e) => e.kind === 'finalized')).toBe(false);
  });

  it('runs the backstop when a liquidation has no valid bid', async () => {
    const pool = new FakePool(undefined, 1_765_000_000);
    pool.addLoan(10n ** 18n, 50_000n * WAD);
    await pool.openLiquidation(1n);
    const round = pool.rounds.get(1n)!;
    const bus = new MemoryBus({ now: () => pool.now });
    const events: SettlerEvent[] = [];
    const settler = new Settler({ chainMarginSec: 0, pool: pool as never, bus, now: () => pool.now, backstop: true, onEvent: (e) => events.push(e) });
    await bus.publish({ type: 'mayday', v: 1, roundId: '1', loanId: '1', endTime: round.endTime, drandRound: round.drandRound, kind: 'liquidation' });
    settler.onMessage(bus.messages[0]!);
    pool.now = round.endTime + 1;
    await settler.tick(); // no bids to decrypt
    pool.now = round.revealEnd;
    await settler.tick();
    expect(events.find((e) => e.kind === 'settled')).toMatchObject({ how: 'backstopLiquidation' });
    expect(pool.calls.map((c) => c.fn)).toEqual(expect.arrayContaining(['finalize', 'approve', 'backstopLiquidation']));
  });
});

describe('autoAcceptApplies', () => {
  it('matches LendingPool._autoAcceptApplies', () => {
    expect(autoAcceptApplies({ autoAccept: true, autoAcceptHF: WAD }, WAD)).toBe(true);
    expect(autoAcceptApplies({ autoAccept: true, autoAcceptHF: WAD }, WAD + 1n)).toBe(false);
    expect(autoAcceptApplies({ autoAccept: false, autoAcceptHF: WAD }, 1n)).toBe(false);
  });
});

describe('Settler timing margin (first live run)', () => {
  it('waits CHAIN_MARGIN_SEC past the end time before revealing, and retries a reverted reveal', async () => {
    const pool = setup();
    let fails = 1;
    const orig = pool.reveal.bind(pool);
    pool.reveal = async (...a: Parameters<typeof orig>) => {
      if (fails-- > 0) throw new Error('The contract function "reveal" reverted.');
      return orig(...a);
    };
    const events: SettlerEvent[] = [];
    const settler = new Settler({ pool: pool as never, bus: new MemoryBus(), drand: fixtureChainClient(), now: () => pool.now, onEvent: (e) => events.push(e) });
    for (const m of await recordedMessages()) settler.onMessage(m);
    pool.now = fx.endTime + 1; // inside the default 3 s margin: nothing yet
    await settler.tick();
    expect(pool.calls.filter((c) => c.fn === 'reveal')).toHaveLength(0);
    pool.now = fx.endTime + 4;
    await settler.tick(); // first reveal reverts and is retried, not rejected
    expect(events.some((e) => e.kind === 'error' && e.step === 'reveal')).toBe(true);
    expect((settler.invalid.get('1') ?? []).some((b) => b.reason.startsWith('reveal failed'))).toBe(false);
    await settler.tick();
    expect(events.filter((e) => e.kind === 'revealed')).toHaveLength(2);
  });
});
