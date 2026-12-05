import styles from './TestnetPill.module.css';

/** Persistent indicator required on every screen (Requirement 21.3). Rendered in the sticky header. */
export function TestnetPill() {
  return (
    <p className={styles.pill} title="Everything here runs on Hedera testnet with test tokens. No real money moves.">
      <span className={styles.dot} aria-hidden="true" />
      <span>Testnet: no real funds</span>
    </p>
  );
}
