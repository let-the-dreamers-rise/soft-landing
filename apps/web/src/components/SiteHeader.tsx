import Link from 'next/link';
import { HEDERA_TESTNET_CHAIN_ID } from '@/lib/chain';
import { BrandMark } from './BrandMark';
import { NetworkStatus } from './NetworkStatus';
import { SiteNav } from './SiteNav';
import { TestnetPill } from './TestnetPill';
import styles from './SiteHeader.module.css';

/** Sticky header. The system strip keeps the testnet indicator on screen at every scroll position and width. */
export function SiteHeader() {
  return (
    <header className={styles.header}>
      <div className={styles.strip}>
        <div className={`container ${styles.stripInner}`}>
          <TestnetPill />
          <p className={styles.telemetry}>
            <span>Hedera testnet</span>
            <span className={styles.sep} aria-hidden="true" />
            <span className="tnum">Chain {HEDERA_TESTNET_CHAIN_ID}</span>
            <span className={styles.sep} aria-hidden="true" />
            <span>RPC testnet.hashio.io</span>
          </p>
        </div>
      </div>
      <div className={`container ${styles.bar}`}>
        <Link href="/" className={styles.brand} aria-label="Soft Landing home">
          <BrandMark />
          <span className={styles.wordmark}>Soft Landing</span>
        </Link>
        <SiteNav className={styles.navWide} />
        <NetworkStatus />
      </div>
      <div className={`container ${styles.navRow}`}>
        <SiteNav />
      </div>
    </header>
  );
}
