/**
 * Reads one loan and its Rescue_Round from the Lending_Pool and price feed (Req 12.2, 10.6).
 * Pure over a `readContract`-shaped client, so tests inject a fake and the hook injects viem.
 */
import { rescueRepay, savingsEstimate, WAD, type RoundPhase } from '../index.js';
import type { LoanSnapshot } from './types.js';
import { feedReadAbi, poolReadAbi } from './poolAbi.js';

/** Pool and feed addresses the reader needs. */
export interface PoolAddresses {
  pool: `0x${string}`;
  feed: `0x${string}`;
}

/** Pool constants (LendingPool.LT and MAX_BONUS_BPS). */
export const POOL_LT_WAD = 8n * 10n ** 17n;
export const POOL_MAX_BONUS_BPS = 1000;

export interface ReadClient {
  readContract(args: { address: `0x${string}`; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }): Promise<unknown>;
}

/** Pool RoundPhase enum order. Settling (5) is liquidation only: the borrower has nothing to accept, so it reads as closed. */
const PHASES: readonly RoundPhase[] = ['none', 'bidding', 'revealing', 'consent', 'closed', 'closed'];

export function phaseFromNumber(n: number): RoundPhase {
  return PHASES[n] ?? 'none';
}

export interface RoundView {
  id: string;
  phase: RoundPhase;
  kind: 'rescue' | 'liquidation';
  endTime: number;
  revealEnd: number;
  consentEnd: number;
  drandRound: number;
  targetHf: bigint;
  bidCount: number;
  /** On-chain commitments by lower-case bidder address. */
  commitments: Record<string, `0x${string}`>;
  winner: { bidder: `0x${string}`; feeBps: number } | null;
}

export interface LoanView {
  loanId: string;
  borrower: `0x${string}`;
  collateral: bigint;
  debt: bigint;
  reserve: bigint;
  hf: bigint;
  price: bigint;
  priceSimulated: boolean;
  crashActive: boolean;
  mandate: { perCommandTopUp: bigint; delegate: `0x${string}`; targetHf: bigint; maxRescueFeeBps: number };
  round: RoundView | null;
  readAtMs: number;
}

interface LoanTuple {
  borrower: `0x${string}`;
  collateral: bigint;
  debt: bigint;
  mandate: { maxRescueFeeBps: number; targetHF: bigint; delegate: `0x${string}`; perCommandTopUp: bigint };
  reserve: bigint;
  openRoundId: bigint;
}
interface RoundTuple {
  loanId: bigint;
  kind: number;
  endTime: bigint;
  revealEnd: bigint;
  consentEnd: bigint;
  drandRound: bigint;
  targetHF: bigint;
  bidCount: number;
}
interface BidTuple {
  bidder: `0x${string}`;
  commitment: `0x${string}`;
}

