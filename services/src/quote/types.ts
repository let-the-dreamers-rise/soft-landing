/**
 * Types for the Rescue_Quote_API (Requirement 24.5 to 24.10).
 *
 * A Rescue_Quote is an indicative fee and repay amount that a Rescuer_Agent sells for a Loan that has NO open
 * Rescue_Round. It is not a Rescue_Bid and binds nobody.
 */

/** Revenue classification used by the Agent_Ledger (Requirement 18.6). */
export type RevenueFlag = 'external' | 'builder_funded';

/** One Rescuer_Agent that sells quotes. */
export interface QuoteAgent {
  /** Short name used in the URL path, for example `steady`. Lowercase letters, digits and dashes. */
  name: string;
  /** The agent's OWN Hedera account (`0.0.x`). x402 payments settle here. */
  account: string;
  /** Fee_Bounds in basis points. Every quote fee lies inside these bounds. */
  feeBounds: { minBps: number; maxBps: number };
  /** Price of one quote in tinybars (1 HBAR = 100,000,000 tinybars). */
  priceTinybars: bigint;
}

/** Read-only view of the Lending_Pool that the quote API needs. */
export interface PoolView {
  /** True when the Loan exists. */
  loanExists(loanId: bigint): Promise<boolean>;
  /** True when the Loan has a Rescue_Round or Liquidation_Auction that is not closed yet. */
  hasOpenRound(loanId: bigint): Promise<boolean>;
  /** Health_Factor in WAD (1e18 = 1.0). */
  healthFactor(loanId: bigint): Promise<bigint>;
  /** Debt the rescuer would repay for `feeBps`, in Test_Stablecoin base units. */
  repayQuote(loanId: bigint, feeBps: number): Promise<bigint>;
}

/** Inputs to a quote strategy. */
export interface QuoteContext {
  agent: QuoteAgent;
  loanId: bigint;
  healthFactorWad: bigint;
}

/** Picks an indicative fee in basis points. The caller clamps the result to the agent's Fee_Bounds. */
export type QuoteStrategy = (ctx: QuoteContext) => Promise<number> | number;

/** The quote the API sells. */
export interface RescueQuote {
  quoteId: string;
  agent: string;
  agentAccount: string;
  loanId: string;
  /** Indicative fee in basis points, inside the agent's Fee_Bounds. */
  feeBps: number;
  /** Debt the agent would repay at that fee, Test_Stablecoin base units, as a decimal string. */
  repayAmount: string;
  /** Health_Factor at quote time, WAD, as a decimal string. */
  healthFactorWad: string;
  /** Unix seconds after which the quote is stale. */
  validUntil: number;
  indicative: true;
  notice: string;
}

/** What the agent posts to the Agent_Ledger when a quote payment settles (Requirement 24.9). */
export interface QuoteSaleEntry {
  agent: string;
  action: 'rescue_quote_sale';
  /** Tinybars received, decimal string. */
  revenue: string;
  costs: '0';
  /** Hedera transaction id of the x402 payment. */
  txRef: string;
  /** Account that paid. */
  payer: string;
  flag: RevenueFlag;
  loanId: string;
  quoteId: string;
}

/** Posts a sale to the Agent_Ledger. */
export interface LedgerSink {
  post(entry: QuoteSaleEntry): Promise<void>;
}
