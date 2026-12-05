import { SimulatedLabel } from './SimulatedLabel';

/** What the badge sits beside. Both read "Simulated price"; the screen-reader detail differs. */
export type SimulatedSubject = 'price' | 'hf';

export const SIMULATED_PRICE_TEXT = 'Simulated price';

const DETAIL: Record<SimulatedSubject, string> = {
  price: 'This price comes from the owner-updated SimulatedFeed contract on Hedera testnet, not a live market.',
  hf: 'This health factor is computed from the owner-updated SimulatedFeed price on Hedera testnet, not a live market.',
};

export interface SimulatedBadgeProps {
  /** Price or Health_Factor. Default 'price'. */
  subject?: SimulatedSubject;
  /** Replaces the hover and screen-reader explanation, for example on demo pages. */
  detail?: string;
  className?: string;
}

/**
 * The "Simulated price" badge (Requirements 2.5, 21.1). Rendered next to every price and every
 * Health_Factor that comes from the SimulatedFeed, so a judge can never mistake a test price for a
 * market price. The visible text is fixed on purpose: use {@link SimulatedLabel} for other labels.
 */
export function SimulatedBadge({ subject = 'price', detail, className }: SimulatedBadgeProps) {
  return (
    <SimulatedLabel className={className} detail={detail ?? DETAIL[subject]}>
      {SIMULATED_PRICE_TEXT}
    </SimulatedLabel>
  );
}
