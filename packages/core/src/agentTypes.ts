/**
 * Shared types for the agent economy: profiles, strategies and fee bounds.
 *
 * Kept free of I/O so the pool, the Watcher, the Voice_Agent and the tests can all import it.
 */

/** Rescuer_Agents bid a fee on a Rescue_Round, Liquidator_Agents bid a discount on a Liquidation_Auction. */
export type AgentRole = 'rescuer' | 'liquidator';

/** The documented minimum and maximum fee, in basis points, that a strategy allows (Fee_Bounds). */
export type FeeBounds = { minBps: number; maxBps: number };

/**
 * A deterministic fee strategy. The fee is `baseBps + volatilityBps * volatility + urgencyBps * urgency`
 * where urgency is how far the Health_Factor sits below 1.05 (0 to 1), then clamped to the Fee_Bounds
 * and to the round's Max_Rescue_Fee.
 */
export type StrategyParams = {
  /** Short stable id, written to the agent-context ENS record and the Decision_Topic. */
  id: string;
  /** One sentence for the UI and the ENS agent-context record. */
  description: string;
  bounds: FeeBounds;
  baseBps: number;
  /** Extra bps per 1.0 of annualised volatility (0.6 is 60 %). */
  volatilityBps: number;
  /** Extra bps when the Health_Factor is at 1.0, scaled linearly from 0 at HF 1.05. */
  urgencyBps: number;
};

/** One agent: its Hedera account, ENS name and strategy. */
export type AgentProfile = {
  /** Subname label, for example `undercutter`. */
  name: string;
  role: AgentRole;
  /** The agent's own Hedera testnet account. */
  accountId: string;
  /** The EVM address used as the bidder on the pool, when it has one. */
  evmAddress?: string;
  /** Full ENS name, for example `undercutter.rescuers.softlanding.eth`. */
  ensName: string;
  strategy: StrategyParams;
  /** Rescue_Quote_API endpoint, empty when the agent sells none. */
  endpoint: string;
};

/** The three Rescuer_Agent strategies shipped with the repo. Fee_Bounds are in bps of the rescue amount. */
export const DEFAULT_STRATEGIES: readonly StrategyParams[] = Object.freeze([
  {
    id: 'undercutter',
    description: 'Bids just above its floor to win most rounds on volume.',
    bounds: { minBps: 20, maxBps: 120 },
    baseBps: 25,
    volatilityBps: 15,
    urgencyBps: 10,
  },
  {
    id: 'patient',
    description: 'Holds out for a higher fee and wins when rivals are scarce.',
    bounds: { minBps: 60, maxBps: 300 },
    baseBps: 90,
    volatilityBps: 60,
    urgencyBps: 40,
  },
  {
    id: 'volatility-hunter',
    description: 'Prices the fee off annualised volatility: calm markets cheap, wild markets dear.',
    bounds: { minBps: 30, maxBps: 250 },
    baseBps: 40,
    volatilityBps: 120,
    urgencyBps: 20,
  },
]);
