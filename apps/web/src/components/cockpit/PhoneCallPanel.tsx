'use client';

/**
 * Live phone call panel (Requirement 27.17, 27.18): the call the Phone_Agent is having with the
 * Borrower's real phone, as a transcript. Every line comes from a Call_Event on the Call_Topic
 * (HCS), or a few seconds earlier from the phone service's live stream; actions link to their
 * HashScan transaction and every line to its HCS message.
 */
import { useEffect, useRef, useState } from 'react';
import { PhoneIcon } from '@/components/call/icons';
import { formatDuration, txLink, type CallStatus, type CallView, type FeedItem } from '@/lib/phone/callFeed';
import styles from './PhoneCallPanel.module.css';

export const RECORDING_LABEL = 'Recorded with Twilio call recording';

const STATUS_TEXT: Record<CallStatus, string> = {
  dialing: 'Calling…',
  ringing: 'Ringing',
  live: 'On the call',
  ended: 'Call ended',
};

const INTENT_TEXT: Record<string, string> = {
  ask_risk: 'question: risk',
  ask_do_nothing: 'question: do nothing',
  ask_bids: 'question: bids',
  add_collateral: 'command: top up',
  land_it: 'command: land it',
  confirm: 'confirm',
  cancel: 'cancel',
  unknown: 'open question',
};

interface Props {
  call: CallView | null;
  sources: string[];
  error: string | null;
  callTopicId: string | null;
  /** True when this browser's loan has the Phone_Agent as delegate. */
  phoneLoan: boolean;
}

function Row({ item }: { item: FeedItem }) {
  const m = item.message;
  const hcs = item.hcsUrl ? (
    <a className={styles.hcs} href={item.hcsUrl} target="_blank" rel="noopener noreferrer" aria-label="This line on HashScan (HCS message)">
      HCS ↗
    </a>
  ) : null;
  if (m.event === 'heard') {
    return (
      <li className={styles.line} data-who="borrower">
        <span className={styles.who}>Borrower</span>
        <p className={styles.text}>
          {m.text}
          {m.intent ? <span className={styles.intent}>{INTENT_TEXT[m.intent] ?? m.intent}</span> : null}
        </p>
        {hcs}
      </li>
    );
  }
  if (m.event === 'said') {
    return (
      <li className={styles.line} data-who="agent">
        <span className={styles.who}>Agent</span>
        <p className={styles.text}>{m.text}</p>
        {hcs}
      </li>
    );
  }
  if (m.event === 'action' || m.event === 'refused') {
    const url = m.txId ? txLink(m.txId) : null;
    return (
      <li className={styles.event} data-tone={m.event === 'action' ? 'ok' : 'warn'}>
        <p>
          {m.event === 'refused' ? <strong>Refused </strong> : null}{m.text}{' '}
          {url ? (
            <a href={url} target="_blank" rel="noopener noreferrer">
              View on HashScan ↗
            </a>
          ) : null}
        </p>
        {hcs}
      </li>
    );
  }
  return (
    <li className={styles.event} data-tone={m.event === 'error' ? 'warn' : 'info'}>
      <p>{m.text}</p>
      {hcs}
    </li>
  );
}

export function PhoneCallPanel({ call, sources, error, callTopicId, phoneLoan }: Props) {
  const list = useRef<HTMLOListElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const live = call?.status === 'live' || call?.status === 'ringing' || call?.status === 'dialing';

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);

  const count = call?.items.length ?? 0;
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  const duration = call ? formatDuration((live ? Math.max(now, call.lastAt) : call.lastAt) - call.startedAt) : null;

  return (
    <section className={styles.panel} aria-labelledby="phone-call-title" data-status={call?.status ?? 'idle'}>
      <header className={styles.head}>
        <span className={styles.icon} aria-hidden="true">
          <PhoneIcon width={18} height={18} />
        </span>
        <div className={styles.titles}>
          <h3 id="phone-call-title" className={styles.title}>
            Phone call
          </h3>
          <p className={styles.sub}>Twilio ConversationRelay · {call ? (call.dir === 'outbound' ? 'agent called the borrower' : 'borrower called in') : 'real phone, real voice'}</p>
        </div>
        <span className={styles.status} role="status">
          {call ? (
            <>
              <span className={styles.dot} aria-hidden="true" />
              {STATUS_TEXT[call.status]}
              {duration ? <span className={styles.time}>{duration}</span> : null}
            </>
          ) : (
            'Waiting'
          )}
        </span>
      </header>

      {call ? (
        <ol ref={list} className={styles.transcript} aria-live="polite" aria-relevant="additions">
          {call.items.map((i) => (
            <Row key={`${i.message.callId}:${i.message.seq}`} item={i} />
          ))}
        </ol>
      ) : (
        <p className={styles.empty}>
          {phoneLoan
            ? 'Crash this loan and your agent rings your phone. The live transcript lands here, and every line is posted to HCS.'
            : 'When a rescue round opens on a phone loan, the agent rings the borrower’s real phone. The transcript appears here live.'}
        </p>
      )}

      <footer className={styles.foot}>
        <span className={styles.badge} data-on={call?.recording ? 'true' : 'false'}>
          {RECORDING_LABEL}
          {call?.recording ? ` · ${call.recording.sid}` : call && call.dir === 'outbound' ? ' · recording…' : ''}
        </span>
        {callTopicId ? (
          <a href={`https://hashscan.io/testnet/topic/${callTopicId}`} target="_blank" rel="noopener noreferrer">
            Call_Topic {callTopicId} ↗
          </a>
        ) : null}
        <span className={styles.sources}>{sources.length ? `Source: ${sources.join(' + ')}` : 'No call source configured'}</span>
        {error ? <span className={styles.err}>Mirror node delayed: {error}</span> : null}
      </footer>
    </section>
  );
}
