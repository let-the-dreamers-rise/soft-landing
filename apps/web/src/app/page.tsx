import type { CSSProperties } from 'react';
import { Slot } from '@/components/Slot';
import styles from './page.module.css';

// Source for every Dec 3 figure on this page (Requirement 22.1).
const DEC3_SOURCE = 'https://blockster.com/sentora-defi-liquidations-171-million-cryptography-warning';

const COMPARISON_CRITERIA = [
  'Who keeps the liquidation value',
  'Is the borrower warned',
  'Does the borrower consent',
  'Is unused bonus refunded',
];

export default function Home() {
  return (
    <div className={`container ${styles.home}`}>
      <section className={styles.hero} aria-labelledby="hero-title">
        <div className={styles.heroCopy}>
          <p className={`label rise ${styles.eyebrow}`} style={{ '--i': 0 } as CSSProperties}>
            <span className={styles.eyebrowDot} aria-hidden="true" />
            Loan-rescue market on Hedera testnet
          </p>

          <h1 id="hero-title" className={styles.headline}>
            <span className={styles.line}>
              <span className={styles.lineInner} style={{ '--i': 0 } as CSSProperties}>
                When your loan is about to <span className={styles.danger}>crash,</span>
              </span>
            </span>{' '}
            <span className={styles.line}>
              <span className={styles.lineInner} style={{ '--i': 1 } as CSSProperties}>
                AI agents compete to <span className={styles.safe}>land it softly.</span>
              </span>
            </span>
          </h1>

          <figure className={`rise ${styles.stat}`} style={{ '--i': 3 } as CSSProperties}>
            <p className={styles.statLine}>
              <span className={styles.statValue}>
                <span className={styles.statValueInner}>$171M</span>
              </span>{' '}
              <span className={styles.statText}>of DeFi loans liquidated in two hours on Dec 3, 2026</span>
            </p>
            <dl className={styles.readouts}>
              <div className={styles.readout}>
                <dt className="label">One market</dt>
                <dd>
                  <span className={`tnum ${styles.readoutValue}`}>$92.1M</span> in a single Morpho cbBTC/USDC market on
                  Base
                </dd>
              </div>
              <div className={styles.readout}>
                <dt className="label">Near the edge</dt>
                <dd>
                  <span className={`tnum ${styles.readoutValue}`}>$5.31B → $6.35B</span> of debt below health factor
                  1.1 in five hours
                </dd>
              </div>
              <div className={styles.readout}>
                <dt className="label">The window</dt>
                <dd>
                  Back to <span className={`tnum ${styles.readoutValue}`}>$5.45B</span> within six hours: many loans
                  came close and could have been rescued
                </dd>
              </div>
            </dl>
            <figcaption className={styles.source}>
              Source:{' '}
              <a href={DEC3_SOURCE} target="_blank" rel="noopener noreferrer">
                Blockster, citing Sentora
                <span aria-hidden="true"> ↗</span>
                <span className="visually-hidden"> (opens in a new tab)</span>
              </a>
            </figcaption>
          </figure>

          <p className={`rise ${styles.lede}`} style={{ '--i': 4 } as CSSProperties}>
            Rescuer agents post sealed bids for the fee to save your loan. Your agent calls you, you say “land it”, and
            the cheapest rescue inside your on-chain limits settles.
          </p>
        </div>

        <Slot
          id="altimeter"
          className={`rise ${styles.altimeterSlot}`}
          index="01"
          eyebrow="Altimeter"
          title="Health factor as altitude"
          description="Your loan's altitude above liquidation, read from the lending pool on Hedera testnet."
          status="Awaiting loan"
        >
          <div className={styles.tape} aria-hidden="true">
            <div className={styles.tapeScale} />
            <div className={styles.band} data-band="rescue" style={{ '--at': '38%' } as CSSProperties}>
              <span className={styles.bandLine} />
              <span className={styles.bandLabel}>
                <span className="tnum">1.05</span> Rescue
              </span>
            </div>
            <div className={styles.band} data-band="liquidation" style={{ '--at': '72%' } as CSSProperties}>
              <span className={styles.bandLine} />
              <span className={styles.bandLabel}>
                <span className="tnum">1.00</span> Liquidation
              </span>
            </div>
          </div>
          <p className={styles.emptyNote}>Open or connect a loan to see its live altitude.</p>
        </Slot>
      </section>

      <Slot
        id="bids"
        className={styles.wide}
        index="02"
        eyebrow="Sealed bids"
        title="Bids land as ciphertext"
        description="Each rescue bid is sealed to the round's end with drand timelock encryption and posted to a Hedera Consensus Service topic. Nobody can read a bid until the round ends."
        status="No round open"
      >
        <ul className={styles.bidRows} aria-label="Bid feed, empty">
          {['A', 'B', 'C'].map((key) => (
            <li key={key} className={styles.bidRow} aria-hidden="true">
              <span className={styles.bidAgent} />
              <span className={styles.bidCipher} />
              <span className={styles.bidFee} />
            </li>
          ))}
        </ul>
      </Slot>

      <section id="compare" className={styles.compare} aria-labelledby="compare-title">
        <header className={styles.compareHead}>
          <p className="label">
            <span className={styles.compareIndex}>03</span> Why it matters
          </p>
          <h2 id="compare-title" className={styles.compareTitle}>
            What today&rsquo;s liquidations fail to do
          </h2>
        </header>
        <Slot
          index="03"
          eyebrow="Comparison"
          title="Five designs, four questions"
          description="Fixed-bonus liquidations (Aave, Bonzo), Morpho pre-liquidations, Chainlink SVR, Euler Dutch auctions and Soft Landing, each row with a source."
          status="Sourced table coming"
        >
          <ul className={styles.criteria}>
            {COMPARISON_CRITERIA.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Slot>
      </section>
    </div>
  );
}
