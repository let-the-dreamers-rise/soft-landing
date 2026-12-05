'use client';

import { animate, useMotionValue, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { formatMoney, shortId } from './format';
import { RollingNumber } from './RollingNumber';
import styles from './SavedCounter.module.css';

export interface SavedCounterProps {
  /** Savings to show once settled, in currency units (for example 1824.47). */
  amount: number;
  /**
   * The settlement is confirmed on-chain (Requirement 12.8). While false the drum rests at zero and
   * reads "Awaiting settlement"; when it turns true the drum rolls up from 0 to `amount`.
   * Default true.
   */
  settled?: boolean;
  /** Savings is a counterfactual estimate: shows the "Estimate" label (Requirement 12.9). */
  estimate?: boolean;
  /** Hover and screen-reader text explaining the estimate. */
  estimateDetail?: string;
  /** HashScan link to the settlement transaction. */
  txUrl?: string;
  /** Transaction id or hash, shown shortened beside the link. */
  txId?: string;
  /** Default "Saved". Use "Refunded" for a Liquidation_Auction Borrower_Refund. */
  label?: string;
  /** Currency symbol before the number. Default "$". */
  prefix?: string;
  /** Optional unit after the number, for example "tUSD". */
  unit?: string;
  /** Small line under the counter, for example what the savings are measured against. */
  caption?: ReactNode;
  /** Roll-up length. Default 2200 ms. */
  durationMs?: number;
  /** Called when the roll-up lands. */
  onSettled?: () => void;
  className?: string;
}

/** Expo-out: most of the distance in the first third, then a long, readable glide onto the figure. */
const ROLL_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

/**
 * The Saved_Counter. A mechanical drum rolls from 0 to the Savings amount, then lands with one
 * short pop, a light sweep and a ripple (transform and opacity only), and reveals the settlement
 * link. Width is fixed from the first frame: leading zeros sit dimmed until the count reaches them.
 */
export function SavedCounter({
  amount,
  settled = true,
  estimate = false,
  estimateDetail = 'Counterfactual: the bonus a fixed-bonus liquidation would have taken, minus the rescue fee paid.',
  txUrl,
  txId,
  label = 'Saved',
  prefix = '$',
  unit,
  caption,
  durationMs = 2200,
  onSettled,
  className,
}: SavedCounterProps) {
  const target = Math.max(0, Math.round((Number.isFinite(amount) ? amount : 0) * 100) / 100);
  const integerDigits = Math.max(1, String(Math.floor(target)).length);
  const commas = Math.floor((integerDigits - 1) / 3);
  // Width of the figure in em: drums, separators, decimal point and currency symbol.
  const em = integerDigits * 0.6 + commas * 0.28 + 0.28 + 2 * 0.6 + (prefix ? 0.62 : 0);

  const value = useMotionValue(0);
  const reduceMotion = useReducedMotion();
  const onSettledRef = useRef(onSettled);
  useEffect(() => {
    onSettledRef.current = onSettled;
  });

  // Reset the landed moment whenever the settlement or the figure changes.
  const [landed, setLanded] = useState(false);
  const [prev, setPrev] = useState({ settled, target });
  if (prev.settled !== settled || prev.target !== target) {
    setPrev({ settled, target });
    setLanded(false);
  }

  useEffect(() => {
    if (!settled) {
      value.jump(0);
      return;
    }
    const controls = animate(value, target, {
      duration: reduceMotion ? 0 : durationMs / 1000,
      ease: ROLL_EASE,
      onComplete: () => {
        setLanded(true);
        onSettledRef.current?.();
      },
    });
    return () => controls.stop();
  }, [settled, target, reduceMotion, durationMs, value]);

  const state = !settled ? 'Awaiting settlement' : landed ? 'Settled on Hedera testnet' : 'Settling…';

  return (
    <section
      className={className ? `${styles.panel} ${className}` : styles.panel}
      data-settled={settled}
      data-landed={landed}
      aria-label={label}
      style={{ '--em': em } as CSSProperties}
    >
      <span className={styles.ripple} aria-hidden="true" />
      <div className={styles.top}>
        <span className={styles.label}>{label}</span>
        {estimate ? (
          <span className={styles.estimate} title={estimateDetail}>
            Estimate
            <span className="visually-hidden">. {estimateDetail}</span>
          </span>
        ) : null}
      </div>

      <p className={styles.amount}>
        <span className={styles.figure}>
          {prefix ? <span className={styles.prefix}>{prefix}</span> : null}
          <RollingNumber value={value} integerDigits={integerDigits} decimals={2} group className={styles.drum} />
          <span className={styles.shine} aria-hidden="true" />
        </span>
        {unit ? <span className={styles.unit}>{unit}</span> : null}
      </p>
      <p className="visually-hidden" aria-live="polite">
        {settled ? `${label} ${formatMoney(target, prefix)}${unit ? ` ${unit}` : ''}${estimate ? ', estimate' : ''}.` : ''}
      </p>

      <div className={styles.foot}>
        <span className={styles.state}>
          <span className={styles.stateDot} aria-hidden="true" />
          {state}
        </span>
        {txUrl ? (
          <a
            className={styles.tx}
            href={txUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-hidden={!settled}
            tabIndex={settled ? undefined : -1}
          >
            <span>Settlement on HashScan</span>
            {txId ? <span className={styles.txId}>{shortId(txId, 8, 6)}</span> : null}
            <svg viewBox="0 0 10 10" className={styles.arrow} aria-hidden="true">
              <path d="M3 7 7 3M3.8 3H7v3.2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        ) : null}
      </div>
      {caption ? <p className={styles.caption}>{caption}</p> : null}
    </section>
  );
}
