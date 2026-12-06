/**
 * In-memory LendingPool for services tests. Implements the subset of PoolClient the Watcher, Settler
 * and agents use, with the contract's timing rules (30 s bidding, 60 s reveal, 30 s consent) and
 * the same commitment hash. It is a test double, not a second implementation of the contract:
 * settlement amounts are simplified, and the Foundry suite remains the source of truth.
 */
import {
  WAD,
  commitment as bidCommitmentHash,
  roundForEndTime,
  type Loan,
  type PoolBid,
  type Round,
} from '@soft-landing/core';
import type { Address, Hex } from 'viem';

type FakeRound = Round & { bids: PoolBid[] };

export class FakePool {
  now: number;
  priceWad = 60_000n * WAD;
  loans = new Map<bigint, Loan>();
  rounds = new Map<bigint, FakeRound>();
  calls: { fn: string; args: unknown[]; from: Address }[] = [];
  approvals = new Map<string, bigint>();
  private roundCount = 0n;
  private txCount = 0;

  constructor(
    public from: Address = '0x000000000000000000000000000000000000dEaD',
    now = 1_765_000_000,
  ) {
    this.now = now;
  }

  /** A view of this pool that sends as `from`. */
  as(from: Address): FakePool {
    const view = Object.create(this) as FakePool;
    view.from = from;
    return view;
  }

  addLoan(collateral: bigint, debt: bigint, mandate: Partial<Loan['mandate']> = {}): bigint {
    const id = BigInt(this.loans.size + 1);
    this.loans.set(id, {
      borrower: '0x00000000000000000000000000000000000000B0',
      collateral,
      debt,
      reserve: 0n,
      openRoundId: 0n,
      mandate: {
        maxRescueFeeBps: 500,
        targetHF: (125n * WAD) / 100n,
        autoAccept: false,
        autoAcceptHF: WAD,
        delegate: '0x0000000000000000000000000000000000000000',
        perCommandTopUp: 0n,
        ...mandate,
      },
    });
    return id;
  }

  private tx(fn: string, args: unknown[]): Hex {
    this.calls.push({ fn, args, from: this.from });
    this.txCount++;
    return `0x${this.txCount.toString(16).padStart(64, '0')}`;
  }

  hf(loanId: bigint): bigint {
    const l = this.loans.get(loanId)!;
    if (l.debt === 0n) return 2n ** 255n;
    return (l.collateral * this.priceWad * 8n) / 10n / l.debt;
  }

  // ---- reads ----
  async loanCount() {
    return BigInt(this.loans.size);
  }
  async getLoan(id: bigint) {
    const l = this.loans.get(id);
    if (!l) throw new Error(`LoanNotFound(${id})`);
    return structuredClone(l);
  }
  async healthFactor(id: bigint) {
    return this.hf(id);
  }
  async getRound(id: bigint): Promise<Round> {
    const r = this.rounds.get(id);
    if (!r) throw new Error(`RoundNotFound(${id})`);
    const { bids: _b, ...rest } = r;
    return { ...rest };
  }
  async getBids(id: bigint) {
    return structuredClone(this.rounds.get(id)?.bids ?? []);
  }
  async roundPhase(id: bigint) {
    const r = this.rounds.get(id);
    if (!r) return 'None' as const;
    if (r.state !== 'Open') return 'Closed' as const;
    if (this.now < r.endTime) return 'Bidding' as const;
    if (this.now < r.revealEnd) return 'Revealing' as const;
    if (this.now < r.consentEnd) return 'Consent' as const;
    return 'Settling' as const;
  }
  async price() {
    return this.priceWad;
  }
  async repayQuote(loanId: bigint, _feeBps: number) {
    return (this.loans.get(loanId)!.debt * 3n) / 10n;
  }
  async balanceOf() {
    return 10n ** 30n;
  }

