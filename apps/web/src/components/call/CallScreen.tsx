'use client';

/**
 * Call_Screen (Requirements 9, 10, 11): the Mayday rings like a native
 * incoming call from "your agent", the Borrower answers, and the
 * conversation runs by voice or text.
 *
 * Data and side effects are injected:
 * - `maydaySource` (or `incoming`): Maydays from the Bid_Topic.
 * - `snapshot` / `readSnapshot`: live loan data, pushed and read on demand.
 * - `executor`: carries out confirmed, mandate-checked commands.
 * - `phraser`: LLM phrasing (defaults to /api/llm with template fallback).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CrashSimulationBanner } from '@/components/CrashSimulationBanner';
import { SimulatedLabel } from '@/components/SimulatedLabel';
import { formatBps, formatHf, formatToken, secondsLeft } from '@/lib/voice/format';
import { createLlmPhraser, type Phraser } from '@/lib/voice/phrase';
import { getCallAlerts } from '@/lib/voice/ring';
import type { CallEffect, CallExecutor, IncomingCall, LoanSnapshot, MaydaySource } from '@/lib/voice/types';
import { LevelMeter } from './LevelMeter';
import { useMayday } from './useMayday';
import {
  AlertIcon,
  CheckIcon,
  ExternalIcon,
  KeyboardIcon,
  LockIcon,
  MicIcon,
  MicOffIcon,
  PhoneDownIcon,
  PhoneIcon,
  SendIcon,
} from './icons';
import { useVoiceCall, type TranscriptEntry, type VoiceCall } from './useVoiceCall';
import styles from './CallScreen.module.css';

export type CallPhase = 'idle' | 'ringing' | 'active' | 'declined' | 'ended';

export interface CallScreenProps {
  /**
   * Mayday stream for the Borrower's loan (the HCS mirror-node poller in the
   * cockpit). Each new message `id` rings the phone on arrival (Req 9.1).
   * Takes precedence over `incoming`.
   */
  maydaySource?: MaydaySource | null;
  /** Latest Mayday, for callers that already hold it. A new `id` rings the phone. */
  incoming?: IncomingCall | null;
  /** Latest live loan data, pushed by the data hooks (display and winner announcement). */
  snapshot: LoanSnapshot | null;
  /** Reads loan data at the time of a question (Req 10.6). Defaults to the latest `snapshot`. */
  readSnapshot?: () => Promise<LoanSnapshot>;
  /** Carries out `execute` and `walletSign` effects. */
  executor: CallExecutor;
  /** LLM phrasing. Defaults to POST /api/llm with the template as fallback. */
  phraser?: Phraser;
  /** Clock in ms, injectable for demos and tests. Defaults to Date.now. */
  now?: () => number;
  /** Every non-`none` effect, before it runs (for logs). */
  onEffect?: (effect: CallEffect) => void;
  onPhaseChange?: (phase: CallPhase) => void;
}

const defaultNow = () => Date.now();

