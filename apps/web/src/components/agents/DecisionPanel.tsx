'use client';

/**
 * Decision panel (Requirement 25.9): every Rescuer_Agent's sealed Decision_Record for one round.
 * Before the drand round is published only ciphertext shows. At zero the browser fetches the drand
 * beacon and decrypts each record, then shows the inputs, fee or no-bid, decision source, rationale
 * and the HashScan link of the HCS message.
 */
import { useEffect, useState } from 'react';
import {
  openDecisionRecord,
  roundTimeSec,
  TooEarlyError,
  type AgentProfile,
  type DecisionRecord,
  type ReceivedMessage,
  type SealedDecisionMessage,
} from '@soft-landing/core';
import { decisionInputRows, displayName, SOURCE_LABEL } from '@/lib/agents/view';
import styles from './agents.module.css';

type Opened = { status: 'sealed' } | { status: 'open'; record: DecisionRecord } | { status: 'invalid'; error: string };

export interface DecisionPanelProps {
  roundId: string;
  drandRound: number;
  items: ReceivedMessage<SealedDecisionMessage>[];
  index: Map<string, AgentProfile>;
  /** Opens a sealed record; defaults to tlock decryption with the public drand quicknet beacon. */
  openRecord?: (m: SealedDecisionMessage) => Promise<DecisionRecord>;
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function DecisionPanel({ roundId, drandRound, items, index, openRecord = (m) => openDecisionRecord(m) }: DecisionPanelProps) {
  const now = useNow(500);
  const unlockAt = roundTimeSec(drandRound) * 1000;
  const secondsLeft = Math.max(0, Math.ceil((unlockAt - now) / 1000));
  const [opened, setOpened] = useState<Record<string, Opened>>({});

  useEffect(() => {
    if (secondsLeft > 0) return;
    let cancelled = false;
    (async () => {
      for (const it of items) {
        const key = `${it.message.agent}:${it.sequenceNumber}`;
        if (opened[key]?.status === 'open' || opened[key]?.status === 'invalid') continue;
        let next: Opened;
        try {
          next = { status: 'open', record: await openRecord(it.message) };
        } catch (e) {
          next = e instanceof TooEarlyError ? { status: 'sealed' } : { status: 'invalid', error: (e as Error).message };
        }
        if (!cancelled) setOpened((o) => ({ ...o, [key]: next }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // Re-run when the countdown reaches zero or new decisions arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft === 0, items.length]);

  return (
    <section className={styles.panel} aria-labelledby={`decisions-${roundId}`}>
      <header className={styles.panelHead}>
        <div>
          <p className="label">Decision audit · Round {roundId}</p>
          <h3 id={`decisions-${roundId}`} className={styles.panelTitle}>
            Why each agent bid what it bid
          </h3>
        </div>
        <p className={styles.unlock} aria-live="polite">
          {secondsLeft > 0 ? (
            <>
              <span className={`tnum ${styles.unlockValue}`}>{secondsLeft}s</span> until drand round{' '}
              <span className="tnum">{drandRound}</span> unlocks
            </>
          ) : (
            <>Unlocked by drand round <span className="tnum">{drandRound}</span></>
          )}
        </p>
      </header>

      <ul className={styles.decisionList}>
        {items.map((it) => {
          const key = `${it.message.agent}:${it.sequenceNumber}`;
          const o: Opened = secondsLeft > 0 ? { status: 'sealed' } : (opened[key] ?? { status: 'sealed' });
          const name = displayName(it.message.agent, index);
          return (
            <li key={key} className={styles.decision} data-state={o.status}>
              <div className={styles.decisionHead}>
                <span className={styles.agentName}>{name}</span>
                <a className={styles.link} href={it.hashscanUrl} target="_blank" rel="noreferrer">
                  HCS #{it.sequenceNumber} on HashScan
                </a>
              </div>
              {o.status === 'sealed' && (
                <p className={styles.cipher} aria-label="Sealed Decision_Record ciphertext">
                  {it.message.ct.replace(/\s+/g, '').slice(0, 64)}…
                </p>
              )}
              {o.status === 'invalid' && <p className={styles.invalid}>Invalid record: {o.error}</p>}
              {o.status === 'open' && (
                <div className={styles.opened}>
                  <p className={styles.verdict}>
                    {o.record.decision === 'bid' ? (
                      <>
                        Bid <span className={`tnum ${styles.fee}`}>{o.record.feeBps} bps</span>
                      </>
                    ) : (
                      <span className={styles.noBid}>No bid</span>
                    )}
                    <span className={styles.source} data-source={o.record.source}>
                      {SOURCE_LABEL[o.record.source]}
                    </span>
                  </p>
                  <p className={styles.rationale}>“{o.record.rationale}”</p>
                  <dl className={styles.inputs}>
                    {decisionInputRows(o.record).map((r) => (
                      <div key={r.label}>
                        <dt className="label">{r.label}</dt>
                        <dd className="tnum">{r.value}</dd>
                      </div>
                    ))}
                    {o.record.model && (
                      <div>
                        <dt className="label">Model · cost</dt>
                        <dd className="tnum">
                          {o.record.model} · ${((o.record.tokenCost?.costUsdMicros ?? 0) / 1e6).toFixed(4)}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