  // ---- writes ----
  async openRescueRound(loanId: bigint) {
    const hf = this.hf(loanId);
    const loan = this.loans.get(loanId)!;
    if (loan.openRoundId !== 0n) throw new Error('RoundAlreadyOpen');
    if (hf < WAD || hf >= (105n * WAD) / 100n) throw new Error('NotInRescueBand');
    return this.openRound(loanId, 'Rescue', loan.mandate.maxRescueFeeBps, 30);
  }
  async openLiquidation(loanId: bigint) {
    const loan = this.loans.get(loanId)!;
    if (loan.openRoundId !== 0n) throw new Error('RoundAlreadyOpen');
    if (this.hf(loanId) >= WAD) throw new Error('NotLiquidatable');
    return this.openRound(loanId, 'Liquidation', 1000, 0);
  }
  private openRound(loanId: bigint, kind: 'Rescue' | 'Liquidation', maxFeeBps: number, consent: number) {
    const id = ++this.roundCount;
    const endTime = this.now + 30;
    this.rounds.set(id, {
      loanId,
      kind,
      state: 'Open',
      finalized: false,
      bidCount: 0,
      winner: 255,
      maxFeeBps,
      openedAt: this.now,
      endTime,
      revealEnd: endTime + 60,
      consentEnd: endTime + 60 + consent,
      drandRound: roundForEndTime(endTime),
      targetHF: kind === 'Rescue' ? this.loans.get(loanId)!.mandate.targetHF : 0n,
      bids: [],
    });
    this.loans.get(loanId)!.openRoundId = id;
    return this.tx(kind === 'Rescue' ? 'openRescueRound' : 'openLiquidation', [loanId]);
  }
  async commit(roundId: bigint, c: Hex) {
    const r = this.rounds.get(roundId)!;
    if (this.now >= r.endTime) throw new Error('BiddingClosed');
    if (r.bids.some((b) => b.bidder.toLowerCase() === this.from.toLowerCase())) throw new Error('AlreadyCommitted');
    r.bids.push({ bidder: this.from, committedAt: this.now, feeBps: 0, status: 'Committed', commitment: c });
    r.bidCount++;
    return this.tx('commit', [roundId, c]);
  }
  async reveal(roundId: bigint, bidder: Address, feeBps: number, salt: Hex) {
    const r = this.rounds.get(roundId)!;
    if (this.now < r.endTime || this.now >= r.revealEnd) throw new Error('NotInRevealWindow');
    const b = r.bids.find((x) => x.bidder.toLowerCase() === bidder.toLowerCase());
    if (!b || b.status !== 'Committed') throw new Error('UnknownBidder');
    const kind = r.kind === 'Rescue' ? 'rescue' : 'liquidation';
    const h = bidCommitmentHash({ kind, roundId, bidder, bps: feeBps, salt });
    if (h !== b.commitment) throw new Error('CommitmentMismatch');
    b.status = 'Revealed';
    b.feeBps = feeBps;
    // Mirrors LendingPool._closeRevealIfComplete: every bid revealed ends the Reveal_Window now.
    if (r.bids.every((x) => x.status !== 'Committed')) {
      r.revealEnd = this.now;
      r.consentEnd = r.kind === 'Rescue' ? this.now + 30 : this.now;
    }
    return this.tx('reveal', [roundId, bidder, feeBps, salt]);
  }
  private doFinalize(r: FakeRound) {
    let best = -1;
    r.bids.forEach((b, i) => {
      if (b.status === 'Committed') b.status = 'Unrevealed';
      else if (b.status === 'Revealed' && b.feeBps > r.maxFeeBps) b.status = 'OverMaxFee';
      if (b.status === 'Revealed' && (best < 0 || b.feeBps < r.bids[best]!.feeBps)) best = i;
    });
    r.finalized = true;
    r.winner = best < 0 ? 255 : best;
    if (best < 0 && r.kind === 'Rescue') this.close(r);
  }
  private close(r: FakeRound) {
    r.state = 'Closed';
    this.loans.get(r.loanId)!.openRoundId = 0n;
  }
  async finalize(roundId: bigint) {
    const r = this.rounds.get(roundId)!;
    if (r.finalized) throw new Error('AlreadyFinalized');
    if (this.now < r.revealEnd) throw new Error('RevealWindowOpen');
    this.doFinalize(r);
    return this.tx('finalize', [roundId]);
  }
  private settle(r: FakeRound) {
    if (!r.finalized) this.doFinalize(r);
    if (r.state !== 'Open') return;
    if (r.winner === 255) return;
    const loan = this.loans.get(r.loanId)!;
    if (r.kind === 'Rescue') {
      loan.debt = (loan.debt * 7n) / 10n;
      loan.collateral = (loan.collateral * 8n) / 10n;
    } else {
      loan.debt = 0n;
      loan.collateral = loan.collateral / 2n;
    }
    r.state = 'Settled';
    loan.openRoundId = 0n;
  }
  async accept(roundId: bigint) {
    const r = this.rounds.get(roundId)!;
    if (this.now < r.revealEnd || this.now >= r.consentEnd) throw new Error('NotInConsentWindow');
    this.settle(r);
    return this.tx('accept', [roundId]);
  }
  async settleAuto(roundId: bigint) {
    const r = this.rounds.get(roundId)!;
    const loan = this.loans.get(r.loanId)!;
    if (this.now < r.consentEnd) throw new Error('ConsentWindowOpen');
    if (!loan.mandate.autoAccept || this.hf(r.loanId) > loan.mandate.autoAcceptHF) throw new Error('AutoAcceptNotAllowed');
    this.settle(r);
    return this.tx('settleAuto', [roundId]);
  }
  async closeRound(roundId: bigint) {
    const r = this.rounds.get(roundId)!;
    if (this.now < r.consentEnd) throw new Error('ConsentWindowOpen');
    if (!r.finalized) this.doFinalize(r);
    if (r.state === 'Open') this.close(r);
    return this.tx('closeRound', [roundId]);
  }
  async settleLiquidation(roundId: bigint) {
    const r = this.rounds.get(roundId)!;
    if (this.now < r.revealEnd) throw new Error('RevealWindowOpen');
    this.settle(r);
    return this.tx('settleLiquidation', [roundId]);
  }
  async backstopLiquidation(roundId: bigint) {
    const r = this.rounds.get(roundId)!;
    if (this.now < r.revealEnd) throw new Error('RevealWindowOpen');
    if (!r.finalized) this.doFinalize(r);
    if (r.winner !== 255) throw new Error('LiquidationHasWinner');
    const loan = this.loans.get(r.loanId)!;
    loan.debt = 0n;
    r.state = 'Settled';
    loan.openRoundId = 0n;
    return this.tx('backstopLiquidation', [roundId]);
  }
  async approve(token: 'tBTC' | 'tUSD', amount: bigint) {
    this.approvals.set(`${this.from}:${token}`, amount);
    return this.tx('approve', [token, amount]);
  }
  async waitFor(_hash: Hex) {
    return { status: 'success' as const, blockNumber: 1n, gasUsed: 21_000n };
  }
}