/** Reads the loan, the price and (if one is open) the round. Throws if the loan does not exist. */
export async function readLoanView(
  client: ReadClient,
  dep: PoolAddresses,
  loanId: string,
  now: () => number = Date.now,
): Promise<LoanView> {
  const id = BigInt(loanId);
  const pool = (functionName: string, args: readonly unknown[]) =>
    client.readContract({ address: dep.pool, abi: poolReadAbi, functionName, args });
  const feed = (functionName: string) => client.readContract({ address: dep.feed, abi: feedReadAbi, functionName });

  const [loanRaw, hf, price, simulated, crash] = await Promise.all([
    pool('getLoan', [id]),
    pool('healthFactor', [id]),
    feed('latestPrice'),
    feed('isSimulated'),
    feed('crashActive'),
  ]);
  const loan = loanRaw as LoanTuple;
  if (/^0x0{40}$/i.test(loan.borrower)) throw new Error(`Loan ${loanId} does not exist`);

  let round: RoundView | null = null;
  if (loan.openRoundId > 0n) {
    const rid = loan.openRoundId;
    const [roundRaw, phase, bidsRaw, win] = await Promise.all([
      pool('getRound', [rid]),
      pool('roundPhase', [rid]),
      pool('getBids', [rid]),
      pool('winningBid', [rid]),
    ]);
    const r = roundRaw as RoundTuple;
    const [found, , bidder, feeBps] = win as readonly [boolean, number, `0x${string}`, number];
    const commitments: Record<string, `0x${string}`> = {};
    for (const b of bidsRaw as readonly BidTuple[]) commitments[b.bidder.toLowerCase()] = b.commitment;
    round = {
      id: rid.toString(),
      phase: phaseFromNumber(Number(phase)),
      kind: r.kind === 1 ? 'liquidation' : 'rescue',
      endTime: Number(r.endTime),
      revealEnd: Number(r.revealEnd),
      consentEnd: Number(r.consentEnd),
      drandRound: Number(r.drandRound),
      targetHf: r.targetHF,
      bidCount: Number(r.bidCount),
      commitments,
      winner: found ? { bidder, feeBps: Number(feeBps) } : null,
    };
  }

  return {
    loanId,
    borrower: loan.borrower,
    collateral: loan.collateral,
    debt: loan.debt,
    reserve: loan.reserve,
    hf: hf as bigint,
    price: price as bigint,
    priceSimulated: Boolean(simulated),
    crashActive: Boolean(crash),
    mandate: {
      perCommandTopUp: loan.mandate.perCommandTopUp,
      delegate: loan.mandate.delegate,
      targetHf: loan.mandate.targetHF,
      maxRescueFeeBps: Number(loan.mandate.maxRescueFeeBps),
    },
    round,
    readAtMs: now(),
  };
}

/** WAD to a JS number, for display only. Never feed this back into money maths. */
export function wadToNumber(wad: bigint): number {
  return Number(wad / 10n ** 12n) / 1e6;
}

/** Estimated Savings for the current winner, from the same maths the pool uses (core hfMath). */
export function winnerSavings(view: LoanView): bigint | null {
  const w = view.round?.winner;
  if (!w || !view.round) return null;
  try {
    const repay = rescueRepay(view.collateral, view.price, view.debt, POOL_LT_WAD, view.round.targetHf, BigInt(w.feeBps));
    return savingsEstimate(view.debt, repay, BigInt(w.feeBps), BigInt(POOL_MAX_BONUS_BPS));
  } catch {
    return null;
  }
}

/** The Voice_Agent's view of the same read, so the call and the cockpit never disagree. */
export function toLoanSnapshot(
  view: LoanView,
  opts: { sealedCount?: number; agentName?: (address: string) => string; sender?: string } = {},
): LoanSnapshot {
  const snapshot: LoanSnapshot = {
    loanId: view.loanId,
    price: view.price,
    hf: view.hf,
    collateral: view.collateral,
    debt: view.debt,
    maxBonusBps: POOL_MAX_BONUS_BPS,
    ltWad: POOL_LT_WAD,
    priceSimulated: view.priceSimulated,
    crashSimulation: view.crashActive,
    mandate: { perCommandTopUp: view.mandate.perCommandTopUp, reserveRemaining: view.reserve, delegate: view.mandate.delegate },
    borrower: view.borrower,
    sender: opts.sender ?? view.mandate.delegate,
  };
  const r = view.round;
  if (r) {
    snapshot.round = {
      id: r.id,
      phase: r.phase,
      endTime: r.endTime,
      sealedCount: opts.sealedCount ?? r.bidCount,
      drandRound: r.drandRound,
    };
    const savings = winnerSavings(view);
    if (r.winner && savings !== null && (r.phase === 'consent' || r.phase === 'closed')) {
      snapshot.winner = {
        agentName: opts.agentName ? opts.agentName(r.winner.bidder) : shortAddress(r.winner.bidder),
        feeBps: r.winner.feeBps,
        savingsEstimate: savings,
      };
    }
  }
  return snapshot;
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export { WAD };
