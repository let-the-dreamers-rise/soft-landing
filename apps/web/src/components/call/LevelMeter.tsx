'use client';

import { useEffect, useRef, type MutableRefObject } from 'react';
import type { VoiceLevels } from './useVoiceCall';
import styles from './CallScreen.module.css';

const BARS = 29;

interface LevelMeterProps {
  levels: MutableRefObject<VoiceLevels>;
  mode: 'agent' | 'user' | 'idle';
}

/**
 * Voice activity meter. Bar heights follow the agent's speech (word
 * boundaries plus a speaking envelope) and the Borrower's recognised speech
 * (each interim result). It reads no microphone stream, so it never competes
 * with speech recognition for the mic on Android. Animates `transform` only,
 * outside React renders.
 */
export function LevelMeter({ levels, mode }: LevelMeterProps) {
  const root = useRef<HTMLDivElement>(null);
  const modeRef = useRef(mode);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const bars = Array.from(el.children) as HTMLElement[];
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const shape = bars.map((_, i) => {
      const x = (i - (BARS - 1) / 2) / ((BARS - 1) / 2);
      return 0.35 + 0.65 * Math.exp(-2.2 * x * x);
    });
    let raf = 0;
    let energy = 0;
    const tick = (t: number) => {
      const lv = levels.current;
      const m = modeRef.current;
      lv.agent *= 0.92;
      lv.user *= 0.9;
      const target = m === 'agent' ? 0.55 + 0.45 * lv.agent : m === 'user' ? 0.12 + 0.88 * lv.user : 0.06;
      energy += (target - energy) * 0.18;
      for (let i = 0; i < bars.length; i++) {
        const wobble = reduce ? 0.5 : 0.5 + 0.5 * Math.sin(t / 140 + i * 0.9) * Math.cos(t / 310 + i * 0.37);
        const h = 0.08 + energy * (shape[i] ?? 1) * (0.35 + 0.65 * wobble);
        const bar = bars[i];
        if (bar) bar.style.transform = `scaleY(${Math.min(1, h).toFixed(3)})`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [levels]);

  return (
    <div ref={root} className={styles.meter} data-mode={mode} aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => (
        <span key={i} className={styles.meterBar} />
      ))}
    </div>
  );
}
