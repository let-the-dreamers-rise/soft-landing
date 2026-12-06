'use client';

import { useState } from 'react';
import { APP, addressUrl } from '@/lib/app/config';
import { useAppWallet } from '@/lib/app/wallet';
import { Onboarding } from '@/components/app/Onboarding';
import { FundsCard } from '@/components/app/FundsCard';
import { Card, Notice, PageHead } from '@/components/app/ui';
import s from '@/components/app/app.module.css';

export default function WalletPage() {
  const w = useAppWallet();
  const [copied, setCopied] = useState(false);
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [pk, setPk] = useState('');
  const [err, setErr] = useState<string | null>(null);

  if (!w.ready) return null;
  if (!w.address) return <Onboarding />;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(w.address!);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked; the address is visible anyway */
    }
  };

  const doImport = () => {
    setErr(null);
    try {
      w.importTestWallet(pk.trim());
      setPk('');
      setImporting(false);
      setShownKey(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That key could not be read.');
    }
  };

  return (
    <>
      <PageHead eyebrow="Account" title="Wallet" sub="Your Hedera testnet account, its balances, and the keys to it. Everything here is test money with no real value." />

      <div className={s.split}>
        <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
          <Card title="Account" aside={<span className={s.pill} data-tone="sim">{w.kind === 'test' ? 'Test wallet in this browser' : 'Browser wallet'}</span>}>
            <div className={s.rows}>
              <div className={s.row}>
                <span className={s.rowKey}>Address</span>
                <span className={s.rowVal} style={{ fontFamily: 'var(--font-mono)', wordBreak: 'break-all' }}>
                  {w.address}
                </span>
              </div>
              <div className={s.row}>
                <span className={s.rowKey}>Network</span>
                <span className={s.rowVal}>Hedera testnet (chain 296)</span>
              </div>
            </div>
            <div className={s.actions}>
              <button type="button" className={`btn ${s.btnSm}`} data-tone="glass" onClick={copy}>
                {copied ? 'Copied' : 'Copy address'}
              </button>
              <a className={`btn ${s.btnSm}`} data-tone="glass" href={addressUrl(w.address)} target="_blank" rel="noreferrer">
                View on HashScan
              </a>
              <button type="button" className={`btn ${s.btnSm}`} data-tone="glass" onClick={w.disconnect}>
                Sign out
              </button>
            </div>
          </Card>

          {w.kind === 'test' ? (
            <Card title="Back up this wallet">
              <p className={s.muted}>
                The test wallet lives only in this browser. Save its key if you want to open your loans from another device, or import it into MetaMask.
              </p>
              {shownKey ? (
                <>
                  <Notice tone="danger">Anyone with this key controls this test account. Never put real funds on it.</Notice>
                  <code className={s.code} style={{ wordBreak: 'break-all', display: 'block' }}>
                    {shownKey}
                  </code>
                </>
              ) : null}
              <div className={s.actions}>
                <button type="button" className={`btn ${s.btnSm}`} data-tone="glass" onClick={() => setShownKey(shownKey ? null : w.exportKey())}>
                  {shownKey ? 'Hide key' : 'Show private key'}
                </button>
              </div>
            </Card>
          ) : null}

          <Card title="Switch wallet">
            {importing ? (
              <div className={s.field}>
                <label className={s.fieldLabel} htmlFor="pk">
                  Test wallet private key
                </label>
                <input
                  id="pk"
                  className={s.input}
                  value={pk}
                  onChange={(e) => setPk(e.target.value)}
                  placeholder="0x..."
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className={s.fieldHint}>Only use a key you exported from Soft Landing. It stays in this browser.</span>
                {err ? <Notice tone="error">{err}</Notice> : null}
                <div className={s.actions}>
                  <button type="button" className={`btn ${s.btnSm}`} data-tone="safe" onClick={doImport} disabled={!pk.trim()}>
                    Use this wallet
                  </button>
                  <button type="button" className={`btn ${s.btnSm}`} data-tone="glass" onClick={() => setImporting(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className={s.actions}>
                <button type="button" className={`btn ${s.btnSm}`} data-tone="glass" onClick={() => w.createTestWallet()}>
                  New test wallet
                </button>
                <button type="button" className={`btn ${s.btnSm}`} data-tone="glass" onClick={() => setImporting(true)}>
                  Import a saved key
                </button>
                {w.hasInjected && w.kind !== 'injected' ? (
                  <button type="button" className={`btn ${s.btnSm}`} data-tone="glass" onClick={() => void w.connectInjected()}>
                    Use MetaMask
                  </button>
                ) : null}
              </div>
            )}
          </Card>
        </div>

        <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
          <FundsCard />
          <Card title="Token addresses">
            <p className={s.muted}>Add these to your wallet to see your test balances there.</p>
            <div className={s.rows}>
              {(
                [
                  ['tBTC (collateral)', APP.tbtc],
                  ['tUSD (borrowed)', APP.tusd],
                  ['Lending pool', APP.pool],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className={s.row}>
                  <span className={s.rowKey}>{k}</span>
                  <a className={s.link} href={addressUrl(v)} target="_blank" rel="noreferrer" style={{ fontFamily: 'var(--font-mono)' }}>
                    {v.slice(0, 8)}...{v.slice(-6)}
                  </a>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
