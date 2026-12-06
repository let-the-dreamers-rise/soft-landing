'use client';

import { usePathname } from 'next/navigation';
import { HEDERA_TESTNET_CHAIN_ID, HASHSCAN_TESTNET_URL } from '@/lib/chain';
import { blockedReason, shortAddress } from '@/lib/network';
import { useNetwork } from '@/lib/useNetwork';
import { useWalletActions } from '@/lib/useWalletActions';
import styles from './NetworkStatus.module.css';

/** Compact wallet and network readout for the header. Shares state with every NetworkGuard. */
export function NetworkStatus() {
  const network = useNetwork();
  const { busy, error, connect, switchNetwork } = useWalletActions();
  const title = error ?? blockedReason(network) ?? undefined;
  const path = usePathname() ?? '';
  // Inside the app the sidebar owns the wallet (test wallet or browser wallet); one wallet readout, not two.
  if (path === '/app' || path.startsWith('/app/')) return null;

  switch (network.status) {
    case 'ready':
      return network.account ? (
        <a
          className={styles.chip}
          data-tone="safe"
          href={`${HASHSCAN_TESTNET_URL}/account/${network.account}`}
          target="_blank"
          rel="noopener noreferrer"
          title={`Connected on Hedera testnet (chain ${HEDERA_TESTNET_CHAIN_ID}). Open the account on HashScan.`}
        >
          <span className={styles.dot} aria-hidden="true" />
          <span className="tnum">{shortAddress(network.account)}</span>
        </a>
      ) : null;
    case 'wrong-network':
      return (
        <button type="button" className={styles.chip} data-tone="danger" onClick={switchNetwork} disabled={busy} title={title}>
          <span className={styles.dot} aria-hidden="true" />
          <span>{busy ? 'Check wallet…' : 'Switch to Hedera'}</span>
        </button>
      );
    case 'disconnected':
      return (
        <button type="button" className={styles.chip} data-tone="primary" onClick={connect} disabled={busy} title={title}>
          <span>{busy ? 'Check wallet…' : 'Connect wallet'}</span>
        </button>
      );
    case 'no-provider':
      return (
        <span className={styles.chip} data-tone="muted" title={title}>
          <span>No wallet</span>
        </span>
      );
    case 'unknown':
      return (
        <span className={styles.chip} data-tone="muted" aria-busy="true">
          <span className={styles.dot} aria-hidden="true" />
          <span>Wallet</span>
        </span>
      );
  }
}
