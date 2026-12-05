/**
 * Shared types for the Voice_Agent (Requirements 9, 10 and 11).
 *
 * The call screen never reads the chain itself. A data source hands it a
 * {@link LoanSnapshot} (read fresh at the time of each question, Req 10.6),
 * and an executor carries out the effects the conversation emits. Live chain
 * reads, HCS and the delegate signer plug in behind these interfaces.
 */
import type { FundMovingIntent, RoundPhase } from '@soft-landing/core';

export type { FundMovingIntent, RoundPhase };

/** The Loan's current Rescue_Round, as read from the Lending_Pool and the Bid_Topic. */
export interface RoundSnapshot {
  /** On-chain round id, used to announce each round's winner once. */
  id?: string;
  phase: RoundPhase;
  /** Round end time, unix seconds. */
  endTime: number;
  /** Sealed_Bids seen on the Bid_Topic for this round. */
  sealedCount: number;
  /** drand quicknet round the bids are sealed to. */
  drandRound: number;
}

/** The winning Rescue_Bid after reveal. */
export interface WinnerSnapshot {
  /** Rescuer_Agent display name (ENS name once the fleet is wired). */
  agentName: string;
  feeBps: number;
  /** Estimated Savings versus liquidation at Max_Bonus, debt-token smallest unit (18 decimals). */
  savingsEstimate: bigint;
}

/** A settled Liquidation_Auction or Backstop_Liquidation, read from the pool's events. */
export interface LiquidationResultSnapshot {
  roundId: string;
  /** Winning discount in bps; Max_Bonus for a backstop. */
  discountBps: number;
  /** Borrower_Refund paid to the borrower, collateral smallest unit (net of any protocol fee). */
  refund: bigint;
  /** True for a Backstop_Liquidation, whose refund is always 0 (Req 16.2). */
  backstop: boolean;
}

/** Rescue_Mandate limits that bound voice commands (Req 11.7, 11.8). */
export interface MandateSnapshot {
  /** Per-command voice top-up limit, collateral smallest unit (18 decimals). */
  perCommandTopUp: bigint;
  /** Top_Up_Reserve still available to the Agent_Delegate, collateral smallest unit. */
  reserveRemaining: bigint;
  /** Agent_Delegate EVM address stored in the mandate. */
  delegate: string;
}

/**
 * Everything the Voice_Agent needs to answer from live data. Amounts are
 * 18-decimal bigints and ratios are WAD (1e18), the same units as
 * `@soft-landing/core` hfMath and the Lending_Pool.
 */
export interface LoanSnapshot {
  loanId?: string;
  /** Collateral price in debt units per whole collateral unit, WAD (61,100 tUSD = 61_100n * WAD). */
  price: bigint;
  /** Health_Factor, WAD. */
  hf: bigint;
  /** Collateral, tBTC smallest unit. */
  collateral: bigint;
  /** Debt, tUSD smallest unit. */
  debt: bigint;
  /** Pool Max_Bonus in basis points. */
  maxBonusBps: number;
  /** Liquidation threshold, WAD. Defaults to 0.80 (the pool's LT). */
  ltWad?: bigint;
  /** True when the price comes from the SimulatedFeed; the UI and speech label it (Req 2.5, 21.1). */
  priceSimulated?: boolean;
  /** True while the SimulatedFeed runs Crash_Simulation_Mode; the UI shows "Crash simulation" (Req 2.6). */
  crashSimulation?: boolean;
  /**
   * Discount assumed for the Borrower_Refund estimate under the sealed
   * Liquidation_Auction fallback, in bps. Defaults to {@link DEFAULT_FALLBACK_DISCOUNT_BPS}.
   * The spoken answer always states the assumption.
   */
  fallbackDiscountBps?: number;
  round?: RoundSnapshot;
  winner?: WinnerSnapshot;
  /** Set once a Liquidation_Auction for this loan settled, so the agent states the Borrower_Refund (Req 15.8). */
  liquidation?: LiquidationResultSnapshot;
  mandate: MandateSnapshot;
  /** Borrower EVM address. */
  borrower: string;
  /** Address that would sign voice transactions (the session's Agent_Delegate key). */
  sender: string;
}

/** Assumed liquidator discount for the fallback refund estimate, when the snapshot gives none. */
export const DEFAULT_FALLBACK_DISCOUNT_BPS = 300;

/** Mayday message from the Bid_Topic: a Rescue_Round opened (Req 4.6, 9.1). */
export interface IncomingCall {
  /** Unique per Mayday (for example the HCS sequence number), so a new Mayday rings again. */
  id: string;
  loanId: string;
  roundId: string;
  /** Round end time, unix seconds. */
  endTime: number;
  drandRound: number;
}

/** Live source of Mayday messages; the HCS mirror-node poller implements this later. */
export interface MaydaySource {
  subscribe(onMayday: (call: IncomingCall) => void): () => void;
}

/**
 * What the conversation asks the app to do. Only the Intent_Parser output and
 * the Mandate_Guard decide `type`, `intent` and `amountWei`; LLM text never
 * reaches this object (Req 11.10).
 */
export type CallEffect =
  | { type: 'execute'; intent: FundMovingIntent; amountWei: bigint | null }
  | {
      type: 'walletSign';
      intent: FundMovingIntent;
      amountWei: bigint | null;
      reason: 'over_per_command' | 'over_reserve';
      /** The limit the amount went over, collateral smallest unit. */
      limitWei: bigint;
    }
  | { type: 'none' };

/** Outcome of an executed or wallet-signed effect. */
export type ExecutionResult =
  | {
      ok: true;
      /** Transaction hash or Hedera transaction id. */
      txId: string;
      /** HashScan link for the transaction (Req 11.11). Absent for demo executors. */
      hashscanUrl?: string;
      /** True when the executor did not touch the chain (design preview); the UI labels it. */
      simulated?: boolean;
      /** Loan state after the transaction, for the spoken confirmation. */
      snapshot?: LoanSnapshot;
    }
  | { ok: false; reason: string; simulated?: boolean };

/** Carries out effects. The live implementation sends Agent_Delegate transactions on chain 296. */
export interface CallExecutor {
  execute(effect: Extract<CallEffect, { type: 'execute' }>): Promise<ExecutionResult>;
  /** Presents a wallet signing request for an amount over the mandate (Req 11.8). */
  requestWalletSignature(effect: Extract<CallEffect, { type: 'walletSign' }>): Promise<ExecutionResult>;
}

/** Topics the LLM may rephrase. Read-backs, confirmations and refusals are never rephrased. */
export const PHRASE_TOPICS = ['opening', 'ask_risk', 'ask_do_nothing', 'ask_bids', 'winner'] as const;
export type PhraseTopic = (typeof PHRASE_TOPICS)[number];

/** One line the agent says. */
export interface SpeechLine {
  text: string;
  kind: 'reply' | 'readback' | 'confirmation' | 'error' | 'notice';
  /** Set when the LLM may rephrase this line; `facts` then holds its sentences. */
  topic?: PhraseTopic;
  facts?: string[];
  /** Transaction link shown with the line (Req 11.11). */
  link?: { href: string; label: string };
  /** True when the line reports a demo (not on-chain) result. */
  simulated?: boolean;
}
