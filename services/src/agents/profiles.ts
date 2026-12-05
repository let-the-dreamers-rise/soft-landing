/**
 * The agent fleet's starting strategies. Rescuers bid a fee in bps of the rescue amount; liquidators
 * bid a discount in bps of seized collateral. `agents:setup` creates one Hedera account per entry,
 * and the Fleet_Manager may later replace an agent with a mutated copy (task 12.7).
 */
import { DEFAULT_STRATEGIES, type StrategyParams } from '@soft-landing/core';

export const RESCUER_STRATEGY_PARAMS: readonly StrategyParams[] = DEFAULT_STRATEGIES;

export const LIQUIDATOR_STRATEGY_PARAMS: readonly StrategyParams[] = Object.freeze([
  {
    id: 'deep-discount',
    description: 'Asks for a large discount and wins only thin auctions.',
    bounds: { minBps: 300, maxBps: 1000 },
    baseBps: 600,
    volatilityBps: 200,
    urgencyBps: 0,
  },
  {
    id: 'quick-close',
    description: 'Takes a small discount to clear bad debt fast.',
    bounds: { minBps: 100, maxBps: 600 },
    baseBps: 200,
    volatilityBps: 150,
    urgencyBps: 0,
  },
]);
