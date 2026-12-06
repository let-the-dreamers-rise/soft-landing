'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { SimulatedLabel } from '@/components/SimulatedLabel';
import {
  CUES,
  HERO_BIDS,
  HERO_SAVED,
  bidText,
  finalHeroFrame,
  heroFrame,
  type HeroFrame,
} from '@/lib/hero/timeline';
import { Odometer } from './Odometer';
import styles from './Hero.module.css';

// The scene is decorative and heavy-ish: it loads after the page is interactive and never on the server.
const GlyphScene = dynamic(() => import('./GlyphScene'), { ssr: false });

const STEPS: Array<{ label: string; at: number }> = [
  { label: 'Falling', at: 0 },
  { label: 'Sealed bids', at: CUES.bids[0] },
  { label: 'Peek fails', at: CUES.peek },
  { label: 'Decrypt at zero', at: CUES.zero },
  { label: 'Land it', at: CUES.landIt },
  { label: 'Saved', at: CUES.saved },
];

function stepIndex(t: number) {
  let i = 0;
  STEPS.forEach((s, k) => {
    if (t >= s.at) i = k;
  });
  return i;
}

function statusText(f: HeroFrame): string {
  if (f.peekFailed) return 'Peek failed: the drand round is not out yet';
  switch (f.phase) {
    case 'falling':
      return 'Price falling · health factor dropping';
    case 'mayday':
      return 'Mayday · rescue round open';
    case 'sealed':
      return 'Sealed until the drand beacon';
    case 'reveal':
      return 'Beacon out · decrypting every bid';
    case 'winner':
      return 'Lowest valid fee wins';
    default:
      return f.voice === 2 ? 'Borrower confirmed · rescue settles' : 'Waiting for the borrower';
  }
}

const SCRAMBLE_HZ = 18;

/**
 * The hero stage: copy and stats come from the server; the sequence clock, the canvas scene and the
 * sealed-round console live here. One clock drives everything, and it only runs while the stage is
 * on screen. A pause button stops it (WCAG 2.2.2); reduced motion shows the settled end state.
 */
