import type { ReactNode } from 'react';
import styles from './SimulatedLabel.module.css';

interface SimulatedLabelProps {
  /** Visible text. Defaults to "Simulated price". Use "Crash simulation" or "Recorded replay" where those apply. */
  children?: ReactNode;
  /** Longer explanation shown on hover and read by screen readers. */
  detail?: string;
  className?: string;
}

/**
 * Label that sits beside every simulated value (Requirement 21.1). Kept visually distinct from
 * the danger and safe signals so a simulated number is never mistaken for live market data.
 */
export function SimulatedLabel({
  children = 'Simulated price',
  detail = 'This price comes from the owner-updated SimulatedFeed contract on Hedera testnet, not a live market.',
  className,
}: SimulatedLabelProps) {
  return (
    <span className={className ? `${styles.label} ${className}` : styles.label} title={detail}>
      <svg className={styles.icon} viewBox="0 0 10 10" aria-hidden="true">
        <path d="M5 0.8 9.2 5 5 9.2 0.8 5Z" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
      <span>{children}</span>
      <span className="visually-hidden">. {detail}</span>
    </span>
  );
}
