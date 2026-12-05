'use client';

import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import type { Ref } from 'react';
import { Countdown } from './Countdown';
import { PeekButton } from './PeekButton';
import { BidSlot, SealedBidCard, type SealedBidCardProps } from './SealedBidCard';
import styles from './BidFeed.module.css';

/** One bid in the feed: the card's props plus a stable id (for example the HCS sequence number). */
export type BidView = Omit<SealedBidCardProps, 'revealDelayMs' | 'className'> & { id: string };

export interface BidFeedProps {
  /** Bids in arrival (consensus) order. */
  bids: BidView[];
  /** Round end time in Unix ms; `null` while no round is open. */
  endTime: number | null;
  /** Round length for the countdown ring. Default 30 000 ms. */
  roundDurationMs?: number;
  /** drand quicknet round the bids are sealed to. */
  drandRound?: number;
  /** In-browser tlock decrypt attempt for the Peek_Button. */
  onPeek: () => Promise<unknown>;
  /** Fires once when the countdown reaches zero. */
  onRoundEnd?: () => void;
  /** Bid_Topic id and HashScan link, shown in the header. */
  topicId?: string;
  topicUrl?: string;
  /** Empty slots reserved before bids arrive, so landing bids never move the layout. Default 3. */
  minSlots?: number;
  /** Gap between card reveals at zero. Default 110 ms. */
  revealStaggerMs?: number;
  /** Ref to the Peek_Button element. */
  peekButtonRef?: Ref<HTMLButtonElement>;
  /** Clock for the countdown (Unix ms). */
  now?: () => number;
  title?: string;
  className?: string;
}

/**
 * Live feed of Sealed_Bids for one round (Requirements 12.3 to 12.7). Cards land as ciphertext,
 * the Peek_Button proves nobody can read them early, and at zero the parent flips every card to
 * its decrypted state in one render; the per-card delay turns that into a single left-to-right,
 * top-to-bottom stagger.
 */
export function BidFeed({
  bids,
  endTime,
  roundDurationMs = 30_000,
  drandRound,
  onPeek,
  onRoundEnd,
  topicId,
  topicUrl,
  minSlots = 3,
  revealStaggerMs = 110,
  peekButtonRef,
  now,
  title = 'Sealed bids',
  className,
}: BidFeedProps) {
  const sealed = bids.filter((b) => b.state === 'sealed').length;
  const unsealed = bids.length > 0 && sealed === 0;
  const slots = Math.max(minSlots, bids.length);

  const sub =
    endTime === null && bids.length === 0
      ? 'Waiting for a Mayday to open a rescue round.'
      : unsealed
        ? 'Decrypted in your browser from the public drand beacon. Same result for anyone.'
        : `${bids.length} sealed ${bids.length === 1 ? 'bid' : 'bids'}. Unreadable by anyone, us included, until drand round ${
            drandRound !== undefined ? drandRound.toLocaleString('en-US') : 'end'
          }.`;

  return (
    <MotionConfig reducedMotion="user">
      <section className={className ? `${styles.feed} ${className}` : styles.feed} aria-label={title}>
        <header className={styles.head}>
          <div className={styles.heading}>
            <p className={styles.eyebrow}>
              <span className="label">Bid_Topic</span>
              {topicId ? (
                topicUrl ? (
                  <a href={topicUrl} target="_blank" rel="noopener noreferrer" className={styles.topic}>
                    {topicId}
                  </a>
                ) : (
                  <span className={styles.topic}>{topicId}</span>
                )
              ) : null}
            </p>
            <h3 className={styles.title}>
              {title}
              <span className={styles.count} aria-hidden="true">
                {String(bids.length).padStart(2, '0')}
              </span>
            </h3>
            <p className={styles.sub}>{sub}</p>
          </div>
          <Countdown
            className={styles.countdown}
            endTime={endTime}
            durationMs={roundDurationMs}
            drandRound={drandRound}
            onZero={onRoundEnd}
            now={now}
          />
        </header>

        <p className="visually-hidden" aria-live="polite">
          {bids.length === 0 ? '' : unsealed ? 'All bids decrypted.' : `${bids.length} sealed bids received.`}
        </p>

        <ol className={styles.list}>
          {Array.from({ length: slots }, (_, i) => {
            const bid = bids[i];
            return (
              <li key={i} className={styles.slot}>
                <AnimatePresence initial={false}>
                  {bid ? (
                    <motion.div
                      key={bid.id}
                      className={styles.layer}
                      initial={{ opacity: 0, y: 18, scale: 0.985 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ type: 'spring', stiffness: 260, damping: 26, mass: 0.9 }}
                    >
                      <SealedBidCard {...bid} revealDelayMs={i * revealStaggerMs} />
                    </motion.div>
                  ) : (
                    <motion.div
                      key="slot"
                      className={styles.layer}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0, transition: { duration: 0.18 } }}
                    >
                      <BidSlot prefixLength={bids[0]?.prefixLength ?? 48} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </li>
            );
          })}
        </ol>

        <footer className={styles.foot}>
          <PeekButton ref={peekButtonRef} onPeek={onPeek} disabled={bids.length === 0 || unsealed} unsealed={unsealed} />
          <p className={styles.explain}>
            Bids are tlock-encrypted to the drand round at the end time. Peek runs the same decryption in your browser.
          </p>
        </footer>
      </section>
    </MotionConfig>
  );
}
