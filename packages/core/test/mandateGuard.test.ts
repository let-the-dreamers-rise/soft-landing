/**
 * Tests for the Mandate_Guard (tasks 6.9 and 6.10).
 *
 * Requirements 11.7 and 11.8.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Intent } from '../src/intent.js';
import { amountToWei, checkIntent, type MandateState, type RoundPhase } from '../src/mandateGuard.js';

const DELEGATE = '0x1111111111111111111111111111111111111111';
const BORROWER = '0x2222222222222222222222222222222222222222';
const STRANGER = '0x3333333333333333333333333333333333333333';
const ZERO = '0x0000000000000000000000000000000000000000';
const WAD = 10n ** 18n;
const PHASES: readonly RoundPhase[] = ['none', 'bidding', 'revealing', 'consent', 'closed'];

const add = (amount: number): Intent => ({ type: 'add_collateral', amount, asset: 'tBTC' });
const LAND: Intent = { type: 'land_it' };
const NON_FUND_MOVING: Intent[] = [
  { type: 'ask_risk' },
  { type: 'ask_do_nothing' },
  { type: 'ask_bids' },
  { type: 'confirm' },
  { type: 'cancel' },
  { type: 'unknown', reason: 'no_match' },
];

const baseState: MandateState = {
  sender: DELEGATE,
  delegate: DELEGATE,
  borrower: BORROWER,
  perCommandTopUp: 1n * WAD,
  reserveRemaining: 2n * WAD,
  roundPhase: 'consent',
  hasWinner: true,
};

const addressArb = fc
  .uint8Array({ minLength: 20, maxLength: 20 })
  .map((bytes) => `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`)
  .filter((a) => a !== ZERO);

/**
 * A positive amount with up to 6 decimal places, plus its exact wei value
 * computed with integer maths only (independent of the code under test).
 */
const amountWithWeiArb = fc
  .tuple(fc.integer({ min: 0, max: 100_000_000 }), fc.integer({ min: 0, max: 999_999 }))
  .filter(([whole, micro]) => whole > 0 || micro > 0)
  .map(([whole, micro]) => ({
    amount: Number(`${whole}.${String(micro).padStart(6, '0')}`),
    wei: BigInt(whole) * WAD + BigInt(micro) * 10n ** 12n,
  }));

/** A limit next to `wei` (so both sides of the boundary are hit often) or anywhere in range. */
const limitNear = (wei: bigint) =>
  fc.oneof(
    fc.bigInt({ min: -3n, max: 3n }).map((d) => (wei + d < 0n ? 0n : wei + d)),
    fc.bigInt({ min: 0n, max: 200_000_000n * WAD }),
  );

