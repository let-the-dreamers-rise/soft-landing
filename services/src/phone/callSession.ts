/**
 * One live phone call over Twilio ConversationRelay (Requirement 27.4 to 27.9, 27.16).
 *
 * Twilio turns the Borrower's speech into `prompt` messages and speaks our `text` messages. Each
 * prompt is handled in order under a lock: read the loan fresh from Hedera testnet, run the shared
 * conversation state machine (phoneTurn), let the Phone_Brain word open questions, speak, and
 * carry out at most one effect through the live executor. While the call is up, the loan is
 * polled so the agent can say when a round opens, when bids land and who won.
 *
 * Safety is the Call_Screen's: only the Intent_Parser and the Mandate_Guard (inside `step`) decide
 * whether anything executes, and the pool checks the mandate again on chain. A confirm is never
 * judged on stale data: if the fresh read fails, the pending command is cancelled.
 */
import { formatAmount } from '@soft-landing/core';
import { formatToken } from '@soft-landing/core/voice/format';
import { bidsReply, doNothingReply, riskReply } from '@soft-landing/core/voice/templates';
import type { CallEffect, CallExecutor, ExecutionResult, LoanSnapshot, SpeechLine } from '@soft-landing/core/voice/types';
import type { Brain } from './brain.js';
import type { CallLog } from './callLog.js';
import { maskPhone } from './config.js';
import {
  EMPTY_TRACKER,
  initialPhoneState,
  isGoodbye,
  phoneOpening,
  phoneResult,
  phoneUpdate,
  phoneUtterance,
  roundNotices,
  speakable,
  type PhoneState,
  type RoundTracker,
} from './phoneTurn.js';
import { endMessage, parseRelayMessage, textMessage, type RelayIn, type RelayOut } from './relayProtocol.js';
import { shouldPhraseOnPhone } from './phrasing.js';
import { NO_LOAN } from './twiml.js';

export interface SessionDeps {
  readSnapshot(loanId: string): Promise<LoanSnapshot>;
  executor(loanId: string): CallExecutor;
  brain: Brain;
  log: CallLog;
  send(msg: RelayOut): void;
  /** Loan for calls whose TwiML carried none (inbound before any trigger). */
  defaultLoanId(): string | null;
  /** Told about every call that connects, so the server can track the active call. */
  onConnected?(info: { callSid: string; loanId: string; direction: 'outbound' | 'inbound' }): void;
  onEnded?(info: { callSid: string; loanId: string | null }): void;
  now?: () => number;
  /** Loan polling interval during the call. Default 1500 ms. */
  pollMs?: number;
  /** Budget for a fresh loan read before using the last one (questions only). Default 1500 ms. */
  readTimeoutMs?: number;
  /** Minimum gap between "sealed bids landed" notices. Default 5000 ms. */
  sealedNoticeGapMs?: number;
  /** Time for the goodbye to play before the session ends. Default 4000 ms. */
  goodbyeDelayMs?: number;
  /**
   * Phone carriers with no screen: after a confirmed transaction, say the end of its hash and
   * log the full HashScan link in the Call_Event (nothing is sent by SMS).
   */
  speakTxLink?: boolean;
  /** Extra live facts for open questions (mirror-node history). Must resolve quickly; failures are ignored. */
  extraFacts?(loanId: string): Promise<string[]>;
}

/** "0x…ab12" reads "a b 1 2". */
export function spokenHashTail(txId: string): string {
  return txId.replace(/^0x/i, '').slice(-4).toLowerCase().split('').join(' ');
}

export function hashscanTxUrl(txId: string): string {
  return `https://hashscan.io/testnet/transaction/${txId}`;
}

export const READ_FAILED_CONFIRM = "I couldn't read your loan from Hedera just now, so nothing was sent. Please say the command again.";
export const READ_FAILED = "I couldn't read your loan from Hedera just now. Please ask again in a moment.";
export const GOODBYE = 'Goodbye. I will keep watching your loan, and call again if it needs you.';
const PRODUCT_FACTS = [
  'Soft Landing is a loan-rescue market on Hedera testnet, and every amount here is a test token with no real value.',
  'When a loan nears liquidation, rescuer agents post sealed bids for the fee to save it, and nobody can read a bid until the round ends.',
  'The lowest fee within your mandate wins. You accept by saying land it, and then confirm.',
  'If no rescue lands, a sealed liquidation auction returns the unused bonus to you.',
];

