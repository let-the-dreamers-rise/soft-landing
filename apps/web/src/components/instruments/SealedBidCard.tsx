import type { CSSProperties } from 'react';
import { HASHSCAN_TESTNET_URL } from '@/lib/chain';
import { bpsToPercent, ciphertextPrefix, shortId } from './format';
import styles from './SealedBidCard.module.css';

/**
 * - `sealed`: ciphertext only. Nobody can read the fee yet.
 * - `revealed`: decrypted in the browser; fee shown.
 * - `invalid`: failed to decrypt or did not match its Bid_Commitment (Requirement 12.7).
 * - `won` / `lost`: after selection; the winner is highlighted, the rest dim.
 */
export type BidState = 'sealed' | 'revealed' | 'invalid' | 'won' | 'lost';

export interface SealedBidCardProps {
  /** Agent display name; the ENS name when resolved (Requirement 20.5). */
  agentName: string;
  /** Agent's Hedera account id (0.0.x) or EVM address; links to HashScan. */
  agentAccount?: string;
  /** The Sealed_Bid ciphertext exactly as posted to the Bid_Topic (compact base64 or armored age). */
  ciphertext: string;
  /** HashScan link to the HCS message that carried the bid (Requirement 12.3). */
  hashscanUrl: string;
  state: BidState;
  /** Decrypted fee in basis points. Required for revealed, won and lost. */
  feeBps?: number;
  /** Why the bid is invalid, for example "Commitment mismatch". */
  invalidReason?: string;
  /** HCS sequence number, shown on the link. */
  sequenceNumber?: number;
  /** Delay before this card's reveal starts, used by BidFeed to stagger all cards at zero. */
  revealDelayMs?: number;
  /** Characters of ciphertext to show. Default 48. */
  prefixLength?: number;
  className?: string;
}

const STATUS: Record<BidState, string> = {
  sealed: 'Sealed',
  revealed: 'Decrypted',
  invalid: 'Invalid',
  won: 'Winner',
  lost: 'Outbid',
};