describe('amountToWei', () => {
  it('converts with exact decimal arithmetic', () => {
    expect(amountToWei(0.5)).toBe(500_000_000_000_000_000n);
    expect(amountToWei(0.1)).toBe(100_000_000_000_000_000n);
    expect(amountToWei(0.3)).toBe(300_000_000_000_000_000n);
    expect(amountToWei(1.1)).toBe(1_100_000_000_000_000_000n);
    expect(amountToWei(1e-18)).toBe(1n);
    expect(amountToWei(123456.789012)).toBe(123_456_789_012_000_000_000_000n);
    expect(amountToWei(0.1 + 0.2)).toBe(300_000_000_000_000_040n);
    expect(amountToWei(1.25, 2)).toBe(125n);
    expect(amountToWei(7, 0)).toBe(7n);
    expect(amountToWei(0.00000001, 8)).toBe(1n);
  });

  it('refuses amounts that would need rounding, and bad inputs', () => {
    expect(amountToWei(1e-19)).toBeNull();
    expect(amountToWei(0.001, 2)).toBeNull();
    expect(amountToWei(0.5, 0)).toBeNull();
    for (const bad of [0, -0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(amountToWei(bad)).toBeNull();
    }
    expect(amountToWei(1, -1)).toBeNull();
    expect(amountToWei(1, 1.5)).toBeNull();
    expect(amountToWei(1, 256)).toBeNull();
  });
});

describe('checkIntent examples', () => {
  it('blocks every Intent that does not move funds', () => {
    for (const intent of NON_FUND_MOVING) {
      expect(checkIntent(intent, baseState)).toEqual({
        allowed: false,
        reason: 'not_fund_moving',
        needsWalletSignature: false,
      });
    }
  });

  it('allows a top-up within both limits and returns the exact wei amount', () => {
    expect(checkIntent(add(0.5), baseState)).toEqual({ allowed: true, amountWei: WAD / 2n });
    expect(checkIntent(add(1), baseState)).toEqual({ allowed: true, amountWei: WAD });
  });

  it('asks for a wallet signature when a top-up is over a limit', () => {
    expect(checkIntent(add(1.000001), baseState)).toEqual({
      allowed: false,
      reason: 'over_per_command',
      needsWalletSignature: true,
    });
    expect(checkIntent(add(0.5), { ...baseState, reserveRemaining: WAD / 4n })).toEqual({
      allowed: false,
      reason: 'over_reserve',
      needsWalletSignature: true,
    });
  });

  it('blocks top-ups it cannot convert exactly', () => {
    for (const amount of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1e-19]) {
      expect(checkIntent(add(amount), baseState)).toMatchObject({ allowed: false, reason: 'invalid_amount' });
    }
    expect(checkIntent(add(0.001), baseState, 2)).toMatchObject({ allowed: false, reason: 'invalid_amount' });
    const wrongAsset = { type: 'add_collateral', amount: 0.1, asset: 'HBAR' } as unknown as Intent;
    expect(checkIntent(wrongAsset, baseState)).toMatchObject({ allowed: false, reason: 'invalid_amount' });
  });

  it('respects the token decimals', () => {
    const state = { ...baseState, perCommandTopUp: 100_000_000n, reserveRemaining: 100_000_000n };
    expect(checkIntent(add(0.5), state, 8)).toEqual({ allowed: true, amountWei: 50_000_000n });
    expect(checkIntent(add(1.5), state, 8)).toMatchObject({ reason: 'over_per_command' });
  });

  it('allows land_it only in the consent phase with a winner', () => {
    for (const roundPhase of PHASES) {
      for (const hasWinner of [true, false]) {
        const result = checkIntent(LAND, { ...baseState, roundPhase, hasWinner });
        if (roundPhase !== 'consent') {
          expect(result).toEqual({ allowed: false, reason: 'wrong_phase', needsWalletSignature: false });
        } else if (!hasWinner) {
          expect(result).toEqual({ allowed: false, reason: 'no_winner', needsWalletSignature: false });
        } else {
          expect(result).toEqual({ allowed: true });
        }
      }
    }
  });

  it('matches addresses case-insensitively and blocks anyone but the delegate', () => {
    const checksummed = { ...baseState, delegate: '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01' };
    expect(checkIntent(LAND, { ...checksummed, sender: '0xabcdef0123456789abcdef0123456789abcdef01' }).allowed).toBe(
      true,
    );
    const blocked = { allowed: false, reason: 'not_authorised', needsWalletSignature: false };
    expect(checkIntent(LAND, { ...baseState, sender: STRANGER })).toEqual(blocked);
    expect(checkIntent(LAND, { ...baseState, sender: BORROWER })).toEqual(blocked);
    expect(checkIntent(LAND, { ...baseState, sender: ZERO, delegate: ZERO })).toEqual(blocked);
    expect(checkIntent(LAND, { ...baseState, sender: '', delegate: '' })).toEqual(blocked);
    expect(checkIntent(LAND, { ...baseState, sender: '0.0.1234', delegate: '0.0.1234' })).toEqual(blocked);
    expect(checkIntent(LAND, { ...baseState, borrower: 'nope' })).toEqual(blocked);
    expect(checkIntent(LAND, undefined as unknown as MandateState)).toEqual(blocked);
  });

  it('treats negative or malformed limits as zero', () => {
    const state = { ...baseState, perCommandTopUp: -1n };
    expect(checkIntent(add(0.1), state)).toMatchObject({ reason: 'over_per_command' });
    const notBigint = { ...baseState, reserveRemaining: 5 as unknown as bigint };
    expect(checkIntent(add(0.1), notBigint)).toMatchObject({ reason: 'over_reserve' });
  });
});

