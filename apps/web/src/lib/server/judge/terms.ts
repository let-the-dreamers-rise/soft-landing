/**
 * Judge_Mode loan terms and the crash target (Req 13). Pure bigint maths in the pool's units
 * (18-decimal tokens, WAD ratios), so every number can be checked against core hfMath.
 */
import { healthFactor, WAD } from '@soft-landing/core';

export const POOL_LT = 8n * 10n ** 17n;
/** HF a fresh judge loan opens at: above the pool's 1.20 minimum, far from the 1.05 rescue line. */
export const OPEN_HF = 130n * 10n ** 16n;
/** HF the crash lands at: below the 1.05 Rescue_Threshold (a round opens) and above 1.0 (no liquidation). */
export const CRASH_HF = 103n * 10n ** 16n;
export const CRASH_DURATION_S = 20;

export const JUDGE_COLLATERAL = WAD; // 1 tBTC
export const JUDGE_RESERVE = 2n * 10n ** 17n; // 0.2 tBTC Top_Up_Reserve
export const JUDGE_PER_COMMAND = 5n * 10n ** 16n; // 0.05 tBTC per voice command

export interface JudgeMandate {
  maxRescueFeeBps: number;
  targetHF: bigint;
  autoAccept: boolean;
  autoAcceptHF: bigint;
  delegate: `0x${string}`;
  perCommandTopUp: bigint;
}

export interface JudgeLoanTerms {
  collateral: bigint;
  borrow: bigint;
  reserve: bigint;
  mandate: JudgeMandate;
}

/** Debt that puts `collateral` at exactly `hf` (rounded down, so the HF is at least `hf`). */
export function borrowForHf(collateral: bigint, priceWad: bigint, hf: bigint): bigint {
  return (collateral * priceWad * POOL_LT) / (hf * WAD);
}

export function judgeLoanTerms(priceWad: bigint, delegate: `0x${string}`): JudgeLoanTerms {
  if (priceWad <= 0n) throw new RangeError('price must be positive');
  return {
    collateral: JUDGE_COLLATERAL,
    borrow: borrowForHf(JUDGE_COLLATERAL, priceWad, OPEN_HF),
    reserve: JUDGE_RESERVE,
    mandate: {
      maxRescueFeeBps: 500,
      targetHF: 125n * 10n ** 16n,
      // Consent is the point of the demo: the borrower says "land it".
      autoAccept: false,
      autoAcceptHF: 0n,
      delegate,
      perCommandTopUp: JUDGE_PER_COMMAND,
    },
  };
}

/** Price at which the loan's HF equals CRASH_HF: p = hf * debt / (collateral * LT). Rounded up so HF <= CRASH_HF. */
export function crashTargetPrice(collateral: bigint, debt: bigint, hf: bigint = CRASH_HF): bigint {
  if (collateral <= 0n || debt <= 0n) throw new RangeError('loan has no collateral or no debt');
  const num = hf * debt * WAD;
  const den = collateral * POOL_LT;
  return (num + den - 1n) / den;
}

/** HF after the crash, for the response and tests. */
export function hfAt(collateral: bigint, debt: bigint, priceWad: bigint): bigint {
  return healthFactor(collateral, priceWad, debt, POOL_LT);
}
