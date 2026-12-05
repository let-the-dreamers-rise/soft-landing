/**
 * Parity tests for hfMath.ts against contracts/src/lib/HFMath.sol: the shared vectors at the top of
 * contracts/test/HFMath.t.sol (bit for bit), the Solidity edge-case and revert tests, and fast-check
 * versions of the Solidity fuzz properties.
 *
 * Requirements 8.5, 10.2 and 10.3.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BPS,
  DiscountAboveMaxBonusError,
  DivisionByZeroError,
  InfeasibleTargetError,
  MAX_UINT256,
  MulDivOverflowError,
  WAD,
  ZeroPriceError,
  collateralOut,
  collateralValue,
  healthFactor,
  liquidationSplit,
  mulDiv,
  mulDivUp,
  priceDropToHF1,
  rescueRepay,
  savingsEstimate,
} from '../src/hfMath.js';

const LT = 8n * 10n ** 17n; // 0.8e18
const MAX_BONUS = 1000n;
const e18 = (n: bigint) => n * WAD;

// Fuzz domain from HFMath.t.sol: price 1e15..1e24, amounts up to 1e30, T in (1.05, 2], fee 0..999 bps.
const P_MIN = 10n ** 15n;
const P_MAX = 10n ** 24n;
const AMT_MAX = 10n ** 30n;
const T_MIN = 105n * 10n ** 16n + 1n;
const T_MAX = 2n * WAD;
const FEE_MAX = 999n;

describe('shared vectors (contracts/test/HFMath.t.sol)', () => {
  it('V1 healthFactor', () => {
    expect(healthFactor(WAD, e18(60_000n), e18(40_000n), LT)).toBe(1_200_000_000_000_000_000n);
    expect(rescueRepay(WAD, e18(60_000n), e18(40_000n), LT, 12n * 10n ** 17n, 200n)).toBe(0n);
  });

  it('V2 rescueRepay and collateralOut', () => {
    const c = WAD;
    const p = e18(52_000n);
    const d = e18(40_000n);
    expect(healthFactor(c, p, d, LT)).toBe(1_040_000_000_000_000_000n);

    const r = rescueRepay(c, p, d, LT, 12n * 10n ** 17n, 200n);
    expect(r).toBe(16_666_666_666_666_666_666_669n);

    const out = collateralOut(r, 200n, p);
    expect(out).toBe(326_923_076_923_076_923n);

    expect(healthFactor(c - out, p, d - r, LT)).toBe(1_200_000_000_000_000_000n);
  });

  it('V3 liquidationSplit', () => {
    const split = liquidationSplit(WAD, e18(48_000n), e18(20_000n), MAX_BONUS, 300n);
    expect(split).toEqual({
      seized: 458_333_333_333_333_333n,
      toLiquidator: 429_166_666_666_666_666n,
      refund: 29_166_666_666_666_667n,
    });
  });
});

describe('edge cases and errors (mirrors HFMath.t.sol)', () => {
  it('healthFactor: no debt is max, no collateral is zero', () => {
    expect(healthFactor(WAD, e18(60_000n), 0n, LT)).toBe(MAX_UINT256);
    expect(healthFactor(0n, e18(60_000n), 0n, LT)).toBe(MAX_UINT256);
    expect(healthFactor(0n, e18(60_000n), WAD, LT)).toBe(0n);
  });

  it('rescueRepay: zero debt, infeasible target, healthy skip, cap at debt', () => {
    expect(rescueRepay(WAD, e18(60_000n), 0n, LT, 12n * 10n ** 17n, 200n)).toBe(0n);

    const t088 = 88n * 10n ** 16n;
    expect(() => rescueRepay(WAD, e18(40_000n), e18(40_000n), LT, t088, 1000n)).toThrow(InfeasibleTargetError);
    try {
      rescueRepay(WAD, e18(20_000n), e18(40_000n), LT, 5n * 10n ** 17n, 0n);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(InfeasibleTargetError);
      const e = err as InfeasibleTargetError;
      expect([e.targetHf, e.feeBps, e.lt]).toEqual([5n * 10n ** 17n, 0n, LT]);
      expect(e.solidity).toBe('InfeasibleTarget');
    }

    expect(rescueRepay(WAD, e18(60_000n), e18(40_000n), LT, t088, 1000n)).toBe(0n);

    expect(rescueRepay(0n, e18(60_000n), e18(40_000n), LT, 12n * 10n ** 17n, 200n)).toBe(e18(40_000n));
    expect(rescueRepay(WAD, e18(4_000n), e18(40_000n), LT, 12n * 10n ** 17n, 200n)).toBe(e18(40_000n));
  });

  it('collateralOut: zero price reverts, rounds down', () => {
    expect(() => collateralOut(WAD, 200n, 0n)).toThrow(ZeroPriceError);
    expect(collateralOut(1n, 0n, 3n * WAD)).toBe(0n);
    expect(collateralOut(3n, 0n, 3n * WAD)).toBe(1n);
  });

  it('liquidationSplit: discount above max, cap at collateral, discount at max', () => {
    expect(() => liquidationSplit(WAD, e18(48_000n), e18(20_000n), MAX_BONUS, 1001n)).toThrow(
      DiscountAboveMaxBonusError,
    );
    expect(liquidationSplit(WAD, e18(40_000n), e18(40_000n), MAX_BONUS, 500n)).toEqual({
      seized: WAD,
      toLiquidator: WAD,
      refund: 0n,
    });
    const atMax = liquidationSplit(WAD, e18(48_000n), e18(20_000n), MAX_BONUS, MAX_BONUS);
    expect(atMax.seized).toBe(atMax.toLiquidator);
    expect(atMax.refund).toBe(0n);
  });

  it('mulDiv: 512-bit intermediate and reverts', () => {
    const max = MAX_UINT256;
    expect(mulDiv(max, max, max)).toBe(max);
    expect(mulDiv(max, max - 1n, max)).toBe(max - 1n);
    expect(mulDiv(1n << 255n, 4n, 8n)).toBe(1n << 254n);
    expect(mulDivUp(max, max - 1n, max)).toBe(max - 1n);
    expect(mulDivUp(7n, 3n, 2n)).toBe(11n);

    expect(() => mulDiv(1n, 1n, 0n)).toThrow(DivisionByZeroError);
    expect(() => mulDiv(max, 2n, 1n)).toThrow(MulDivOverflowError);
    expect(() => mulDivUp(max, max, max - 1n)).toThrow(MulDivOverflowError);
  });

  it('rejects values outside uint256', () => {
    expect(() => healthFactor(-1n, WAD, WAD, LT)).toThrow(RangeError);
    expect(() => mulDiv(MAX_UINT256 + 1n, 1n, 1n)).toThrow(RangeError);
  });
});

describe('estimates (Requirements 10.2, 10.3)', () => {
  it('savingsEstimate for V2: 4000 tUSD of bonus minus a 333.33 tUSD fee', () => {
    const r = 16_666_666_666_666_666_666_669n;
    // floor(40000e18 · 1000 / 10000) − floor(r · 200 / 10000)
    expect(savingsEstimate(e18(40_000n), r, 200n, MAX_BONUS)).toBe(3_666_666_666_666_666_666_667n);
    expect(savingsEstimate(e18(40_000n), 0n, 200n, MAX_BONUS)).toBe(e18(4_000n));
  });

  it('priceDropToHF1: HF 1.04 at 52,000 needs a drop to 50,000 (2000 / 52000)', () => {
    expect(priceDropToHF1(WAD, e18(52_000n), e18(40_000n), LT)).toBeCloseTo(2000 / 52000, 15);
    expect(priceDropToHF1(WAD, e18(60_000n), e18(40_000n), LT)).toBeCloseTo(1 / 6, 15); // HF 1.2
    expect(priceDropToHF1(WAD, e18(48_000n), e18(40_000n), LT)).toBe(0); // HF 0.96: already below 1
    expect(priceDropToHF1(WAD, e18(50_000n), e18(40_000n), LT)).toBe(0); // HF exactly 1
    expect(priceDropToHF1(0n, e18(50_000n), e18(40_000n), LT)).toBe(0);
    expect(priceDropToHF1(WAD, e18(50_000n), 0n, LT)).toBe(1);
  });

  it('priceDropToHF1: the dropped price has HF at or below 1', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 10n ** 12n, max: AMT_MAX }),
        fc.bigInt({ min: P_MIN, max: P_MAX }),
        fc.bigInt({ min: 1n, max: AMT_MAX }),
        (c, p, d) => {
          const drop = priceDropToHF1(c, p, d, LT);
          expect(drop).toBeGreaterThanOrEqual(0);
          expect(drop).toBeLessThanOrEqual(1); // a drop within 1e-16 of 100 % rounds to 1 as a float
          if (healthFactor(c, p, d, LT) <= WAD) expect(drop).toBe(0);
        },
      ),
    );
  });
});

describe('fast-check properties (mirror the Solidity fuzz tests)', () => {
  const loan = {
    c: fc.bigInt({ min: 0n, max: AMT_MAX }),
    p: fc.bigInt({ min: P_MIN, max: P_MAX }),
    d: fc.bigInt({ min: 1n, max: AMT_MAX }),
    t: fc.bigInt({ min: T_MIN, max: T_MAX }),
    f: fc.bigInt({ min: 0n, max: FEE_MAX }),
  };

  it('HF after a partial rescue is at or above T (Requirement 8.5)', () => {
    fc.assert(
      fc.property(loan.c, loan.p, loan.d, loan.t, loan.f, (c, p, d, t, f) => {
        const hfBefore = healthFactor(c, p, d, LT);
        const r = rescueRepay(c, p, d, LT, t, f);
        expect(r <= d).toBe(true);
        if (hfBefore >= t) {
          expect(r).toBe(0n);
          return;
        }
        expect(r > 0n).toBe(true);
        if (r < d) {
          const out = collateralOut(r, f, p);
          expect(out <= c).toBe(true);
          expect(healthFactor(c - out, p, d - r, LT) >= t).toBe(true);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('a rescue-zone loan (1 ≤ HF < 1.05) is always partial and lands at or above T', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 10n ** 12n, max: AMT_MAX }),
        loan.p,
        fc.bigInt({ min: WAD, max: 105n * 10n ** 16n - 1n }),
        loan.t,
        loan.f,
        (c, p, hf, t, f) => {
          const d = mulDiv(collateralValue(c, p), LT, hf);
          const hfBefore = healthFactor(c, p, d, LT);
          fc.pre(d > 0n && hfBefore < 105n * 10n ** 16n);
          const r = rescueRepay(c, p, d, LT, t, f);
          expect(r > 0n && r < d).toBe(true);
          const out = collateralOut(r, f, p);
          expect(out <= c).toBe(true);
          expect(healthFactor(c - out, p, d - r, LT) >= t).toBe(true);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it('liquidationSplit conserves collateral: seized == toLiquidator + refund, refund ≥ 0', () => {
    fc.assert(
      fc.property(
        loan.c,
        loan.p,
        fc.bigInt({ min: 0n, max: AMT_MAX }),
        fc.bigInt({ min: 0n, max: 5000n }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (c, p, repaid, maxBonus, u) => {
          const disc = BigInt(Math.floor(Number(maxBonus) * u));
          const { seized, toLiquidator, refund } = liquidationSplit(c, p, repaid, maxBonus, disc);
          expect(refund >= 0n).toBe(true);
          expect(seized).toBe(toLiquidator + refund);
          expect(seized <= c).toBe(true);
          expect(toLiquidator <= seized).toBe(true);

          const fullSeize = collateralOut(repaid, maxBonus, p);
          const fullPay = collateralOut(repaid, disc, p);
          if (fullSeize <= c) {
            expect(seized).toBe(fullSeize);
            expect(toLiquidator).toBe(fullPay);
          } else {
            expect(seized).toBe(c);
            expect(toLiquidator).toBe(fullPay < c ? fullPay : c);
          }
        },
      ),
      { numRuns: 2000 },
    );
  });

  it('mulDiv and mulDivUp match exact rational arithmetic when the result fits', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: MAX_UINT256 }),
        fc.bigInt({ min: 1n, max: MAX_UINT256 }),
        (x, y) => {
          expect(mulDiv(x, y, y)).toBe(x);
          expect(mulDivUp(x, y, y)).toBe(x);
          expect(mulDivUp(x, BPS, 3n * BPS)).toBe((x + 2n) / 3n);
        },
      ),
    );
  });
});