/** One Sealed_Bid: ciphertext while the round is open, the fee once drand publishes the round. */
export function SealedBidCard({
  agentName,
  agentAccount,
  ciphertext,
  hashscanUrl,
  state,
  feeBps,
  invalidReason,
  sequenceNumber,
  revealDelayMs = 0,
  prefixLength = 48,
  className,
}: SealedBidCardProps) {
  const prefix = ciphertextPrefix(ciphertext, prefixLength);
  const hasFee = state === 'revealed' || state === 'won' || state === 'lost';
  const summary =
    state === 'sealed'
      ? `Sealed bid from ${agentName}. Only ciphertext is visible until the drand round is published.`
      : state === 'invalid'
        ? `Bid from ${agentName} is invalid: ${invalidReason ?? 'unknown reason'}.`
        : `${agentName} bid ${feeBps ?? '?'} basis points${state === 'won' ? ', the winning bid' : state === 'lost' ? ', outbid' : ''}.`;

  return (
    <article
      className={className ? `${styles.card} ${className}` : styles.card}
      data-state={state}
      style={{ '--reveal-delay': `${revealDelayMs}ms` } as CSSProperties}
    >
      <span className={styles.landFlash} aria-hidden="true" />
      <span className={styles.winGlow} aria-hidden="true" />

      <header className={styles.head}>
        <span className={styles.agent}>
          <span className={styles.avatar} aria-hidden="true">
            {agentName.slice(0, 1).toUpperCase()}
          </span>
          <span className={styles.agentText}>
            <span className={styles.agentName} title={agentName}>
              {agentName}
            </span>
            {agentAccount ? (
              <a
                className={styles.account}
                href={`${HASHSCAN_TESTNET_URL}/account/${agentAccount}`}
                target="_blank"
                rel="noopener noreferrer"
                title="Agent account on HashScan"
              >
                {shortId(agentAccount)}
              </a>
            ) : null}
          </span>
        </span>
        <span className={styles.status}>
          <StatusIcon state={state} />
          <span>{STATUS[state]}</span>
        </span>
      </header>

      <p className="visually-hidden">{summary}</p>

      <div className={styles.payload} aria-hidden="true">
        <p className={styles.cipher}>
          {Array.from(prefix, (ch, i) => (
            <span key={i} className={styles.ch} style={{ '--c': i } as CSSProperties}>
              {i % 5 === 2 ? (
                <span className={styles.flicker} style={{ '--fd': `${((i * 7919) % 2600) / 1000}s` } as CSSProperties}>
                  {ch}
                </span>
              ) : (
                ch
              )}
            </span>
          ))}
          <span className={styles.ellipsis}>…</span>
          <span className={styles.scan} />
        </p>
        <div className={styles.result}>
          {state === 'invalid' ? (
            <>
              <span className={styles.invalidTitle}>Rejected</span>
              <span className={styles.reason} title={invalidReason}>
                {invalidReason ?? 'Could not be decrypted'}
              </span>
            </>
          ) : (
            <>
              <span className={styles.fee}>
                <span className={styles.feeNum}>{hasFee && feeBps !== undefined ? feeBps.toLocaleString('en-US') : '--'}</span>
                <span className={styles.feeUnit}>bps</span>
              </span>
              <span className={styles.pct}>
                <span className={styles.pctNum}>{hasFee && feeBps !== undefined ? bpsToPercent(feeBps) : '--'}</span>
                <span className={styles.pctLabel}>rescue fee</span>
              </span>
            </>
          )}
        </div>
      </div>

      <footer className={styles.meta}>
        <a href={hashscanUrl} target="_blank" rel="noopener noreferrer" className={styles.hcsLink}>
          HCS message{sequenceNumber !== undefined ? <span className="tnum"> #{sequenceNumber}</span> : null}
          <ArrowIcon />
        </a>
        <span className={styles.scheme}>{state === 'sealed' ? 'tlock · drand quicknet' : 'Decrypted in your browser'}</span>
      </footer>
    </article>
  );
}

/** Empty slot with the same footprint as a card, so the first bids land without moving the page. */
export function BidSlot({ prefixLength = 48, label = 'Awaiting sealed bid' }: { prefixLength?: number; label?: string }) {
  return (
    <div className={styles.card} data-state="empty" aria-hidden="true">
      <div className={styles.head}>
        <span className={styles.agent}>
          <span className={styles.avatar} />
          <span className={styles.agentText}>
            <span className={styles.agentName}>{label}</span>
          </span>
        </span>
      </div>
      <div className={styles.payload}>
        <p className={styles.cipher}>
          {Array.from({ length: prefixLength }, (_, i) => (
            <span key={i} className={styles.ch}>
              ·
            </span>
          ))}
          <span className={styles.ellipsis}>…</span>
        </p>
      </div>
      <div className={styles.meta}>
        <span className={styles.scheme}>Bid_Topic</span>
      </div>
    </div>
  );
}

function StatusIcon({ state }: { state: BidState }) {
  if (state === 'won') {
    return (
      <svg viewBox="0 0 12 12" className={styles.statusIcon} aria-hidden="true">
        <path d="M2.5 6.2 5 8.6l4.6-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (state === 'invalid') {
    return (
      <svg viewBox="0 0 12 12" className={styles.statusIcon} aria-hidden="true">
        <path d="M6 2.2v4.6M6 9.2v.1" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  const open = state !== 'sealed';
  return (
    <svg viewBox="0 0 12 12" className={styles.statusIcon} aria-hidden="true">
      <rect x="2.25" y="5.5" width="7.5" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path
        d={open ? 'M4 5.5V3.9a2 2 0 0 1 3.9-.6' : 'M4 5.5V3.9a2 2 0 0 1 4 0v1.6'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg viewBox="0 0 10 10" className={styles.arrow} aria-hidden="true">
      <path d="M3 7 7 3M3.8 3H7v3.2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