/** What the Phone_Brain may draw on for an open question: live loan facts and how the product works. */
export function factSheet(s: LoanSnapshot, now: number): string[] {
  return [
    ...riskReply(s).facts,
    ...bidsReply(s, now).facts,
    ...doNothingReply(s).facts,
    `Your voice limit is ${formatToken(s.mandate.perCommandTopUp)} tBTC per command, and ${formatToken(s.mandate.reserveRemaining)} tBTC is left in your top-up reserve.`,
    ...PRODUCT_FACTS,
  ];
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function actionText(effect: Extract<CallEffect, { type: 'execute' | 'walletSign' }>): string {
  return effect.intent.type === 'add_collateral'
    ? `top up ${formatAmount(effect.intent.amount)} tBTC from the reserve`
    : 'accept the winning rescue';
}

export class CallSession {
  private state: PhoneState = initialPhoneState();
  private tracker: RoundTracker = EMPTY_TRACKER;
  private callSid: string | null = null;
  private loanId: string | null = null;
  private direction: 'outbound' | 'inbound' = 'outbound';
  private cache: { s: LoanSnapshot; at: number } | null = null;
  private lock: Promise<void> = Promise.resolve();
  private busy = 0;
  private poller: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private ending = false;
  private lastSealedNotice = 0;
  private readonly actions = new Set<Promise<void>>();
  private readonly now: () => number;

  constructor(private readonly deps: SessionDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Handles one raw WebSocket frame. Returns a promise for tests; the server ignores it. */
  handle(raw: unknown): Promise<void> {
    const msg = parseRelayMessage(raw);
    if (!msg || this.closed) return Promise.resolve();
    switch (msg.type) {
      case 'setup':
        return this.run(() => this.onSetup(msg));
      case 'prompt':
        if (!msg.last || !msg.voicePrompt.trim()) return Promise.resolve();
        return this.run(() => this.onUtterance(msg.voicePrompt.trim()));
      case 'error':
        this.emit('error', msg.description.slice(0, 300));
        return Promise.resolve();
      default:
        return Promise.resolve();
    }
  }

  /** The WebSocket closed: stop polling and log the end of the call. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.poller) clearInterval(this.poller);
    this.poller = null;
    if (this.callSid) this.emit('ended', 'Call ended.');
    this.deps.onEnded?.({ callSid: this.callSid ?? '', loanId: this.loanId });
  }

  /** Resolves when all queued work, including running actions, is done. For tests. */
  async idle(): Promise<void> {
    let last: Promise<void> | null = null;
    while (last !== this.lock || this.actions.size > 0) {
      last = this.lock;
      await Promise.all([last, ...this.actions]);
    }
  }

  private run(fn: () => Promise<void>): Promise<void> {
    this.busy += 1;
    const next = this.lock.then(fn).catch((err: unknown) => {
      this.emit('error', err instanceof Error ? err.message.slice(0, 300) : 'session error');
    });
    this.lock = next.finally(() => {
      this.busy -= 1;
    });
    return this.lock;
  }

  private emit(event: Parameters<CallLog['emit']>[0]['event'], text: string, extra: { intent?: string | null; txId?: string | null } = {}): void {
    if (!this.callSid || !this.loanId) return;
    this.deps.log.emit({ callId: this.callSid, loanId: this.loanId, event, dir: this.direction, text, ...extra });
  }

  private speak(lines: readonly SpeechLine[]): void {
    for (const l of lines) {
      if (!l.text) continue;
      this.deps.send(textMessage(speakable(l.text)));
      this.emit('said', l.text);
    }
  }

  private async read(strict: boolean): Promise<LoanSnapshot> {
    const loanId = this.loanId!;
    const budget = this.deps.readTimeoutMs ?? 1500;
    try {
      const s = await withTimeout(this.deps.readSnapshot(loanId), strict ? Math.max(budget, 4000) : budget);
      this.cache = { s, at: this.now() };
      return s;
    } catch (err) {
      if (!strict && this.cache && this.now() - this.cache.at < 5000) return this.cache.s;
      throw err;
    }
  }

  private async onSetup(m: Extract<RelayIn, { type: 'setup' }>): Promise<void> {
    if (this.callSid) return; // one setup per socket
    this.callSid = m.callSid.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'unknown-call';
    this.direction = m.customParameters['direction'] === 'inbound' || m.direction === 'inbound' ? 'inbound' : 'outbound';
    const fromParam = m.customParameters['loanId'];
    this.loanId = fromParam && /^\d{1,18}$/.test(fromParam) ? fromParam : this.deps.defaultLoanId();
    if (!this.loanId) {
      this.deps.send(textMessage(NO_LOAN));
      this.deps.send(endMessage('no_loan'));
      return;
    }
    const borrower = this.direction === 'outbound' ? m.to : m.from;
    this.emit('answered', `Call connected (${this.direction}) with the borrower's phone ${maskPhone(borrower)}.`);
    this.deps.onConnected?.({ callSid: this.callSid, loanId: this.loanId, direction: this.direction });

    let s: LoanSnapshot;
    try {
      s = await this.read(true);
    } catch {
      this.speak([{ kind: 'error', text: READ_FAILED }]);
      this.startPolling();
      return;
    }
    const opened = phoneOpening(this.state, s, this.now(), this.direction);
    this.state = opened.state;
    // Whatever the opening already covered is not announced again.
    this.tracker = roundNotices(EMPTY_TRACKER, s, this.now()).tracker;
    this.speak(opened.lines);
    this.startPolling();
  }

  private startPolling(): void {
    if (this.poller || this.closed) return;
    this.poller = setInterval(() => {
      if (this.busy > 0 || this.closed) return;
      void this.run(() => this.onPoll());
    }, this.deps.pollMs ?? 1500);
    this.poller.unref?.();
  }

  private async onPoll(): Promise<void> {
    let s: LoanSnapshot;
    try {
      s = await this.read(false);
    } catch {
      return;
    }
    const now = this.now();
    const notices = roundNotices(this.tracker, s, now);
    let lines = notices.lines;
    const sealedOnly = lines.filter((l) => /sealed bids? ha(s|ve) landed/.test(l.text));
    if (sealedOnly.length && now - this.lastSealedNotice < (this.deps.sealedNoticeGapMs ?? 5000)) {
      // Too soon after the last count: say it on a later poll, with the newer count.
      lines = lines.filter((l) => !sealedOnly.includes(l));
      this.tracker = { ...notices.tracker, sealed: this.tracker.roundId === notices.tracker.roundId ? this.tracker.sealed : 0 };
    } else {
      if (sealedOnly.length) this.lastSealedNotice = now;
      this.tracker = notices.tracker;
    }
    const upd = phoneUpdate(this.state, s, now);
    this.state = upd.state;
    this.speak([...lines, ...upd.lines]);
  }

  private async onUtterance(text: string): Promise<void> {
    if (!this.loanId) return;
    const strict = this.state.convo.pending !== null;
    let s: LoanSnapshot;
    try {
      s = await this.read(strict);
    } catch {
      this.emit('heard', text);
      if (strict) {
        this.state = { ...this.state, convo: { ...this.state.convo, pending: null, pendingWinner: null } };
        this.speak([{ kind: 'error', text: READ_FAILED_CONFIRM }]);
      } else {
        this.speak([{ kind: 'error', text: READ_FAILED }]);
      }
      return;
    }
    const now = this.now();
    const turn = phoneUtterance(this.state, text, s, now);
    this.state = turn.state;
    this.emit('heard', text, { intent: turn.intent?.type ?? null });

    if (turn.openQuestion && isGoodbye(text) && !this.state.convo.inFlight) {
      this.speak([{ kind: 'notice', text: GOODBYE }]);
      this.endSoon();
      return;
    }

    let lines = turn.lines;
    if (turn.openQuestion) {
      const extra = this.deps.extraFacts ? await withTimeout(this.deps.extraFacts(this.loanId ?? ''), 1200).catch(() => [] as string[]) : [];
      const a = await this.deps.brain.answer(text, [...factSheet(s, now), ...extra]);
      if (a.text) lines = [{ kind: 'reply', text: a.text }];
      else console.log(`[brain] answer fell back to the template: ${a.reason ?? 'unknown'} after ${a.ms} ms`);
    } else {
      lines = await Promise.all(
        lines.map(async (l) => {
          if (!shouldPhraseOnPhone(l) || !l.topic || !l.facts) return l;
          const p = await this.deps.brain.phrase(l.topic, l.facts);
          return p.text ? { ...l, text: p.text } : l;
        }),
      );
    }
    this.speak(lines);
    this.carryOut(turn.effect);
  }

  private carryOut(effect: CallEffect): void {
    if (effect.type === 'none') return;
    const loanId = this.loanId!;
    if (effect.type === 'walletSign') {
      this.emit('refused', `Over the voice limit, so nothing was sent: ${actionText(effect)} needs the borrower's wallet signature in the cockpit.`, {
        intent: effect.intent.type,
      });
      // Clear the in-flight marker without speaking a second refusal.
      this.state = phoneResult(this.state, { ok: false, reason: 'needs the wallet signature in the cockpit' }).state;
      return;
    }
    const executor = this.deps.executor(loanId);
    // The transaction runs outside the lock so questions are answered while it confirms.
    const action: Promise<void> = executor
      .execute(effect)
      .catch((err: unknown): ExecutionResult => ({ ok: false, reason: err instanceof Error ? err.message : 'the transaction failed' }))
      .then((result) =>
        this.run(async () => {
          if (result.ok) {
            // txId carries the hash; the transcript stores the full HashScan link next to it.
            this.emit('action', `Done on Hedera testnet: ${actionText(effect)}.`, { intent: effect.intent.type, txId: result.txId });
          } else {
            this.emit('refused', `Not done (${actionText(effect)}): ${result.reason}.`, { intent: effect.intent.type });
          }
          const r = phoneResult(this.state, result);
          this.state = r.state;
          let lines = r.lines;
          if (result.ok && this.deps.speakTxLink) {
            lines = lines.map((l) => ({ ...l, text: l.text.replace('The HashScan link is in the cockpit.', '').trim() })).filter((l) => l.text);
            lines.push({ kind: 'notice', text: `It is on HashScan: the transaction hash ends in ${spokenHashTail(result.txId)}. I have logged the full link for you.` });
          }
          if (!this.closed) this.speak(lines);
        }),
      )
      .finally(() => {
        this.actions.delete(action);
      });
    this.actions.add(action);
  }

  private endSoon(): void {
    if (this.ending) return;
    this.ending = true;
    setTimeout(() => {
      if (!this.closed) this.deps.send(endMessage('borrower_goodbye'));
    }, this.deps.goodbyeDelayMs ?? 4000).unref?.();
  }
}