function useClock(enabled: boolean, now: () => number, intervalMs = 250): number {
  const [t, setT] = useState(() => now());
  useEffect(() => {
    if (!enabled) return;
    const first = setTimeout(() => setT(now()), 0);
    const id = setInterval(() => setT(now()), intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [enabled, now, intervalMs]);
  return t;
}

function mmss(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function roundStatus(s: LoanSnapshot | null, nowMs: number): { label: string; tone: 'sealed' | 'open' | 'win' | 'idle' } {
  const r = s?.round;
  if (!r || r.phase === 'none' || r.phase === 'closed') return { label: 'No open round', tone: 'idle' };
  if (r.phase === 'bidding') {
    const left = secondsLeft(r.endTime, nowMs);
    if (left > 0) return { label: `${r.sealedCount} sealed · ${left}s`, tone: 'sealed' };
    return { label: 'Decrypting bids', tone: 'open' };
  }
  if (r.phase === 'revealing') return { label: 'Revealing bids', tone: 'open' };
  if (s?.winner) return { label: `${s.winner.agentName} · ${formatBps(s.winner.feeBps)}%`, tone: 'win' };
  return { label: 'No valid bid', tone: 'idle' };
}

export function CallScreen({
  maydaySource = null,
  incoming: incomingProp = null,
  snapshot,
  readSnapshot,
  executor,
  phraser,
  now = defaultNow,
  onEffect,
  onPhaseChange,
}: CallScreenProps) {
  const subscribed = useMayday(maydaySource, now);
  const incoming = maydaySource ? subscribed : incomingProp;
  const phrase = useMemo(() => phraser ?? createLlmPhraser(), [phraser]);
  const voice = useVoiceCall({ snapshot, readSnapshot, executor, phraser: phrase, now, onEffect });
  const [phase, setPhase] = useState<CallPhase>('idle');
  const [missed, setMissed] = useState(false);
  const [answeredAt, setAnsweredAt] = useState(0);
  const lastCallId = useRef<string | null>(null);
  const phaseRef = useRef<CallPhase>('idle');
  const clock = useClock(phase !== 'idle', now);

  const go = useCallback(
    (next: CallPhase) => {
      phaseRef.current = next;
      setPhase(next);
      onPhaseChange?.(next);
    },
    [onPhaseChange],
  );

  // A new Mayday rings; a cleared Mayday hides the call unless it is in progress.
  const incomingId = incoming?.id ?? null;
  useEffect(() => {
    if (incomingId === null) {
      if (phaseRef.current !== 'active' && phaseRef.current !== 'idle') {
        getCallAlerts().stopRinging();
        go('idle');
      }
      return;
    }
    if (incomingId === lastCallId.current) return;
    lastCallId.current = incomingId;
    if (phaseRef.current === 'active') return;
    setMissed(false);
    go('ringing');
    getCallAlerts().startRinging();
  }, [incomingId, go]);

  // Unanswered: stop after the ring limit and leave a call-back pill.
  useEffect(() => {
    if (phase !== 'ringing') return;
    const id = setTimeout(() => {
      getCallAlerts().stopRinging();
      setMissed(true);
      go('declined');
    }, 45_000);
    return () => clearTimeout(id);
  }, [phase, go]);

  // Lock page scroll while the call covers the screen.
  const covering = phase === 'ringing' || phase === 'active';
  useEffect(() => {
    if (!covering) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [covering]);

  useEffect(() => () => getCallAlerts().stopRinging(), []);

  // Called from the tap itself: audio unlock and recognition start need the gesture.
  const answer = () => {
    getCallAlerts().stopRinging();
    setMissed(false);
    setAnsweredAt(now());
    go('active');
    voice.start();
  };
  const decline = () => {
    getCallAlerts().stopRinging();
    go('declined');
  };
  const hangUp = () => {
    voice.end();
    go('ended');
  };

  if (phase === 'idle') return null;
  if (phase === 'declined' || phase === 'ended') {
    return <ResumePill missed={missed} incoming={incoming} snapshot={snapshot} nowMs={clock} onResume={answer} />;
  }
  if (phase === 'ringing') {
    return <Incoming incoming={incoming} snapshot={snapshot} nowMs={clock} onAccept={answer} onDecline={decline} />;
  }
  return <InCall voice={voice} snapshot={snapshot} nowMs={clock} answeredAt={answeredAt} onHangUp={hangUp} />;
}

// ---------------------------------------------------------------------------
// Incoming call
// ---------------------------------------------------------------------------

interface IncomingProps {
  incoming: IncomingCall | null;
  snapshot: LoanSnapshot | null;
  nowMs: number;
  onAccept(): void;
  onDecline(): void;
}

function Incoming({ incoming, snapshot, nowMs, onAccept, onDecline }: IncomingProps) {
  const acceptRef = useRef<HTMLButtonElement>(null);
  const endTime = snapshot?.round?.endTime ?? incoming?.endTime ?? 0;
  const left = secondsLeft(endTime, nowMs);
  const total = 30;
  const progress = Math.max(0, Math.min(1, left / total));

  useEffect(() => {
    acceptRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDecline();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDecline]);

  return (
    <div className={styles.screen} data-view="incoming" role="dialog" aria-modal="true" aria-labelledby="call-caller" aria-describedby="call-reason">
      <div className={styles.aura} aria-hidden="true" />
      <div className={styles.incoming}>
        <header className={styles.incomingTop}>
          <p className={styles.kicker}>
            <span className={styles.liveDot} aria-hidden="true" />
            Incoming call
          </p>
          <p className={styles.network}>Soft Landing · Hedera testnet</p>
        </header>

        <div className={styles.caller}>
          <div className={styles.avatarWrap} aria-hidden="true">
            <span className={styles.ripple} />
            <span className={styles.ripple} style={{ animationDelay: '0.7s' }} />
            <span className={styles.ripple} style={{ animationDelay: '1.4s' }} />
            <div className={styles.avatar}>
              <AgentGlyph />
            </div>
          </div>
          <h2 id="call-caller" className={styles.callerName}>
            your agent
          </h2>
          <p id="call-reason" className={styles.callerReason}>
            Mayday{incoming?.loanId ? ` · Loan #${incoming.loanId}` : ''} · rescue round open
          </p>
        </div>

        <dl className={styles.vitals}>
          <div className={styles.vital} data-tone="danger">
            <dt className="label">Health factor</dt>
            <dd className={`${styles.vitalValue} tnum`}>{snapshot ? formatHf(snapshot.hf) : '–'}</dd>
            {snapshot?.priceSimulated ? <SimulatedLabel className={styles.vitalTag} /> : null}
            {snapshot?.crashSimulation ? <CrashSimulationBanner active variant="inline" className={styles.vitalTag} /> : null}
          </div>
          <div className={styles.vital}>
            <dt className="label">Round closes in</dt>
            <dd className={`${styles.vitalValue} tnum`}>
              {left}
              <span className={styles.unit}>s</span>
            </dd>
            <span className={styles.timebar} aria-hidden="true">
              <span style={{ transform: `scaleX(${progress})` }} />
            </span>
          </div>
        </dl>

        <div className={styles.answerRow}>
          <div className={styles.answerCol}>
            <button type="button" className={styles.round} data-variant="decline" onClick={onDecline} aria-label="Decline call">
              <PhoneDownIcon width={30} height={30} />
            </button>
            <span className={styles.answerLabel}>Decline</span>
          </div>
          <div className={styles.answerCol}>
            <button
              ref={acceptRef}
              type="button"
              className={styles.round}
              data-variant="accept"
              onClick={onAccept}
              aria-label="Accept call from your agent"
            >
              <PhoneIcon width={30} height={30} className={styles.wiggle} />
            </button>
            <span className={styles.answerLabel}>Accept</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function AgentGlyph() {
  return (
    <svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true">
      <defs>
        <linearGradient id="call-glyph" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffb224" />
          <stop offset="0.55" stopColor="#ff4b2b" />
          <stop offset="1" stopColor="#39e1c6" />
        </linearGradient>
      </defs>
      <path d="M10 16c9 0 13 6 17 16s9 15 27 15" fill="none" stroke="url(#call-glyph)" strokeWidth="5" strokeLinecap="round" />
      <path d="M10 54h44" stroke="rgba(233,238,244,0.35)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="4 5" />
      <circle cx="54" cy="47" r="4.5" fill="#39e1c6" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// In call
// ---------------------------------------------------------------------------

const ASK_RISK = 'Why is my loan in danger?';
const ASK_BIDS = 'What are the bids?';
const ASK_NOTHING = 'What if I do nothing?';

function suggestions(voice: VoiceCall, s: LoanSnapshot | null): { text: string; primary?: boolean }[] {
  if (voice.pending) return [{ text: 'Confirm', primary: true }, { text: 'Cancel' }];
  if (s?.round?.phase === 'consent' && s.winner) {
    return [{ text: 'Land it', primary: true }, { text: ASK_RISK }, { text: ASK_NOTHING }];
  }
  return [{ text: ASK_RISK }, { text: ASK_BIDS }, { text: ASK_NOTHING }, { text: 'Add 0.25 tBTC' }];
}

interface InCallProps {
  voice: VoiceCall;
  snapshot: LoanSnapshot | null;
  nowMs: number;
  answeredAt: number;
  onHangUp(): void;
}

function InCall({ voice, snapshot, nowMs, answeredAt, onHangUp }: InCallProps) {
  const [keyboard, setKeyboard] = useState(false);
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const textMode = !voice.recognitionSupported || Boolean(voice.micError);
  const showInput = textMode || keyboard;
  const round = roundStatus(snapshot, nowMs);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [voice.transcript.length, voice.interim, voice.walletRequest]);

  const status = voice.muted
    ? 'Muted'
    : voice.agentSpeaking
      ? 'Speaking'
      : voice.thinking
        ? 'Thinking'
        : textMode
          ? 'Text mode'
          : voice.listening
            ? 'Listening'
            : 'Connecting';
  const mode = voice.agentSpeaking ? 'agent' : voice.listening && !voice.muted ? 'user' : 'idle';

  const send = (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    voice.submitText(text);
    setDraft('');
    inputRef.current?.focus();
  };

  return (
    <div className={styles.screen} data-view="call" role="dialog" aria-modal="true" aria-labelledby="call-title">
      <div className={styles.aura} data-calm="true" aria-hidden="true" />
      <div className={styles.call}>
        <header className={styles.callTop}>
          <div className={styles.callId}>
            <span className={styles.miniAvatar} aria-hidden="true">
              <AgentGlyph />
            </span>
            <div>
              <h2 id="call-title" className={styles.callName}>
                your agent
              </h2>
              <p className={styles.callMeta}>
                <span className="tnum">{mmss(nowMs - answeredAt)}</span>
                <span aria-hidden="true">·</span>
                <span className={styles.callStatus} data-status={status.toLowerCase()} aria-live="polite">
                  {status}
                </span>
              </p>
            </div>
          </div>
          <div className={styles.chips}>
            <span className={styles.chip} data-tone="danger">
              <span className="label">HF</span>
              <span className="tnum">{snapshot ? formatHf(snapshot.hf) : '–'}</span>
            </span>
            <span className={styles.chip} data-tone={round.tone}>
              {round.tone === 'sealed' ? <LockIcon width={13} height={13} /> : null}
              <span className="tnum">{round.label}</span>
            </span>
            {snapshot?.priceSimulated ? <SimulatedLabel /> : null}
            {snapshot?.crashSimulation ? <CrashSimulationBanner active variant="inline" /> : null}
          </div>
        </header>

        <button
          type="button"
          className={styles.stage}
          onClick={voice.agentSpeaking ? voice.interrupt : undefined}
          aria-label={voice.agentSpeaking ? 'Interrupt the agent' : 'Voice activity'}
          tabIndex={voice.agentSpeaking ? 0 : -1}
        >
          <LevelMeter levels={voice.levels} mode={mode} />
          <span className={styles.stageHint}>
            {voice.agentSpeaking ? 'Tap to interrupt' : voice.muted ? 'Microphone off' : textMode ? 'Type or tap a question' : 'Just talk'}
          </span>
        </button>

        <ol ref={listRef} className={styles.transcript} aria-live="polite" aria-label="Call transcript">
          {voice.transcript.map((entry) => (
            <TranscriptItem key={entry.id} entry={entry} />
          ))}
          {voice.walletRequest ? (
            <li className={styles.wallet}>
              <p className={styles.walletTitle}>
                <LockIcon width={16} height={16} /> Wallet signature needed
              </p>
              <p className={styles.walletBody}>
                {voice.walletRequest.effect.intent.type === 'add_collateral' && voice.walletRequest.effect.amountWei !== null
                  ? `${formatToken(voice.walletRequest.effect.amountWei)} tBTC is over the ${formatToken(voice.walletRequest.effect.limitWei)} tBTC ${
                      voice.walletRequest.effect.reason === 'over_per_command' ? 'voice limit per command' : 'left in your top-up reserve'
                    }. Sign it yourself in your wallet.`
                  : 'This needs your own wallet signature.'}
              </p>
              <div className={styles.walletActions}>
                <button type="button" className={styles.walletSign} onClick={() => void voice.signWallet()} disabled={voice.walletRequest.status === 'signing'}>
                  {voice.walletRequest.status === 'signing' ? 'Waiting for wallet…' : 'Sign in wallet'}
                </button>
                <button type="button" className={styles.walletSkip} onClick={voice.dismissWallet} disabled={voice.walletRequest.status === 'signing'}>
                  Not now
                </button>
              </div>
            </li>
          ) : null}
          {voice.interim ? (
            <li className={styles.bubble} data-who="you" data-interim="true">
              {voice.interim}
            </li>
          ) : null}
          {voice.thinking ? (
            <li className={styles.bubble} data-who="agent" data-typing="true" aria-label="Agent is thinking">
              <span />
              <span />
              <span />
            </li>
          ) : null}
        </ol>

        <div className={styles.dock}>
          {voice.micError ? <p className={styles.micError}>{voice.micError}</p> : null}
          {!voice.recognitionSupported ? (
            <p className={styles.micError}>Voice input isn&apos;t available in this browser. Type, or tap a question.</p>
          ) : null}
          <div className={styles.suggest} role="group" aria-label="Quick replies">
            {suggestions(voice, snapshot).map((s) => (
              <button key={s.text} type="button" className={styles.suggestChip} data-primary={s.primary ? 'true' : undefined} onClick={() => voice.submitText(s.text)}>
                {s.text}
              </button>
            ))}
          </div>
          {showInput ? (
            <form className={styles.form} onSubmit={send}>
              <label htmlFor="call-text" className="visually-hidden">
                Message your agent
              </label>
              <input
                id="call-text"
                ref={inputRef}
                className={styles.input}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Ask: what are the bids?"
                autoComplete="off"
                enterKeyHint="send"
                maxLength={300}
                autoFocus={keyboard}
              />
              <button type="submit" className={styles.send} aria-label="Send" disabled={!draft.trim()}>
                <SendIcon width={18} height={18} />
              </button>
            </form>
          ) : null}
          <div className={styles.controls}>
            <div className={styles.controlCol}>
              <button
                type="button"
                className={styles.control}
                aria-pressed={voice.muted}
                onClick={voice.toggleMute}
                disabled={!voice.recognitionSupported}
                aria-label={voice.muted ? 'Unmute microphone' : 'Mute microphone'}
              >
                {voice.muted ? <MicOffIcon /> : <MicIcon />}
              </button>
              <span className={styles.controlLabel}>{voice.muted ? 'Unmute' : 'Mute'}</span>
            </div>
            <div className={styles.controlCol}>
              <button type="button" className={styles.round} data-variant="decline" data-size="md" onClick={onHangUp} aria-label="End call">
                <PhoneDownIcon width={28} height={28} />
              </button>
              <span className={styles.controlLabel}>End</span>
            </div>
            <div className={styles.controlCol}>
              <button
                type="button"
                className={styles.control}
                aria-pressed={showInput}
                onClick={() => setKeyboard((k) => !k)}
                disabled={textMode}
                aria-label={showInput ? 'Hide keyboard' : 'Type instead'}
              >
                <KeyboardIcon />
              </button>
              <span className={styles.controlLabel}>Keyboard</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function TranscriptItem({ entry }: { entry: TranscriptEntry }) {
  if (entry.kind === 'confirmation') {
    return (
      <li className={styles.result} data-tone="ok">
        <p className={styles.resultHead}>
          <span className={styles.resultIcon}>
            <CheckIcon width={16} height={16} />
          </span>
          {entry.simulated ? 'Confirmed' : 'Confirmed on chain'}
          {entry.simulated ? <SimulatedLabel detail="Design preview: the demo executor did not send a transaction.">Demo · not on chain</SimulatedLabel> : null}
        </p>
        <p className={styles.resultText}>{entry.text}</p>
        {entry.link ? (
          <a className={styles.hashscan} href={entry.link.href} target="_blank" rel="noopener noreferrer">
            {entry.link.label}
            <ExternalIcon width={14} height={14} />
          </a>
        ) : null}
      </li>
    );
  }
  if (entry.kind === 'error') {
    return (
      <li className={styles.result} data-tone="fail" role="alert">
        <p className={styles.resultHead}>
          <span className={styles.resultIcon}>
            <AlertIcon width={16} height={16} />
          </span>
          Failed
          {entry.simulated ? <SimulatedLabel detail="Design preview: the demo executor did not send a transaction.">Demo</SimulatedLabel> : null}
        </p>
        <p className={styles.resultText}>{entry.text}</p>
      </li>
    );
  }
  return (
    <li className={styles.bubble} data-who={entry.who} data-kind={entry.kind}>
      {entry.kind === 'readback' ? <span className={styles.readbackTag}>Read-back · say confirm</span> : null}
      {entry.text}
      {entry.who === 'you' && entry.via === 'text' ? <span className={styles.via}>typed</span> : null}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Resume pill (Req 9.5)
// ---------------------------------------------------------------------------

interface ResumePillProps {
  missed: boolean;
  incoming: IncomingCall | null;
  snapshot: LoanSnapshot | null;
  nowMs: number;
  onResume(): void;
}

function ResumePill({ missed, incoming, snapshot, nowMs, onResume }: ResumePillProps) {
  const endTime = snapshot?.round?.endTime ?? incoming?.endTime ?? 0;
  const left = secondsLeft(endTime, nowMs);
  const round = roundStatus(snapshot, nowMs);
  return (
    <div className={styles.pillDock}>
      <button type="button" className={styles.resume} onClick={onResume}>
        <span className={styles.resumeIcon} aria-hidden="true">
          <PhoneIcon width={18} height={18} />
        </span>
        <span className={styles.resumeText}>
          <span className={styles.resumeTitle}>{missed ? 'Missed call · call back' : 'Resume call'}</span>
          <span className={`${styles.resumeMeta} tnum`}>
            {snapshot ? `HF ${formatHf(snapshot.hf)} · ` : ''}
            {round.tone === 'sealed' ? `${left}s left in round` : round.label}
          </span>
        </span>
      </button>
    </div>
  );
}