describe('properties', () => {
  /**
   * Property: a top-up is allowed exactly when it is within both limits,
   * and every amount over either limit is blocked with a wallet signing request.
   * **Validates: Requirements 11.7, 11.8**
   */
  it('blocks every amount over either limit and allows every amount within both', () => {
    const caseArb = amountWithWeiArb.chain(({ amount, wei }) =>
      fc.record({
        amount: fc.constant(amount),
        wei: fc.constant(wei),
        perCommandTopUp: limitNear(wei),
        reserveRemaining: limitNear(wei),
        roundPhase: fc.constantFrom(...PHASES),
        hasWinner: fc.boolean(),
      }),
    );
    fc.assert(
      fc.property(caseArb, ({ amount, wei, perCommandTopUp, reserveRemaining, roundPhase, hasWinner }) => {
        const result = checkIntent(add(amount), {
          ...baseState,
          perCommandTopUp,
          reserveRemaining,
          roundPhase,
          hasWinner,
        });
        if (wei > perCommandTopUp) {
          expect(result).toEqual({ allowed: false, reason: 'over_per_command', needsWalletSignature: true });
        } else if (wei > reserveRemaining) {
          expect(result).toEqual({ allowed: false, reason: 'over_reserve', needsWalletSignature: true });
        } else {
          expect(result).toEqual({ allowed: true, amountWei: wei });
        }
      }),
      { numRuns: 3000 },
    );
  });

  /**
   * Property: a sender that is not the Agent_Delegate is always blocked,
   * whatever the Intent, limits or round state.
   * **Validates: Requirements 11.7**
   */
  it('always blocks a non-delegate sender', () => {
    const intentArb = fc.oneof(
      fc.constant(LAND),
      amountWithWeiArb.map(({ amount }) => add(amount)),
    );
    const stateArb = fc
      .record({
        sender: addressArb,
        delegate: addressArb,
        borrower: fc.oneof(addressArb, fc.constant(DELEGATE)),
        perCommandTopUp: fc.bigInt({ min: 0n, max: 2n ** 128n }),
        reserveRemaining: fc.bigInt({ min: 0n, max: 2n ** 128n }),
        roundPhase: fc.constantFrom(...PHASES),
        hasWinner: fc.boolean(),
        senderIsBorrower: fc.boolean(),
      })
      .map(({ senderIsBorrower, ...s }) => ({ ...s, sender: senderIsBorrower ? s.borrower : s.sender }))
      .filter((s) => s.sender.toLowerCase() !== s.delegate.toLowerCase());
    fc.assert(
      fc.property(intentArb, stateArb, (intent, state) => {
        expect(checkIntent(intent, state)).toEqual({
          allowed: false,
          reason: 'not_authorised',
          needsWalletSignature: false,
        });
      }),
      { numRuns: 3000 },
    );
  });

  /**
   * Property: land_it is allowed only in the consent phase with a winner.
   * **Validates: Requirements 11.7**
   */
  it('allows land_it exactly when the round is in consent with a winner', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PHASES), fc.boolean(), (roundPhase, hasWinner) => {
        const result = checkIntent(LAND, { ...baseState, roundPhase, hasWinner });
        expect(result.allowed).toBe(roundPhase === 'consent' && hasWinner);
      }),
    );
  });
});
