/**
 * Demo loan for the call lab (design preview only). Every value here is
 * made up for the preview and the page labels it "Demo data". The maths is
 * the real `@soft-landing/core` hfMath, so the numbers the agent speaks are
 * what the Lending_Pool would compute for this loan.
 */
import {
  WAD,
  collateralOut,
  healthFactor,
  rescueRepay,
  roundForEndTime,
  savingsEstimate,
} from '@soft-landing/core';
import type { LoanSnapshot, RoundPhase } from '@/lib/voice/types';

export const DEMO = {
  loanId: '7',
  collateral: WAD, // 1 tBTC
  debt: 47_000n * WAD, // 47,000 tUSD
  priceBefore: 66_000n * WAD,
  priceCrash: 61_100n * WAD, // HF 1.04
  ltWad: 8n * 10n ** 17n,
  targetHfWad: 125n * 10n ** 16n,
  maxBonusBps: 1000,
  perCommandTopUp: 5n * 10n ** 17n, // 0.5 tBTC per voice command
  reserve: WAD, // 1 tBTC Top_Up_Reserve
  borrower: '0xb0b0000000000000000000000000000000000b0b',
  delegate: '0xde1e000000000000000000000000000000000de1',
} as const;

/** Sealed bids that land during the demo round: seconds after Mayday, agent, fee. */
export const DEMO_BIDS = [
  { at: 4, agent: 'Undercutter', feeBps: 210 },
  { at: 9, agent: 'Fixed Margin', feeBps: 320 },
  { at: 16, agent: 'Vol Pricer', feeBps: 275 },
] as const;

export const ROUND_S = 30;
/** Shortened from the 60 s Reveal_Window so the preview moves on quickly. */
export const REVEAL_S = 5;
export const CONSENT_S = 30;

export interface DemoState {
  /** When the Mayday fires, ms. Null before "Simulate Mayday". */
  maydayAt: number | null;
  collateral: bigint;
  debt: bigint;
  reserve: bigint;
  landed: boolean;
}

export function initialDemo(): DemoState {
  return { maydayAt: null, collateral: DEMO.collateral, debt: DEMO.debt, reserve: DEMO.reserve, landed: false };
}

/** Phase and sealed count at `nowMs`; the parts of the snapshot that change with time. */
export function demoClock(state: DemoState, nowMs: number): { phase: RoundPhase; sealedCount: number; started: boolean } {
  if (state.maydayAt === null || nowMs < state.maydayAt) return { phase: 'none', sealedCount: 0, started: false };
  const el = (nowMs - state.maydayAt) / 1000;
  const sealedCount = DEMO_BIDS.filter((b) => b.at <= el).length;
  if (state.landed) return { phase: 'closed', sealedCount, started: true };
  if (el < ROUND_S) return { phase: 'bidding', sealedCount, started: true };
  if (el < ROUND_S + REVEAL_S) return { phase: 'revealing', sealedCount, started: true };
  if (el < ROUND_S + REVEAL_S + CONSENT_S) return { phase: 'consent', sealedCount, started: true };
  return { phase: 'closed', sealedCount, started: true };
}

function winningBid() {
  return DEMO_BIDS.reduce((best, b) => (b.feeBps < best.feeBps ? b : best));
}

export function demoSnapshot(state: DemoState, nowMs: number): LoanSnapshot {
  const { phase, sealedCount, started } = demoClock(state, nowMs);
  const price = started ? DEMO.priceCrash : DEMO.priceBefore;
  const snapshot: LoanSnapshot = {
    loanId: DEMO.loanId,
    price,
    hf: healthFactor(state.collateral, price, state.debt, DEMO.ltWad),
    collateral: state.collateral,
    debt: state.debt,
    maxBonusBps: DEMO.maxBonusBps,
    ltWad: DEMO.ltWad,
    priceSimulated: true,
    mandate: { perCommandTopUp: DEMO.perCommandTopUp, reserveRemaining: state.reserve, delegate: DEMO.delegate },
    borrower: DEMO.borrower,
    sender: DEMO.delegate,
  };
  if (state.maydayAt !== null && started) {
    const endTime = Math.round(state.maydayAt / 1000) + ROUND_S;
    snapshot.round = { id: `demo-${state.maydayAt}`, phase, endTime, sealedCount, drandRound: roundForEndTime(endTime) };
    if (phase === 'consent') {
      const w = winningBid();
      const repay = rescueRepay(state.collateral, price, state.debt, DEMO.ltWad, DEMO.targetHfWad, BigInt(w.feeBps));
      snapshot.winner = {
        agentName: w.agent,
        feeBps: w.feeBps,
        savingsEstimate: savingsEstimate(state.debt, repay, BigInt(w.feeBps), BigInt(DEMO.maxBonusBps)),
      };
    }
  }
  return snapshot;
}

/** Collateral top-up: from the reserve (delegate path) or from the wallet (signed path). */
export function applyTopUp(state: DemoState, amountWei: bigint, fromReserve: boolean): DemoState {
  return {
    ...state,
    collateral: state.collateral + amountWei,
    reserve: fromReserve ? state.reserve - amountWei : state.reserve,
  };
}

/** Rescue settlement by the winning bid: repay to Target_HF, pay collateral plus fee. */
export function applyRescue(state: DemoState): DemoState {
  const w = winningBid();
  const repay = rescueRepay(state.collateral, DEMO.priceCrash, state.debt, DEMO.ltWad, DEMO.targetHfWad, BigInt(w.feeBps));
  const out = collateralOut(repay, BigInt(w.feeBps), DEMO.priceCrash);
  return { ...state, collateral: state.collateral - out, debt: state.debt - repay, landed: true };
}
