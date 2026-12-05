'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { drandBeaconUrl, remainingFraction, secondsLeft } from './format';
import styles from './Countdown.module.css';

const TICKS = 60;
const WARN_SECONDS = 5;

export interface CountdownProps {
  /** Round end time in Unix milliseconds. `null` before a round opens. */
  endTime: number | null;
  /** Round length in ms, for the ring. Default 30 000 (the Rescue_Round length). */
  durationMs?: number;
  /** drand quicknet round the bids are sealed to; shown under the ring and linked to the public beacon. */
  drandRound?: number;
  /** Clock source in Unix ms. Defaults to Date.now; pass a skew-corrected clock if you have one. */
  now?: () => number;
  /** Called once when the countdown reaches zero. */
  onZero?: () => void;
  /** Accessible name. Default "Round ends in". */
  label?: string;
  className?: string;
}

/**
 * Seconds ring for the round end (Requirement 12.4). Driven by requestAnimationFrame against an
 * absolute end time, so it cannot drift the way chained setInterval ticks do. The sweep marker
 * rotates (transform) and the 60 second-ticks dim (opacity); React re-renders only when a tick or
 * the whole-second number changes.
 */
export function Countdown({
  endTime,
  durationMs = 30_000,
  drandRound,
  now = Date.now,
  onZero,
  label = 'Round ends in',
  className,
}: CountdownProps) {
  const sweepRef = useRef<HTMLSpanElement>(null);
  const [secs, setSecs] = useState<number | null>(null);
  const [lit, setLit] = useState(TICKS);
  // A new round must not inherit the last round's "00" for the frame before the first tick.
  const [prevEnd, setPrevEnd] = useState(endTime);
  if (prevEnd !== endTime) {
    setPrevEnd(endTime);
    const t = now();
    setSecs(endTime === null ? null : secondsLeft(endTime, t));
    setLit(endTime === null ? TICKS : Math.ceil(remainingFraction(endTime, t, durationMs) * TICKS - 1e-9));
  }
  const nowRef = useRef(now);
  const onZeroRef = useRef(onZero);
  useEffect(() => {
    nowRef.current = now;
    onZeroRef.current = onZero;
  });

  useEffect(() => {
    if (endTime === null) {
      if (sweepRef.current) sweepRef.current.style.transform = 'rotate(0deg)';
      return;
    }
    let raf = 0;
    let fired = false;
    let lastSecs = -1;
    let lastLit = -1;
    const frame = () => {
      const t = nowRef.current();
      const remaining = remainingFraction(endTime, t, durationMs);
      const s = secondsLeft(endTime, t);
      const l = Math.ceil(remaining * TICKS - 1e-9);
      if (sweepRef.current) sweepRef.current.style.transform = `rotate(${(1 - remaining) * 360}deg)`;
      if (s !== lastSecs) {
        lastSecs = s;
        setSecs(s);
      }
      if (l !== lastLit) {
        lastLit = l;
        setLit(l);
      }
      if (s === 0 && endTime - t <= 0) {
        if (!fired) {
          fired = true;
          onZeroRef.current?.();
        }
        return; // stop the loop at zero
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [endTime, durationMs]);

  const shown = endTime === null ? null : secs;
  const phase = shown === null ? 'idle' : shown === 0 ? 'zero' : shown <= WARN_SECONDS ? 'warn' : 'running';
  const display = shown === null ? '--' : String(shown).padStart(2, '0');
  const firstLit = endTime === null ? 0 : TICKS - lit; // ticks behind the sweep are spent

  return (
    <div className={className ? `${styles.root} ${className}` : styles.root} data-phase={phase}>
      <div
        className={styles.ring}
        role="timer"
        aria-label={shown === null ? 'No round open' : shown === 0 ? 'Round closed' : `${label} ${shown} seconds`}
      >
        <svg className={styles.ticks} viewBox="-50 -50 100 100" aria-hidden="true">
          {Array.from({ length: TICKS }, (_, i) => (
            <line
              key={i}
              className={styles.tick}
              data-lit={i >= firstLit}
              data-major={i % 5 === 0}
              style={{ '--i': i } as CSSProperties}
              x1="0"
              y1={i % 5 === 0 ? -49 : -48}
              x2="0"
              y2={i % 5 === 0 ? -41 : -43.5}
              transform={`rotate(${i * 6})`}
            />
          ))}
        </svg>
        <span ref={sweepRef} className={styles.sweep} aria-hidden="true">
          <span className={styles.sweepDot} />
        </span>
        <span className={styles.center} aria-hidden="true">
          <span className={styles.secs}>{display}</span>
          <span className={styles.unit}>{phase === 'zero' ? 'unsealing' : 'seconds'}</span>
        </span>
      </div>
      <p className={styles.round}>
        {drandRound !== undefined ? (
          <a href={drandBeaconUrl(drandRound)} target="_blank" rel="noopener noreferrer" title="Public drand quicknet beacon. It is not published until the round end time.">
            <span className={styles.roundLabel}>drand round</span>
            <span className="tnum">{drandRound.toLocaleString('en-US')}</span>
          </a>
        ) : (
          <span className={styles.roundLabel}>drand quicknet</span>
        )}
      </p>
    </div>
  );
}
