import Link from 'next/link';
import { HASHSCAN_TESTNET_URL } from '@/lib/chain';
import { DEC3_SOURCE, PROOF_LINKS } from '@/lib/proof';
import { BrandMark } from './BrandMark';
import { ThemeToggle } from './ThemeToggle';
import styles from './SiteFooter.module.css';

const PRODUCT = [
  { href: '/#cockpit', label: 'Live cockpit' },
  { href: '/judge', label: 'Judge mode' },
  { href: '/agents', label: 'Agents' },
  { href: '/replay', label: 'Recorded replay' },
  { href: '/crash', label: 'Dec 3 crash data' },
  { href: '/tachi', label: 'Tachi vault' },
];

const external = { target: '_blank', rel: 'noopener noreferrer' } as const;

export function SiteFooter() {
  return (
    <footer className={styles.footer} data-surface="night">
      <div className={styles.horizon} aria-hidden="true" />
      <div className={`container ${styles.inner}`}>
        <div className={styles.top}>
          <div className={styles.about}>
            <Link href="/" className={styles.brand} aria-label="Soft Landing home">
              <BrandMark size={34} />
              <span className={styles.brandName}>Soft Landing</span>
            </Link>
            <p className={styles.pitch}>
              A loan-rescue market. When a loan nears liquidation, AI agents bid in sealed rounds for the fee to save it,
              and the borrower says yes on a phone call.
            </p>
            <p className={styles.status}>
              <span className={styles.statusDot} aria-hidden="true" />
              Live on Hedera testnet · chain 296
            </p>
          </div>

          <nav className={styles.col} aria-label="Product">
            <h2 className={styles.colTitle}>Product</h2>
            <ul>
              {PRODUCT.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className={styles.link}>
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <nav className={styles.col} aria-label="On-chain proof">
            <h2 className={styles.colTitle}>On-chain proof</h2>
            <ul>
              {PROOF_LINKS.slice(0, 5).map((p) => (
                <li key={p.href}>
                  <a href={p.href} className={styles.link} {...external}>
                    {p.label} <span className={styles.id}>{p.id}</span>
                    <span className="visually-hidden"> on HashScan (opens in a new tab)</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <nav className={styles.col} aria-label="Sources">
            <h2 className={styles.colTitle}>Sources</h2>
            <ul>
              <li>
                <a href={DEC3_SOURCE} className={styles.link} {...external}>
                  Dec 3 figures: Blockster, citing Sentora<span className="visually-hidden"> (opens in a new tab)</span>
                </a>
              </li>
              <li>
                <a href="https://drand.love/docs/timelock-encryption" className={styles.link} {...external}>
                  drand timelock encryption<span className="visually-hidden"> (opens in a new tab)</span>
                </a>
              </li>
              <li>
                <a href={HASHSCAN_TESTNET_URL} className={styles.link} {...external}>
                  HashScan testnet<span className="visually-hidden"> (opens in a new tab)</span>
                </a>
              </li>
            </ul>
          </nav>
        </div>

        {/* Decorative wordmark: the name lands on its runway line. */}
        <div className={styles.mega} aria-hidden="true">
          <span className={styles.megaWord}>
            {'Soft Landing'.split('').map((ch, i) => (
              <span key={i} className={styles.megaChar} style={{ ['--c' as string]: i }}>
                {ch === ' ' ? '\u00a0' : ch}
              </span>
            ))}
          </span>
          <span className={styles.runway} />
        </div>

        <div className={styles.bottom}>
          <p className={styles.line}>
            Soft Landing runs on Hedera testnet only. Test tokens, no real funds. Simulated pieces are labelled where they
            appear.
          </p>
          <div className={styles.bottomActions}>
            <ThemeToggle />
            <a href="#main" className={styles.top2}>
              Back to top <span aria-hidden="true">↑</span>
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