export function HeroStage({ copy, stats }: { copy: ReactNode; stats: ReactNode }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef(0);
  const [frame, setFrame] = useState<HeroFrame>(() => heroFrame(0));
  const [tick, setTick] = useState(0);
  const [reduced, setReduced] = useState(false);
  const [paused, setPaused] = useState(false);
  const [sceneOn, setSceneOn] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => setReduced(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    // Mount the canvas when the browser is idle, so it never competes with first paint.
    const idle = 'requestIdleCallback' in window;
    const id = idle ? window.requestIdleCallback(() => setSceneOn(true), { timeout: 1200 }) : window.setTimeout(() => setSceneOn(true), 300);
    return () => {
      mq.removeEventListener('change', apply);
      if (idle) window.cancelIdleCallback(id);
      else window.clearTimeout(id);
    };
  }, []);

  const still = reduced || paused;

  useEffect(() => {
    if (reduced) {
      timeRef.current = finalHeroFrame().t;
      setFrame(finalHeroFrame());
      return;
    }
    if (paused) return;
    let raf = 0;
    let last = performance.now();
    let lastUi = 0;
    let onScreen = true;
    const io = new IntersectionObserver(([e]) => {
      onScreen = !!e?.isIntersecting;
    });
    if (stageRef.current) io.observe(stageRef.current);
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (onScreen && !document.hidden) {
        timeRef.current = (timeRef.current + dt) % CUES.loop;
        if (now - lastUi > 1000 / SCRAMBLE_HZ) {
          lastUi = now;
          setFrame(heroFrame(timeRef.current));
          setTick((n) => n + 1);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [reduced, paused]);

  const seek = useCallback((t: number) => {
    timeRef.current = t;
    setFrame(heroFrame(t));
    setPaused(false);
  }, []);

  const current = stepIndex(frame.t);
  const winner = HERO_BIDS.findIndex((_, i) => frame.bids[i]!.winner);

  return (
    <div ref={stageRef} className={styles.stage} data-phase={frame.phase} data-surface="night">
      <div className={styles.sky} aria-hidden="true">
        <div className={styles.skyGlow} />
        {sceneOn ? <GlyphScene timeRef={timeRef} still={still} className={styles.canvas} /> : null}
        <div className={styles.vignette} />
      </div>

      <div className={styles.copy}>{copy}</div>
      <div className={styles.stats}>{stats}</div>

      <section className={`${styles.console}`} aria-labelledby="round-title">
        <header className={styles.consoleHead}>
          <h2 id="round-title" className={styles.consoleTitle}>
            Sealed rescue round
          </h2>
          <SimulatedLabel detail="The hero plays a scripted rescue on demo numbers. The live cockpit below reads Hedera testnet.">
            Illustration · demo numbers
          </SimulatedLabel>
        </header>

        <div className={styles.clockRow}>
          <p className={styles.countdown} data-zero={frame.countdown === 0 ? 'true' : undefined}>
            <span className={styles.countdownValue}>00:{String(frame.countdown ?? (frame.phase === 'falling' || frame.phase === 'mayday' ? 5 : 0)).padStart(2, '0')}</span>
            <span className={styles.countdownUnit}>drand quicknet</span>
          </p>
          <p className={styles.status} role="status" aria-live="off" data-tone={frame.peekFailed ? 'fail' : undefined}>
            {statusText(frame)}
          </p>
        </div>

        <ol className={styles.bids}>
          {HERO_BIDS.map((b, i) => {
            const bf = frame.bids[i]!;
            const done = bf.revealed >= 18;
            const text = bidText(i, bf.revealed, Math.floor(tick));
            return (
              <li
                key={b.agent}
                className={styles.bid}
                data-visible={bf.visible ? 'true' : 'false'}
                data-state={bf.winner ? 'winner' : done ? 'open' : 'sealed'}
              >
                <span className={styles.bidAgent}>
                  <span className={styles.bidAvatar} aria-hidden="true">
                    {b.agent[0]!.toUpperCase()}
                  </span>
                  <span className={styles.bidName}>{b.agent}</span>
                </span>
                <span className={styles.cipher} aria-hidden="true">
                  {bf.visible ? text : '·'.repeat(18)}
                </span>
                <span className={styles.bidFee}>
                  {done ? `${(b.feeBps / 100).toFixed(2)}%` : bf.visible ? 'sealed' : 'waiting'}
                </span>
              </li>
            );
          })}
        </ol>
        <p className="visually-hidden">
          Three rescuer agents post encrypted fee bids. Nobody can read them until the drand round ends. At zero they decrypt:
          kestrel 0.52%, osprey 0.38%, harrier 0.45%. Osprey wins.
        </p>
      </section>

      <section className={styles.saved} data-on={frame.saved ? 'true' : 'false'} aria-labelledby="saved-title">
        <div className={styles.voice}>
          <p className={styles.bubble} data-on={frame.voice >= 1 ? 'true' : 'false'}>
            <span className={styles.who}>Borrower</span> “Land it.”
          </p>
          <p className={styles.bubble} data-on={frame.voice >= 2 ? 'true' : 'false'}>
            <span className={styles.who}>Borrower</span> “Confirm.”
          </p>
        </div>
        <h2 id="saved-title" className={styles.savedLabel}>
          Saved vs a fixed-bonus liquidation
        </h2>
        <p className={styles.savedValue}>
          <Odometer value={frame.saved ? HERO_SAVED : 0} final={HERO_SAVED} prefix="$" />
        </p>
        <p className={styles.savedNote}>
          {winner >= 0 ? `${HERO_BIDS[winner]!.agent} wins at ${(HERO_BIDS[winner]!.feeBps / 100).toFixed(2)}%` : 'Fee decided by sealed bids'} ·
          health factor {frame.hf.toFixed(3)}
        </p>
      </section>

      <nav className={styles.timeline} aria-label="Hero sequence">
        <button
          type="button"
          className={styles.pause}
          onClick={() => setPaused((p) => !p)}
          aria-pressed={paused}
          aria-label={paused ? 'Play the rescue sequence' : 'Pause the rescue sequence'}
          disabled={reduced}
        >
          {paused || reduced ? (
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
            </svg>
          ) : (
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M4 2.5h3v11H4zM9 2.5h3v11H9z" fill="currentColor" />
            </svg>
          )}
        </button>
        <ol className={styles.steps}>
          {STEPS.map((s, i) => (
            <li key={s.label}>
              <button
                type="button"
                className={styles.step}
                data-state={i < current ? 'done' : i === current ? 'now' : 'next'}
                aria-current={i === current ? 'step' : undefined}
                onClick={() => seek(s.at + 0.01)}
                style={i === current ? { ['--p' as string]: Math.min(1, (frame.t - s.at) / ((STEPS[i + 1]?.at ?? CUES.loop) - s.at)) } : undefined}
                disabled={reduced}
              >
                <span className={styles.stepBar} aria-hidden="true" />
                <span>{s.label}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}
