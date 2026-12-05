'use client';

import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { blockedReason, canWrite } from '@/lib/network';
import { useNetwork } from '@/lib/useNetwork';
import { useWalletActions } from '@/lib/useWalletActions';
import styles from './NetworkGuard.module.css';

interface NetworkGuardProps {
  /** The write controls to protect (bid, consent, judge-mode buttons). */
  children: ReactNode;
  /** Short name of the guarded action, used in the prompt, e.g. "approve the rescue". */
  action?: string;
  className?: string;
}

/**
 * Blocks write actions unless the wallet is connected on Hedera testnet, chain 296
 * (Requirement 21.2). Blocked children are made inert (no clicks, no focus) and a prompt
 * offers the next step: connect, or switch network. This is the visible layer; the write
 * itself must still go through getHederaWalletClient(), which re-reads the chain at call time.
 */
export function NetworkGuard({ children, action, className }: NetworkGuardProps) {
  const network = useNetwork();
  const allowed = canWrite(network);
  const reason = blockedReason(network);
  const { busy, error, connect, switchNetwork } = useWalletActions();

  return (
    <MotionConfig reducedMotion="user">
      <div className={className ? `${styles.guard} ${className}` : styles.guard} data-blocked={!allowed}>
        <div className={styles.content} inert={!allowed} aria-disabled={allowed ? undefined : true}>
          {children}
        </div>

        <AnimatePresence initial={false}>
          {!allowed && (
            <motion.div
              key="prompt"
              className={styles.prompt}
              data-status={network.status}
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            >
              <span className={styles.icon} aria-hidden="true" />
              <div className={styles.copy}>
                <p className={styles.reason}>
                  {action ? <>To {action}: </> : null}
                  {reason}
                </p>
                {error ? (
                  <p className={styles.error} role="alert">
                    {error}
                  </p>
                ) : null}
              </div>
              {network.status === 'disconnected' && (
                <button type="button" className={styles.button} onClick={connect} disabled={busy}>
                  {busy ? 'Check your wallet…' : 'Connect wallet'}
                </button>
              )}
              {network.status === 'wrong-network' && (
                <button type="button" className={styles.button} onClick={switchNetwork} disabled={busy}>
                  {busy ? 'Check your wallet…' : 'Switch to Hedera testnet'}
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
