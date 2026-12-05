'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { SimulatedLabel } from '@/components/SimulatedLabel';
import {
  Altimeter,
  BidFeed,
  PEEK_TOO_EARLY,
  SavedCounter,
  quicknetRoundFor,
  quicknetRoundTimeMs,
  type BidView,
} from '@/components/instruments';
import { HASHSCAN_TESTNET_URL } from '@/lib/chain';
import styles from './page.module.css';

/*
 * Scripted hero sequence on demo data. Nothing here touches the chain: the agents, ciphertext,
 * links and amounts are demo values, and the page says so at the top. The drand round number is
 * real (computed from quicknet genesis for the demo end time), so its beacon link goes live at zero.
 */

const ROUND_MS = 10_000; // demo round (rounded up to the next drand round); live Rescue_Rounds are 30 s
const DEMO_TOPIC = '0.0.5005';

/*
 * Demo loan. Every figure on the page derives from these, with the same formulas as
 * packages/core hfMath.ts, so the numbers agree with each other the way the live ones will.
 */
const COLLATERAL_TBTC = 0.42;
const DEBT_TUSD = 24_800;
const LT = 0.75; // liquidation threshold
const MAX_BONUS_BPS = 750; // fixed bonus a standard liquidation would take
const TARGET_HF = 1.25; // HF the rescue lands the loan at
const HF_START = 1.24;
const HF_MAYDAY_HOLD = 1.031;
/** Price (tUSD per tBTC) that gives `hf` on the original loan: HF = C · p · LT / D. */
const priceForHf = (hf: number) => (hf * DEBT_TUSD) / (COLLATERAL_TBTC * LT);
const PRICE_CRASH = priceForHf(HF_MAYDAY_HOLD);

const DEMO_AGENTS = [
  { name: 'kestrel.rescuers.softlanding.eth', account: '0.0.5101', feeBps: 52 },
  { name: 'osprey.rescuers.softlanding.eth', account: '0.0.5102', feeBps: 38 },
  { name: 'harrier.rescuers.softlanding.eth', account: '0.0.5103', feeBps: 45 },
  {
    name: 'merlin.rescuers.softlanding.eth',
    account: '0.0.5104',
    invalid: 'Commitment mismatch: the decrypted bid does not hash to its on-chain commitment',
  },
] as const;

const WINNING_FEE_BPS = Math.min(...DEMO_AGENTS.flatMap((a) => ('feeBps' in a ? [a.feeBps] : [])));
/**
 * Rescue repay r that lands the loan at TARGET_HF when the rescuer takes r · (1 + f) of collateral
 * (rescueRepay): (C·p − r·(1 + f))·LT = T·(D − r)  →  r = (T·D − C·p·LT) / (T − (1 + f)·LT).
 */
const DEMO_REPAY =
  (TARGET_HF * DEBT_TUSD - COLLATERAL_TBTC * PRICE_CRASH * LT) / (TARGET_HF - (1 + WINNING_FEE_BPS / 10_000) * LT);
/** savingsEstimate: D · MaxBonus − r · f. The bonus a fixed-bonus liquidation would take, minus the fee paid. */
const DEMO_SAVED = (DEBT_TUSD * MAX_BONUS_BPS) / 10_000 - (DEMO_REPAY * WINNING_FEE_BPS) / 10_000;
const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

const STEPS = [
  { id: 'falling', label: 'Price falls' },
  { id: 'mayday', label: 'Mayday' },
  { id: 'bids', label: 'Ciphertext lands' },
  { id: 'peek', label: 'Peek fails' },
  { id: 'zero', label: 'Zero' },
  { id: 'reveal', label: 'Reveal' },
  { id: 'winner', label: 'Winner' },
  { id: 'saved', label: 'Saved' },
] as const;

type Step = (typeof STEPS)[number]['id'];
type Phase = 'idle' | Step;

/** Deterministic bytes in the compact sealed-bid layout (version, round, then noise), as base64. */
function demoCiphertext(seed: number, round: number): string {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) & 0xff;
  };
  const bytes = new Uint8Array(327);
  bytes[0] = 0x01;
  bytes[1] = (round >>> 24) & 0xff;
  bytes[2] = (round >>> 16) & 0xff;
  bytes[3] = (round >>> 8) & 0xff;
  bytes[4] = round & 0xff;
  for (let i = 5; i < bytes.length; i += 1) bytes[i] = rand();
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Stable timeout scheduler; `clear` cancels everything scheduled so far (replay and unmount). */
function useScheduler() {
  const [scheduler] = useState(() => {
    const ids: ReturnType<typeof setTimeout>[] = [];
    return {
      at: (ms: number, fn: () => void) => {
        ids.push(setTimeout(fn, ms));
      },
      clear: () => {
        ids.forEach(clearTimeout);
        ids.length = 0;
      },
    };
  });
  return scheduler;
}

