import type { QuoteContext, QuoteStrategy } from './types.js';

const WAD = 10n ** 18n;

/** Clamps a fee to the agent's Fee_Bounds and rounds it to a whole basis point. */
export function clampFee(feeBps: number, bounds: { minBps: number; maxBps: number }): number {
  const f = Number.isFinite(feeBps) ? Math.round(feeBps) : bounds.maxBps;
  return Math.min(bounds.maxBps, Math.max(bounds.minBps, f));
}

/**
 * Deterministic default strategy: the closer the Loan is to liquidation, the higher the fee, linearly from the
 * lower Fee_Bound at Health_Factor 1.20 to the upper Fee_Bound at Health_Factor 1.00. It uses no LLM, so a
 * quote always returns within the 5 second budget.
 */
export const defaultQuoteStrategy: QuoteStrategy = ({ agent, healthFactorWad }: QuoteContext): number => {
  const { minBps, maxBps } = agent.feeBounds;
  const hi = (12n * WAD) / 10n;
  const lo = WAD;
  if (healthFactorWad >= hi) return minBps;
  if (healthFactorWad <= lo) return maxBps;
  const risk = Number(((hi - healthFactorWad) * 10_000n) / (hi - lo)) / 10_000;
  return clampFee(minBps + risk * (maxBps - minBps), agent.feeBounds);
};
