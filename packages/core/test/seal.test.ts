/**
 * Tests for seal.ts: tlock round-trip on drand quicknet, the too-early error, round math and the
 * compact ciphertext size.
 *
 * Offline: the fixture ChainClient serves a real quicknet beacon recorded from api.drand.sh
 * (round 1,000,000), and tlock-js verifies its BLS signature against the quicknet public key, so the
 * round-trip uses genuine drand data with no network. Set LIVE_DRAND=1 to also run against
 * api.drand.sh.
 *
 * Requirements 6.5, 6.6 and 6.7.
 */
import fc from 'fast-check';
import { bytesToHex, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { decodeBid, encodeBid, type Bid } from '../src/bidCodec.js';
import {
  QUICKNET,
  QUICKNET_FIXTURE_BEACON,
  SealedBidFormatError,
  TooEarlyError,
  fixtureChainClient,
  openBid,
  quicknetClient,
  roundForEndTime,
  roundTimeSec,
  sealBid,
  sealedBidLength,
  sealedRound,
  toArmored,
} from '../src/seal.js';

const PAST_ROUND = QUICKNET_FIXTURE_BEACON.round;
const fixture = fixtureChainClient();

const BID: Bid = {
  kind: 'rescue',
  roundId: 7n,
  bidder: '0x1111111111111111111111111111111111111111',
  bps: 150,
  salt: `0x${'ab'.repeat(32)}`,
};

/** A round about an hour from now: its beacon cannot exist yet. */
function futureRound(): number {
  return roundForEndTime(Math.floor(Date.now() / 1000) + 3600);
}

describe('roundForEndTime', () => {
  it('matches hand-computed quicknet rounds', () => {
    const g = QUICKNET.genesisTime;
    expect(roundForEndTime(g)).toBe(1); // ceil(0/3) + 1
    expect(roundForEndTime(g + 1)).toBe(2); // ceil(1/3) + 1
    expect(roundForEndTime(g + 3)).toBe(2); // ceil(3/3) + 1
    expect(roundForEndTime(g + 4)).toBe(3); // ceil(4/3) + 1
    // Round 1,000,000 is published at genesis + 999,999 · 3 = 1,695,803,364.
    expect(roundForEndTime(1_695_803_364)).toBe(1_000_000);
    expect(roundForEndTime(1_695_803_365)).toBe(1_000_001);
    // 2026-12-03 00:00:00 UTC = 1796256000: ceil(103452633 / 3) + 1 = 34484211 + 1.
    expect(roundForEndTime(1_796_256_000)).toBe(34_484_212);
    expect(roundForEndTime(1_796_256_000n)).toBe(34_484_212);
  });

  it('picks the first round published at or after the end time', () => {
    fc.assert(
      fc.property(fc.integer({ min: QUICKNET.genesisTime, max: 2_000_000_000 }), (end) => {
        const round = roundForEndTime(end);
        expect(roundTimeSec(round)).toBeGreaterThanOrEqual(end);
        if (round > 1) expect(roundTimeSec(round - 1)).toBeLessThan(end);
      }),
    );
  });

  it('rejects times before genesis and non-integers', () => {
    expect(() => roundForEndTime(QUICKNET.genesisTime - 1)).toThrow(RangeError);
    expect(() => roundForEndTime(1.5)).toThrow(RangeError);
  });
});

describe('sealBid and openBid (offline, recorded quicknet beacon)', () => {
  it('round-trips a Bid_Payload into 436 characters, under the 1024-byte HCS chunk', async () => {
    const payload = encodeBid(BID);
    const sealed = await sealBid(payload, PAST_ROUND, fixture);

    expect(sealed).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(sealed.length).toBe(sealedBidLength(130));
    expect(sealed.length).toBe(436);
    expect(sealed.length).toBeLessThanOrEqual(1024);
    expect(sealed).not.toContain(payload.slice(2)); // the plaintext is not visible
    expect(sealedRound(sealed)).toBe(PAST_ROUND);

    const opened = await openBid(sealed, fixture);
    expect(bytesToHex(opened)).toBe(payload);
    expect(decodeBid(opened)).toEqual({ ok: true, bid: BID });
  });

  it('round-trips arbitrary payloads (property, Requirement 6.6)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ minLength: 1, maxLength: 300 }), async (payload) => {
        const sealed = await sealBid(payload, PAST_ROUND, fixture);
        expect(sealed.length).toBe(sealedBidLength(payload.length));
        expect(await openBid(sealed, fixture)).toEqual(payload);
      }),
      { numRuns: 12 },
    );
  }, 60_000);

  it('accepts hex payloads and standard armored ciphertext', async () => {
    const payload: Hex = '0xdeadbeef';
    const sealed = await sealBid(payload, PAST_ROUND, fixture);
    const armored = toArmored(sealed);
    expect(armored.startsWith('-----BEGIN AGE ENCRYPTED FILE-----\n')).toBe(true);
    expect(sealedRound(armored)).toBe(PAST_ROUND);
    expect(bytesToHex(await openBid(armored, fixture))).toBe(payload);
  });
});

describe('too early (Requirement 6.7)', () => {
  it('throws TooEarlyError before the round time (Peek fails)', async () => {
    const round = futureRound();
    const sealed = await sealBid(encodeBid(BID), round, fixture);
    const err = await openBid(sealed, fixture).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TooEarlyError);
    expect((err as TooEarlyError).message).toBe('drand round not yet published');
    expect((err as TooEarlyError).round).toBe(round);
  });

  it('throws TooEarlyError when the round time has passed but the beacon is not published (HTTP 425)', async () => {
    const round = PAST_ROUND + 1; // no recorded beacon in the fixture
    const sealed = await sealBid(encodeBid(BID), round, fixture);
    const err = await openBid(sealed, fixture).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TooEarlyError);
    expect((err as TooEarlyError).round).toBe(round);
  });

  it('passes other errors through', async () => {
    const sealed = await sealBid(encodeBid(BID), PAST_ROUND, fixture);
    const bytes = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
    bytes[bytes.length - 1]! ^= 0x01; // corrupt the AEAD tag
    const tampered = btoa(String.fromCharCode(...bytes));
    const err = await openBid(tampered, fixture).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(TooEarlyError);

    await expect(openBid('not base64!', fixture)).rejects.toBeInstanceOf(SealedBidFormatError);
  });
});

describe('input validation', () => {
  it('rejects bad rounds and payloads', async () => {
    await expect(sealBid(new Uint8Array(0), PAST_ROUND, fixture)).rejects.toBeInstanceOf(RangeError);
    await expect(sealBid(new Uint8Array(1), 0, fixture)).rejects.toBeInstanceOf(RangeError);
    await expect(sealBid(new Uint8Array(1), 2 ** 32, fixture)).rejects.toBeInstanceOf(RangeError);
    await expect(sealBid('0xabc' as Hex, PAST_ROUND, fixture)).rejects.toBeInstanceOf(TypeError);
  });
});

describe.skipIf(process.env.LIVE_DRAND !== '1')('live drand quicknet (LIVE_DRAND=1)', () => {
  it('cannot open before the round, opens after it', async () => {
    const client = quicknetClient();
    const round = roundForEndTime(Math.floor(Date.now() / 1000) + 4);
    const payload = encodeBid(BID);
    const sealed = await sealBid(payload, round, client);
    await expect(openBid(sealed, client)).rejects.toBeInstanceOf(TooEarlyError);

    const waitMs = roundTimeSec(round) * 1000 - Date.now() + 2000;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, waitMs)));
    expect(bytesToHex(await openBid(sealed, client))).toBe(payload);
  }, 30_000);
});
