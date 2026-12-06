'use client';

import { useState } from 'react';
import { useAppWallet } from '@/lib/app/wallet';
import { Notice } from './ui';
import s from './app.module.css';

/** First screen for a visitor without a wallet: one tap to a working test wallet, or bring your own. */
export function Onboarding({ compact = false }: { compact?: boolean }) {
  const w = useAppWallet();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const injected = async () => {
    setBusy(true);
    setError(null);
    try {
      await w.connectInjected();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The wallet did not connect.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`glass ${s.onboard}`}>
      <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
        <span className={s.pill} data-tone="sim">
          <span className={s.dot} /> Hedera testnet · free test tokens
        </span>
        <h1 className={s.bigTitle}>
          {compact ? 'Connect a wallet to continue.' : (
            <>
              Borrow. Crash it. <em>Get rescued.</em>
            </>
          )}
        </h1>
        <p className={s.sub}>
          Open a real loan on Hedera testnet in under a minute, set how it should be saved, then stress-test it and watch AI agents bid in sealed rounds to rescue you. No money, no extension needed.
        </p>
      </div>
      <div className={s.actions}>
        <button type="button" className="btn" data-tone="safe" data-size="lg" onClick={() => w.createTestWallet()}>
          Start with a test wallet <span className="btnArrow">→</span>
        </button>
        <button type="button" className="btn" data-tone="glass" data-size="lg" onClick={injected} disabled={busy}>
          {busy ? 'Waiting for your wallet…' : w.hasInjected ? 'Use MetaMask or my wallet' : 'Connect a browser wallet'}
        </button>
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {!compact ? (
        <ol className={s.how}>
          <li>
            <strong>Get test funds</strong>Free HBAR for gas and 1 test tBTC, in one tap.
          </li>
          <li>
            <strong>Borrow tUSD</strong>Lock tBTC, pick how safe you want to be, borrow.
          </li>
          <li>
            <strong>Set your protection</strong>Fee cap, rescue target and autopilot, enforced on chain.
          </li>
          <li>
            <strong>Stress-test it</strong>Crash the test price and watch agents bid to save you.
          </li>
        </ol>
      ) : null}
      <p className={s.faint}>
        The test wallet is a key kept only in this browser. You can export it from Wallet any time. Prices come from a labelled simulated feed; tokens have no value.
      </p>
    </section>
  );
}
