import { healthFactor, WAD } from '@soft-landing/core';
import { describe, expect, it } from 'vitest';
import { parseDeployment } from '../deployment';
import { phaseFromNumber, readLoanView, toLoanSnapshot, wadToNumber, type ReadClient } from './poolReader';

const POOL = '0x00000000000000000000000000000000000000p1'.replace('p', '0') as `0x${string}`;
const FEED = '0x00000000000000000000000000000000000000f1' as `0x${string}`;
const BORROWER = '0x00000000000000000000000000000000000000b0' as `0x${string}`;
const DELEGATE = '0x00000000000000000000000000000000000000d1' as `0x${string}`;
const BIDDER = '0x00000000000000000000000000000000000000a1' as `0x${string}`;
const ZERO = '0x0000000000000000000000000000000000000000' as `0x${string}`;

const price = 61_100n * WAD;
const collateral = WAD;
const debt = 47_000n * WAD;
const LT = 8n * 10n ** 17n;

function fake(opts: { openRoundId?: bigint; phase?: number; winner?: boolean; exists?: boolean; crash?: boolean } = {}): ReadClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async readContract({ functionName }) {
      calls.push(functionName);
      switch (functionName) {
        case 'getLoan':
          return {
            borrower: opts.exists === false ? ZERO : BORROWER,
            collateral,
            debt,
            mandate: { maxRescueFeeBps: 500, targetHF: 125n * 10n ** 16n, autoAccept: false, autoAcceptHF: 0n, delegate: DELEGATE, perCommandTopUp: WAD / 2n },
            reserve: WAD,
            openRoundId: opts.openRoundId ?? 0n,
          };
        case 'healthFactor':
          return healthFactor(collateral, price, debt, LT);
        case 'latestPrice':
          return price;
        case 'isSimulated':
          return true;
        case 'crashActive':
          return opts.crash ?? false;
        case 'getRound':
          return { loanId: 3n, kind: 0, state: 1, finalized: false, bidCount: 2, winner: 255, maxFeeBps: 500, openedAt: 1n, endTime: 1_800_000_030n, revealEnd: 1_800_000_090n, consentEnd: 1_800_000_120n, drandRound: 99n, targetHF: 125n * 10n ** 16n };
        case 'roundPhase':
          return opts.phase ?? 1;
        case 'getBids':
          return [{ bidder: BIDDER, committedAt: 1n, feeBps: 0, status: 0, commitment: `0x${'ab'.repeat(32)}` }];
        case 'winningBid':
          return opts.winner ? [true, 0, BIDDER, 45] : [false, 255, ZERO, 0];
        default:
          throw new Error(`unexpected ${functionName}`);
      }
    },
  };
}

describe('readLoanView', () => {
  it('reads the loan and price without a round', async () => {
    const c = fake();
    const v = await readLoanView(c, { pool: POOL, feed: FEED }, '3', () => 5);
    expect(v).toMatchObject({ loanId: '3', borrower: BORROWER, collateral, debt, reserve: WAD, price, priceSimulated: true, crashActive: false, round: null, readAtMs: 5 });
    expect(wadToNumber(v.hf)).toBeGreaterThan(1.02);
    expect(c.calls).not.toContain('getRound');
  });

  it('reads the open round, commitments and winner', async () => {
    const v = await readLoanView(fake({ openRoundId: 12n, phase: 3, winner: true }), { pool: POOL, feed: FEED }, '3');
    expect(v.round).toMatchObject({ id: '12', phase: 'consent', endTime: 1_800_000_030, drandRound: 99, bidCount: 2, winner: { bidder: BIDDER, feeBps: 45 } });
    expect(v.round?.commitments[BIDDER.toLowerCase()]).toBe(`0x${'ab'.repeat(32)}`);
  });

  it('throws for a loan that does not exist', async () => {
    await expect(readLoanView(fake({ exists: false }), { pool: POOL, feed: FEED }, '99')).rejects.toThrow(/does not exist/);
  });

  it('carries the crash simulation flag', async () => {
    const v = await readLoanView(fake({ crash: true }), { pool: POOL, feed: FEED }, '3');
    expect(toLoanSnapshot(v)).toMatchObject({ crashSimulation: true, priceSimulated: true });
  });
});

describe('toLoanSnapshot', () => {
  it('adds the winner with an estimate only once there is one to announce', async () => {
    const bidding = toLoanSnapshot(await readLoanView(fake({ openRoundId: 12n, phase: 1 }), { pool: POOL, feed: FEED }, '3'));
    expect(bidding.round?.phase).toBe('bidding');
    expect(bidding.winner).toBeUndefined();
    const consent = toLoanSnapshot(await readLoanView(fake({ openRoundId: 12n, phase: 3, winner: true }), { pool: POOL, feed: FEED }, '3'), {
      agentName: () => 'Undercutter',
    });
    expect(consent.winner?.agentName).toBe('Undercutter');
    expect(consent.winner?.feeBps).toBe(45);
    expect(consent.winner?.savingsEstimate).toBeGreaterThan(0n);
    expect(consent.mandate).toEqual({ perCommandTopUp: WAD / 2n, reserveRemaining: WAD, delegate: DELEGATE });
  });

  it('maps pool phase numbers like the contract enum', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(phaseFromNumber)).toEqual(['none', 'bidding', 'revealing', 'consent', 'closed', 'closed', 'none']);
  });
});

describe('parseDeployment', () => {
  const ok = { pool: POOL, feed: FEED, bidTopicId: '0.0.5005' };
  it('accepts a complete deployment and defaults the endpoints', () => {
    const r = parseDeployment({ ...ok, defaultLoanId: '4' });
    expect(r.ok && r.deployment).toMatchObject({ bidTopicId: '0.0.5005', defaultLoanId: '4', rpcUrl: 'https://testnet.hashio.io/api' });
  });
  it('names every missing value', () => {
    expect(parseDeployment({ pool: 'nope' })).toEqual({
      ok: false,
      missing: ['NEXT_PUBLIC_POOL_ADDRESS', 'NEXT_PUBLIC_FEED_ADDRESS', 'NEXT_PUBLIC_BID_TOPIC_ID'],
    });
  });
  it('drops a malformed default loan id', () => {
    const r = parseDeployment({ ...ok, defaultLoanId: 'x1' });
    expect(r.ok && r.deployment.defaultLoanId).toBeNull();
  });
});
