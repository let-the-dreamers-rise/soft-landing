'use client';

import { useAnimate, useReducedMotion } from 'framer-motion';
import { useId, useRef, useState, type Ref } from 'react';
import { describePeekError } from './format';
import styles from './PeekButton.module.css';

type PeekStatus = 'idle' | 'trying' | 'locked' | 'error' | 'opened';

export interface PeekButtonProps {
  /**
   * Tries tlock decryption in the browser. Reject with "Too early: drand round not yet published"
   * (or packages/core TooEarlyError) before the round is published; resolve once bids open.
   */
  onPeek: () => Promise<unknown>;
  disabled?: boolean;
  /** Button text. Default "Peek at the bids". */
  label?: string;
  /** Text shown after onPeek resolves. Default "Unsealed: drand round published". */
  openedMessage?: string;
  /** The round is already decrypted: show the opened state whatever the last press returned. */
  unsealed?: boolean;
  /** Ref to the underlying button, for example to script a press in a demo. */
  ref?: Ref<HTMLButtonElement>;
  className?: string;
}

/**
 * The Peek_Button (Requirement 12.5): anyone can try to open the bids early and watch the
 * cryptography refuse. A failed peek shakes the button sideways (transform only) and shows the
 * exact error text in a live region of fixed height.
 */
export function PeekButton({
  onPeek,
  disabled = false,
  label = 'Peek at the bids',
  openedMessage = 'Unsealed: drand round published',
  unsealed = false,
  ref,
  className,
}: PeekButtonProps) {
  const [lastStatus, setStatus] = useState<PeekStatus>('idle');
  const [lastMessage, setMessage] = useState('');
  const status: PeekStatus = unsealed ? 'opened' : lastStatus;
  const message = unsealed ? openedMessage : lastMessage;
  const [attempt, setAttempt] = useState(0);
  const busy = useRef(false);
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const reduceMotion = useReducedMotion();
  const messageId = useId();

  async function peek() {
    if (busy.current) return;
    busy.current = true;
    setStatus('trying');
    try {
      await onPeek();
      setStatus('opened');
      setMessage(openedMessage);
    } catch (err) {
      const { locked, message: text } = describePeekError(err);
      setStatus(locked ? 'locked' : 'error');
      setMessage(text);
      setAttempt((n) => n + 1);
      if (!reduceMotion && scope.current) {
        void animate(scope.current, { x: [0, -9, 8, -6, 4, -2, 0] }, { duration: 0.46, ease: 'easeOut' });
      }
    } finally {
      busy.current = false;
    }
  }

  return (
    <div className={className ? `${styles.root} ${className}` : styles.root} data-status={status}>
      <div ref={scope} className={styles.shake}>
        <button
          ref={ref}
          type="button"
          className={styles.button}
          onClick={peek}
          disabled={disabled}
          aria-busy={status === 'trying'}
          aria-describedby={messageId}
        >
          <span className={styles.lock} key={attempt} aria-hidden="true">
            <svg viewBox="0 0 16 16" className={styles.lockIcon}>
              <path
                className={styles.shackle}
                d={status === 'opened' ? 'M5 7V5a3 3 0 0 1 5.8-1.1' : 'M5 7V5a3 3 0 0 1 6 0v2'}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <rect x="3" y="7" width="10" height="7" rx="1.8" fill="currentColor" />
              <circle cx="8" cy="10.5" r="1.1" fill="var(--bg)" />
            </svg>
          </span>
          {/* Both labels share one grid cell, so the button keeps the wider width and never resizes. */}
          <span className={styles.text}>
            <span className={styles.labelIdle} aria-hidden={status === 'trying'}>
              {label}
            </span>
            <span className={styles.labelBusy} aria-hidden={status !== 'trying'}>
              Trying to decrypt…
            </span>
          </span>
        </button>
      </div>
      <p id={messageId} className={styles.message} role="status" aria-live="polite">
        <span key={attempt} className={styles.messageText}>
          {message}
        </span>
      </p>
    </div>
  );
}
