'use client';

/**
 * Plays a recorded Judge_Mode run (Req 13.4) with the same instruments as the live cockpit.
 * Labelled "Recorded replay" throughout (Req 21.1). Every link is the real HashScan testnet link
 * captured during the run.
 */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { SimulatedLabel } from '@/components/SimulatedLabel';
import { Altimeter, BidFeed, SavedCounter } from '@/components/instruments';
import { HASHSCAN_TESTNET_URL } from '@/lib/chain';
import { durationMs, frameAt, parseRecording, type Recording } from '@/lib/replay/recording';
import { MarketStrip, marketLabels } from './MarketStrip';
import styles from './Cockpit.module.css';

export const REPLAY_LABEL = 'Recorded replay';
const REPLAY_URL = '/replays/judge-run.json';

type LoadState = { status: 'loading' } | { status: 'missing' } | { status: 'ready'; rec: Recording };

export function ReplayPlayer() {
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(REPLAY_URL, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: unknown) => {
        if (cancelled) return;
        const rec = parseRecording(data);
        setLoad(rec ? { status: 'ready', rec } : { status: 'missing' });
      })
      .catch(() => !cancelled && setLoad({ status: 'missing' }));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (startedAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [startedAt]);

  const play = useCallback(() => {
    const t = Date.now();
    setStartedAt(t);
    setNow(t);
  }, []);

  const header = (
    <header className={styles.head}>
      <SimulatedLabel detail="A capture of a real Judge_Mode run on Hedera testnet, played back in your browser. Nothing here is live.">
        {REPLAY_LABEL}
      </SimulatedLabel>
      <h1 className={styles.title}>A judge-mode rescue, recorded on Hedera testnet</h1>
    </header>
  );

  if (load.status !== 'ready') {
    return (
      <section className={styles.cockpit}>
        {header}
        <p className={styles.lede}>
          {load.status === 'loading'
            ? 'Loading the recording…'
            : 'No recording has been published yet. A run is recorded from the live cockpit and committed to public/replays/judge-run.json.'}
        </p>
        <div className={styles.links}>
          <Link className={styles.secondary} href="/#cockpit">
            Try the live cockpit
          </Link>
          <Link className={styles.ghost} href="/lab/instruments">
            Design demo (demo data)
          </Link>
        </div>
      </section>
    );
  }

  const rec = load.rec;
  const total = durationMs(rec);
  const elapsed = startedAt === null ? 0 : Math.min(total, now - startedAt);
  const frame = frameAt(rec, elapsed)!;
  const done = startedAt !== null && elapsed >= total;
  // Map the recorded round end onto this playback's clock so the countdown runs as it did.
  const endTime = frame.endT === null || startedAt === null ? null : startedAt + frame.endT;

  return (
    <section className={styles.cockpit}>
      {header}
      <p className={styles.lede}>
        Loan #{rec.loanId}, recorded {new Date(rec.recordedAt).toUTCString()}. Bid_Topic{' '}
        <a href={`${HASHSCAN_TESTNET_URL}/topic/${rec.bidTopicId}`} target="_blank" rel="noopener noreferrer">
          {rec.bidTopicId}
        </a>
        .
      </p>
      <div className={styles.replayBar}>
        <button type="button" className={styles.primary} onClick={play}>
          {startedAt === null ? 'Play recording' : done ? 'Replay' : 'Restart'}
        </button>
        <span className={styles.progress} aria-hidden="true">
          <span style={{ transform: `scaleX(${total ? elapsed / total : 0})` }} />
        </span>
        <span className="tnum label">
          {Math.floor(elapsed / 1000)}s / {Math.ceil(total / 1000)}s
        </span>
      </div>
      <div className={styles.grid}>
        <div className={styles.left}>
          <MarketStrip price={BigInt(Math.round(frame.price * 1e6)) * 10n ** 12n} labels={marketLabels({ priceSimulated: frame.simulated, crashActive: frame.crash })} />
          <Altimeter hf={frame.hf} simulated={frame.simulated ? true : undefined} caption={`${REPLAY_LABEL} · round ${rec.roundId ?? '–'}`} />
          <SavedCounter
            amount={rec.settlement?.savedTusd ?? 0}
            settled={done && rec.settlement !== null}
            estimate
            prefix=""
            unit="tUSD"
            txUrl={rec.settlement?.url}
            txId={rec.settlement?.txHash}
          />
        </div>
        <BidFeed
          className={styles.feed}
          bids={frame.bids}
          endTime={endTime}
          drandRound={rec.drandRound ?? undefined}
          onPeek={async () => {
            if (endTime === null || Date.now() < endTime) throw new Error('Too early: drand round not yet published');
          }}
          topicId={rec.bidTopicId}
          topicUrl={`${HASHSCAN_TESTNET_URL}/topic/${rec.bidTopicId}`}
          minSlots={3}
        />
      </div>
    </section>
  );
}
