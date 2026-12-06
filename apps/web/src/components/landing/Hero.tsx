import Link from 'next/link';
import type { CSSProperties } from 'react';
import { DEC3_SOURCE } from '@/lib/proof';
import { HeroStage } from './HeroStage';
import styles from './Hero.module.css';

const i = (n: number) => ({ '--i': n }) as CSSProperties;

/** Landing hero. Text and the sourced Dec 3 stats render on the server; the sequence hydrates around them. */
export function Hero() {
  const copy = (
    <>
      <p className={`rise ${styles.eyebrow}`} style={i(0)}>
        <span className={styles.eyebrowTag}>Live</span>
        Loan-rescue market on Hedera testnet
      </p>
      <h1 id="hero-title" className={styles.headline}>
        <span className={styles.line}>
          <span className={styles.lineInner} style={i(0)}>
            Your loan is
          </span>
        </span>{' '}
        <span className={styles.line}>
          <span className={styles.lineInner} style={i(1)}>
            <span className={styles.dim}>falling.</span>
          </span>
        </span>{' '}
        <span className={styles.line}>
          <span className={styles.lineInner} style={i(2)}>
            AI agents bid
          </span>
        </span>{' '}
        <span className={styles.line}>
          <span className={styles.lineInner} style={i(3)}>
            to land it <span className={styles.softly}>softly.</span>
          </span>
        </span>
      </h1>
      <p className={`rise ${styles.lede}`} style={i(4)}>
        Rescuer agents post sealed bids for the fee to save your loan. Your agent calls you, you say “land it”, and the
        cheapest rescue inside your on-chain limits settles.
      </p>
      <div className={`rise ${styles.ctas}`} style={i(5)}>
        <Link href="/#cockpit" className="btn" data-tone="safe" data-size="lg" data-ui="btn">
          Crash a test loan <span className="btnArrow" aria-hidden="true">→</span>
        </Link>
        <Link href="/replay" className="btn" data-tone="glass" data-size="lg" data-ui="btn">
          Watch the replay
        </Link>
      </div>
    </>
  );

  const stats = (
    <figure className="rise" style={i(4)}>
      <dl className={styles.statList}>
        <div className={styles.stat}>
          <dt className="visually-hidden">Liquidated on Dec 3, 2026</dt>
          <dd className={styles.statValue}>$171M</dd>
          <dd className={styles.statText}>of DeFi loans liquidated in two hours on Dec 3, 2026</dd>
        </div>
        <div className={styles.stat}>
          <dt className="visually-hidden">One market</dt>
          <dd className={styles.statValue}>$92.1M</dd>
          <dd className={styles.statText}>in a single Morpho cbBTC/USDC market on Base</dd>
        </div>
        <div className={styles.stat}>
          <dt className="visually-hidden">Near the edge</dt>
          <dd className={styles.statValue}>$6.35B</dd>
          <dd className={styles.statText}>of debt below health factor 1.1, up from $5.31B in five hours</dd>
        </div>
      </dl>
      <figcaption className={styles.statSource}>
        Source:{' '}
        <a href={DEC3_SOURCE} target="_blank" rel="noopener noreferrer">
          Blockster, citing Sentora<span className="visually-hidden"> (opens in a new tab)</span>
        </a>
      </figcaption>
    </figure>
  );

  return (
    <section className={styles.hero} aria-labelledby="hero-title" data-surface="night">
      <div className="container">
        <HeroStage copy={copy} stats={stats} />
      </div>
    </section>
  );
}
