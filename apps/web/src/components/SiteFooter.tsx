import { HASHSCAN_TESTNET_URL } from '@/lib/chain';
import styles from './SiteFooter.module.css';

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className={`container ${styles.inner}`}>
        <p className={styles.line}>
          Soft Landing runs on Hedera testnet only. Test tokens, no real funds. Simulated pieces are labelled where they
          appear.
        </p>
        <p className={styles.links}>
          <a href={HASHSCAN_TESTNET_URL} target="_blank" rel="noopener noreferrer">
            HashScan testnet ↗
          </a>
        </p>
      </div>
    </footer>
  );
}