export function HeroSequenceLab() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [hf, setHf] = useState(HF_START);
  const [price, setPrice] = useState(() => priceForHf(HF_START));
  const [endTime, setEndTime] = useState<number | null>(null);
  const [roundMs, setRoundMs] = useState(ROUND_MS);
  const [drandRound, setDrandRound] = useState<number | undefined>(undefined);
  const [bids, setBids] = useState<BidView[]>([]);
  const [saidLandIt, setSaidLandIt] = useState(false);
  const [settled, setSettled] = useState(false);

  const { at, clear } = useScheduler();
  const endRef = useRef<number | null>(null);
  const zeroHandled = useRef(false);
  const peekRef = useRef<HTMLButtonElement>(null);

  const play = useCallback(() => {
    clear();
    zeroHandled.current = false;
    endRef.current = null;
    setPhase('falling');
    setHf(HF_START);
    setPrice(priceForHf(HF_START));
    setEndTime(null);
    setDrandRound(undefined);
    setBids([]);
    setSaidLandIt(false);
    setSettled(false);

    // 1. Price falls: a feed tick every 350 ms, accelerating, through the 1.05 rescue line.
    const ticks = 12;
    for (let k = 1; k <= ticks; k += 1) {
      const t = k / ticks;
      const next = HF_START - (HF_START - HF_MAYDAY_HOLD) * t * t;
      at(k * 350, () => {
        setHf(next);
        setPrice(priceForHf(next));
        if (next < 1.05) setPhase((p) => (p === 'falling' ? 'mayday' : p));
      });
    }

    // 2. Watcher opens the round; bids land as ciphertext.
    const open = ticks * 350 + 500;
    at(open, () => {
      // End exactly when drand publishes the round, so zero on the ring is the moment the beacon exists.
      const opened = Date.now();
      const round = quicknetRoundFor((opened + ROUND_MS) / 1000);
      const end = quicknetRoundTimeMs(round);
      endRef.current = end;
      setRoundMs(end - opened);
      setEndTime(end);
      setDrandRound(round);
      DEMO_AGENTS.forEach((agent, i) => {
        at([700, 1900, 3000, 3900][i] ?? 0, () => {
          setPhase((p) => (p === 'mayday' ? 'bids' : p));
          setBids((prev) => [
            ...prev,
            {
              id: `demo-${i}`,
              agentName: agent.name,
              agentAccount: agent.account,
              ciphertext: demoCiphertext(0x5eed + i * 977, round),
              hashscanUrl: `${HASHSCAN_TESTNET_URL}/topic/${DEMO_TOPIC}/message/${i + 2}`,
              sequenceNumber: i + 2,
              state: 'sealed',
            },
          ]);
        });
      });
      // 3. Someone presses Peek before zero, and tlock refuses.
      at(5200, () => {
        setPhase('peek');
        peekRef.current?.click();
      });
    });
  }, [at, clear]);

  // 4. Zero comes from the Countdown itself (requestAnimationFrame against the end time).
  const onRoundEnd = useCallback(() => {
    if (zeroHandled.current || endRef.current === null) return;
    zeroHandled.current = true;
    setPhase('zero');
    at(700, () => {
      setPhase('reveal');
      setBids((prev) =>
        prev.map((b, i): BidView => {
          const agent = DEMO_AGENTS[i];
          if (!agent) return b;
          return 'invalid' in agent
            ? { ...b, state: 'invalid', invalidReason: agent.invalid }
            : { ...b, state: 'revealed', feeBps: agent.feeBps };
        }),
      );
    });
    at(2400, () => {
      setPhase('winner');
      setBids((prev) => {
        const valid = prev.filter((b) => b.state === 'revealed' && b.feeBps !== undefined);
        const best = valid.reduce<BidView | undefined>((w, b) => (!w || (b.feeBps ?? Infinity) < (w.feeBps ?? Infinity) ? b : w), undefined);
        return prev.map((b): BidView => (b.state !== 'revealed' ? b : { ...b, state: b.id === best?.id ? 'won' : 'lost' }));
      });
    });
    at(3500, () => setSaidLandIt(true));
    at(4500, () => {
      setPhase('saved');
      setHf(TARGET_HF); // the repay lifts HF at the crashed price; the price itself does not recover
      setSettled(true);
    });
  }, [at]);

  const onPeek = useCallback(async () => {
    await sleep(420); // the time a real attempt spends fetching the beacon
    if (endRef.current === null || Date.now() < endRef.current) throw new Error(PEEK_TOO_EARLY);
  }, []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('autoplay')) at(800, play);
    return clear;
  }, [at, clear, play]);

  const activeIndex = STEPS.findIndex((s) => s.id === phase);
  const crashing = phase !== 'idle' && phase !== 'saved';

  return (
    <div className={`container ${styles.lab}`}>
      <header className={styles.banner}>
        <div className={styles.bannerText}>
          <SimulatedLabel detail="Every agent, ciphertext, link and amount on this page is a demo value. Nothing is read from or written to Hedera.">
            Demo data · design preview
          </SimulatedLabel>
          <h1 className={styles.title}>Hero sequence</h1>
          <p className={styles.lede}>
            The rescue in one take: the price falls, Mayday, sealed bids land as ciphertext, Peek fails, the round hits zero,
            every bid decrypts at once, the cheapest rescuer wins and the Saved counter rolls up.
          </p>
        </div>
        <div className={styles.controls}>
          <button type="button" className={styles.play} onClick={play}>
            <svg viewBox="0 0 12 12" aria-hidden="true" className={styles.playIcon}>
              {phase === 'idle' ? <path d="M3 1.8v8.4L10 6Z" fill="currentColor" /> : <path d="M10 6a4 4 0 1 1-1.2-2.85M10 1.8v2.6H7.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}
            </svg>
            {phase === 'idle' ? 'Play sequence' : 'Replay'}
          </button>
          <p className={styles.hint}>
            Add <code>?autoplay</code> to the URL to start on load.
          </p>
        </div>
      </header>

      <ol className={styles.steps} aria-label="Sequence">
        {STEPS.map((s, i) => (
          <li
            key={s.id}
            className={styles.step}
            data-state={activeIndex === -1 || i > activeIndex ? 'todo' : i === activeIndex ? 'now' : 'done'}
            aria-current={i === activeIndex ? 'step' : undefined}
          >
            <span className={styles.stepNum}>{String(i + 1).padStart(2, '0')}</span>
            <span className={styles.stepLabel}>{s.label}</span>
            <span className={styles.stepBar} aria-hidden="true" />
          </li>
        ))}
      </ol>

      <div className={styles.grid}>
        <div className={styles.left}>
          <div className={styles.feedStrip}>
            <span className="label">tBTC / tUSD</span>
            <span className={styles.price}>${fmt(price)}</span>
            <span className={styles.feedLabel} data-on={crashing}>
              <SimulatedLabel detail="Demo price path on this page. In the product, the owner-updated SimulatedFeed contract on Hedera testnet runs Crash_Simulation_Mode.">
                Crash simulation
              </SimulatedLabel>
            </span>
          </div>
          <Altimeter
            hf={hf}
            simulated="Simulated price"
            caption={`Demo loan · ${COLLATERAL_TBTC} tBTC collateral · ${fmt(DEBT_TUSD)} tUSD debt · LT ${LT}`}
          />
          <p className={styles.transcript} data-on={saidLandIt} aria-hidden={!saidLandIt}>
            <span className={styles.callDot} aria-hidden="true" />
            <span className="label">Borrower on the call</span>
            <span className={styles.quote}>“Land it.”</span>
          </p>
          <SavedCounter
            className={styles.saved}
            amount={DEMO_SAVED}
            settled={settled}
            estimate
            unit="tUSD"
            txUrl={`${HASHSCAN_TESTNET_URL}/transaction/0.0.5102-1764761234-000000000`}
            txId="0.0.5102@1764761234.000000000"
            caption={`A ${MAX_BONUS_BPS / 100}% fixed bonus on ${fmt(DEBT_TUSD)} tUSD debt, minus the ${WINNING_FEE_BPS} bps fee on a ${fmt(DEMO_REPAY, 2)} tUSD rescue repay that lands the loan at HF ${TARGET_HF.toFixed(2)}.`}
          />
        </div>
        <BidFeed
          className={styles.feed}
          bids={bids}
          endTime={endTime}
          roundDurationMs={roundMs}
          drandRound={drandRound}
          onPeek={onPeek}
          onRoundEnd={onRoundEnd}
          topicId={DEMO_TOPIC}
          topicUrl={`${HASHSCAN_TESTNET_URL}/topic/${DEMO_TOPIC}`}
          minSlots={4}
          peekButtonRef={peekRef}
        />
      </div>
      <p className={styles.footnote}>
        Demo values only: links open HashScan testnet but do not point at Soft Landing transactions. This page runs a round of
        about 10 seconds; live Rescue_Rounds run 30 seconds. The drand round is the real quicknet round, and the countdown
        ends at the moment drand publishes it, so its beacon link opens at zero.
      </p>
    </div>
  );
}
