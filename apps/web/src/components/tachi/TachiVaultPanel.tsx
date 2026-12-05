'use client';

import { motion, MotionConfig } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { TachiClient } from '@tachibtc/tachi-sdk-ts';
import type { Hex } from 'viem';
import { formatWad } from '@/lib/ownWallet';
import {
  TACHI_SIGNET_RPC_URL,
  VAULT_COLLATERAL_LABEL,
  actionView,
  calldata,
  decode,
  mandateView,
  readTachiConfig,
  tachiscanAddress,
  tachiscanTx,
  type ActionView,
  type MandateView,
  type Receipt,
  type TachiVaultConfig,
} from '@/lib/tachiVault';
import styles from './TachiVaultPanel.module.css';

export type Loaded = {
  mandate: MandateView;
  balance: bigint;
  moved: bigint;
  allowed: ActionView | null;
  rejected: ActionView | null;
};

const tbtc = (v: bigint) => `${formatWad(v, 4)} tBTC`;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function useConfig(): TachiVaultConfig | null {
  return useMemo(
    () =>
      readTachiConfig({
        NEXT_PUBLIC_TACHI_RESCUE_VAULT: process.env.NEXT_PUBLIC_TACHI_RESCUE_VAULT,
        NEXT_PUBLIC_TACHI_BORROWER: process.env.NEXT_PUBLIC_TACHI_BORROWER,
        NEXT_PUBLIC_TACHI_ALLOWED_TX: process.env.NEXT_PUBLIC_TACHI_ALLOWED_TX,
        NEXT_PUBLIC_TACHI_REJECTED_TX: process.env.NEXT_PUBLIC_TACHI_REJECTED_TX,
      }),
    [],
  );
}

async function load(cfg: TachiVaultConfig): Promise<Loaded> {
  const client = new TachiClient({ baseUrl: TACHI_SIGNET_RPC_URL, timeoutMs: 15_000 });
  const read = async (data: Hex): Promise<Hex> => {
    const r = await client.evmCall({ to: cfg.vault, data });
    if (r.status !== 1) throw new Error(r.error ?? 'read reverted');
    return `0x${(r.return_data ?? '').replace(/^0x/, '')}`;
  };
  const receipt = async (hash: string | null) => (hash ? actionView((await client.getEvmReceipt(hash.replace(/^0x/, ''))) as Receipt, tbtc) : null);
  const [m, b, mv, allowed, rejected] = await Promise.all([
    read(calldata.getMandate(cfg.borrower)),
    read(calldata.vaultBalance(cfg.borrower)),
    read(calldata.movedInWindow(cfg.borrower)),
    receipt(cfg.allowedTx),
    receipt(cfg.rejectedTx),
  ]);
  const mandate = decode.getMandate(m);
  return {
    mandate: mandateView({ ...mandate, allowedActions: Number(mandate.allowedActions) }),
    balance: decode.vaultBalance(b),
    moved: decode.movedInWindow(mv),
    allowed,
    rejected,
  };
}

/**
 * Cockpit_UI vault panel (Requirement 26.10). Shows the RescueVault's Vault_Mandate on Tachi Bitcoin Signet and
 * the latest allowed and rejected Vault_Agent actions, each with a Tachiscan link. Read-only: the page never
 * signs, and RescueVault writes only ever go to Tachi Signet from the Vault_Agent.
 */
