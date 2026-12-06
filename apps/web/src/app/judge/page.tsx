import type { Metadata } from 'next';
import Link from 'next/link';
import styles from './page.module.css';

export const metadata: Metadata = {
  title: 'Judge mode',
  description: 'Three ways to test Soft Landing on Hedera testnet: a project-funded test loan, your own wallet, or a recorded replay.',
};

const PATHS = [
  {
    href: '/#cockpit',
    tag: 'Fastest · no wallet',
    title: 'Get a test loan',
    body: 'The project opens a test loan for you on Hedera testnet. Crash its simulated price, watch sealed bids land, and say “land it”. Where phone calls are switched on, the agent can call your real phone.',
    cta: 'Open the live cockpit',
    tone: 'safe',
  },
  {
    href: '/judge/wallet',
    tag: 'Your keys',
    title: 'Use my own wallet',
    body: 'Connect a Hedera testnet wallet, claim test tBTC from the faucet, open the loan as the borrower and set your own rescue mandate.',
    cta: 'Connect a wallet',
    tone: 'glass',
  },
  {
    href: '/replay',
    tag: 'No network needed',
    title: 'Watch a recorded rescue',
    body: 'A judge-mode run recorded on Hedera testnet, played back with the live instruments. Every label stays on screen.',
    cta: 'Play the replay',
    tone: 'glass',
  },
] as const;

export default function JudgePage() {
  return (
    <div className="container">
      <header className="pageIntro">
        <p className="label">Judge mode · Hedera testnet</p>
        <h1>
          Pick how you want to <span className="accent">test it.</span>
        </h1>
        <p className="lede">Everything runs on Hedera testnet with test tokens. No real money moves, and every step links to HashScan.</p>
      </header>
      <ol className={styles.paths}>
        {PATHS.map((p, i) => (
          <li key={p.href}>
            <Link href={p.href} className={styles.card} data-tone={p.tone}>
              <span className={styles.n}>0{i + 1}</span>
              <span className={styles.tag}>{p.tag}</span>
              <span className={styles.title}>{p.title}</span>
              <span className={styles.body}>{p.body}</span>
              <span className={styles.cta}>
                {p.cta} <span aria-hidden="true">→</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
}
