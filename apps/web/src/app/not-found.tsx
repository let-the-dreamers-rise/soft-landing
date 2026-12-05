import type { Metadata } from 'next';
import type { CSSProperties } from 'react';
import Link from 'next/link';
import styles from './not-found.module.css';

export const metadata: Metadata = { title: 'Off the glide path' };

export default function NotFound() {
  return (
    <section className={`container ${styles.wrap}`} aria-labelledby="nf-title">
      <p className={`label rise ${styles.code}`}>Error 404 · no runway here</p>
      <h1 id="nf-title" className={`rise ${styles.title}`} style={{ '--i': 1 } as CSSProperties}>
        Off the <span className={styles.safe}>glide path.</span>
      </h1>
      <p className={`rise ${styles.text}`} style={{ '--i': 2 } as CSSProperties}>
        This page does not exist. Your loan, if you have one here, is fine: it lives on Hedera testnet, not on this URL.
      </p>
      <div className={`rise ${styles.actions}`} style={{ '--i': 3 } as CSSProperties}>
        <Link className={styles.primary} href="/">
          Back to the cockpit
        </Link>
        <Link className={styles.secondary} href="/lab/instruments">
          Watch a rescue (demo data)
        </Link>
      </div>
    </section>
  );
}