export function TachiVaultPanel({ preview }: { preview?: { config: TachiVaultConfig; data: Loaded } } = {}) {
  const envCfg = useConfig();
  const cfg = preview?.config ?? envCfg;
  const [loaded, setData] = useState<Loaded | null>(null);
  const data = preview?.data ?? loaded;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!cfg || preview) return;
    let live = true;
    load(cfg).then(
      (d) => live && setData(d),
      (e: unknown) => live && setError(e instanceof Error ? e.message : 'Could not read Tachi Signet.'),
    );
    return () => {
      live = false;
    };
  }, [cfg, preview]);

  const pct = data && data.mandate.dailyLimit > 0n ? Number((data.moved * 1000n) / data.mandate.dailyLimit) / 10 : 0;

  return (
    <MotionConfig reducedMotion="user">
      <section className={styles.panel} aria-labelledby="tachi-vault-title">
        <header className={styles.header}>
          <div className={styles.titleRow}>
            <p className="label">Bitcoin side · Tachi Signet</p>
            <span className={styles.token} title="A test token with no real value, standing in for BTC collateral.">
              {VAULT_COLLATERAL_LABEL}
            </span>
          </div>
          <h2 id="tachi-vault-title" className={styles.title}>
            Guarded rescue vault
          </h2>
          <p className={styles.lede}>
            An agent can top up or rebalance Bitcoin-side collateral on its own. The contract lets it move only what the
            borrower allowed, and nowhere else.
          </p>
        </header>

        {!cfg ? (
          <p className={styles.notice} role="status">
            The RescueVault is not deployed on this site yet. Its address and transactions appear here once the Vault_Agent
            has run on Tachi Signet.
          </p>
        ) : error ? (
          <p className={styles.notice} role="alert">
            Could not read Tachi Signet: {error}
          </p>
        ) : !data ? (
          <div className={styles.skeleton} aria-busy="true" aria-label="Reading the vault on Tachi Signet" />
        ) : (
          <>
            <dl className={styles.mandate}>
              <div>
                <dt>Vault_Agent</dt>
                <dd>
                  <a href={tachiscanAddress(data.mandate.agent)} target="_blank" rel="noreferrer" className={styles.mono}>
                    {short(data.mandate.agent)}
                  </a>
                </dd>
              </div>
              <div>
                <dt>Allowed actions</dt>
                <dd>{data.mandate.actions.join(', ') || 'none'}</dd>
              </div>
              <div>
                <dt>Per action</dt>
                <dd>{tbtc(data.mandate.perActionLimit)}</dd>
              </div>
              <div>
                <dt>Per 24 h</dt>
                <dd>{tbtc(data.mandate.dailyLimit)}</dd>
              </div>
              <div>
                <dt>Destinations</dt>
                <dd className={styles.mono}>{data.mandate.destinations.map(short).join(', ')}</dd>
              </div>
              <div>
                <dt>In vault</dt>
                <dd>{tbtc(data.balance)}</dd>
              </div>
            </dl>

            <div className={styles.meter}>
              <div className={styles.meterLabel}>
                <span>Moved in the last 24 h</span>
                <span className={styles.mono}>
                  {tbtc(data.moved)} / {tbtc(data.mandate.dailyLimit)}
                </span>
              </div>
              <div className={styles.track} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Share of the 24-hour limit used">
                <motion.div
                  className={styles.fill}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: Math.min(1, pct / 100) }}
                  transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
                />
              </div>
            </div>

            <div className={styles.actions}>
              <ActionCard title="Latest allowed action" hash={cfg.allowedTx} view={data.allowed} />
              <ActionCard title="Latest rejected action" hash={cfg.rejectedTx} view={data.rejected} />
            </div>
          </>
        )}

        <footer className={styles.foot}>
          {cfg ? (
            <a href={tachiscanAddress(cfg.vault)} target="_blank" rel="noreferrer">
              RescueVault {short(cfg.vault)} on Tachiscan ↗
            </a>
          ) : null}
          <span>Read-only. Writes go to Tachi Signet only, from the Vault_Agent.</span>
        </footer>
      </section>
    </MotionConfig>
  );
}

function ActionCard({ title, hash, view }: { title: string; hash: string | null; view: ActionView | null }) {
  const tone = view?.kind ?? 'none';
  return (
    <article className={styles.card} data-tone={tone}>
      <h3 className={styles.cardTitle}>
        <span className={styles.dot} aria-hidden="true" />
        {title}
      </h3>
      {!view || !hash ? (
        <p className={styles.dim}>None recorded yet.</p>
      ) : view.kind === 'allowed' ? (
        <p>
          <strong>{view.action}</strong> of <strong>{tbtc(view.amount)}</strong> to{' '}
          <span className={styles.mono}>{short(view.destination)}</span>. 24 h total now {tbtc(view.movedInWindow)}.
        </p>
      ) : (
        <p>
          Refused by the contract on the <strong>{view.limit}</strong>{' '}
          <span className={styles.dim}>({view.detail})</span>. Nothing moved.
        </p>
      )}
      {hash ? (
        <a href={tachiscanTx(hash)} target="_blank" rel="noreferrer" className={styles.link}>
          View on Tachiscan ↗
        </a>
      ) : null}
    </article>
  );
}
