/**
 * The Phone_Agent's turn logic (Requirement 27.4 to 27.9): the Call_Screen's conversation state
 * machine (`@soft-landing/core/voice/conversation`) plus three phone-only additions. Pure: no
 * clock, network, model or randomness, so the safety property is fast-checked (task 19.6).
 *
 * 1. Opening: says the loan is about to be liquidated, then the live round summary.
 * 2. "Top up" with no amount: asks how much and states the voice limit. The next utterance that is
 *    only a number is parsed as "top up <number>", which is then read back and needs confirm.
 * 3. Round notices while the call is live: a round opened, sealed bids landed, bids are being
 *    revealed. The winner announcement comes from the state machine itself.
 *
 * Nothing here decides an Intent: `parseIntent` does, inside `step`. The amount follow-up only
 * prefixes "top up" to the Borrower's own words when those words alone are not a command.
 */
import { parseIntent, type Intent } from '@soft-landing/core';
import {
  initialConversation,
  step,
  type ConversationState,
} from '@soft-landing/core/voice/conversation';
import { formatHf, formatToken, plural, secondsLeft } from '@soft-landing/core/voice/format';
import { UNKNOWN_REPLY } from '@soft-landing/core/voice/templates';
import type { CallEffect, ExecutionResult, LoanSnapshot, SpeechLine } from '@soft-landing/core/voice/types';

/** HF below which a Rescue_Round can open (pool Rescue_Threshold, 1.05). */
export const RESCUE_THRESHOLD_WAD = 105n * 10n ** 16n;

export interface PhoneState {
  convo: ConversationState;
  /** The agent just asked "how much": the next bare number is a top-up amount. */
  awaitingAmount: boolean;
}

export interface PhoneTurn {
  state: PhoneState;
  lines: SpeechLine[];
  effect: CallEffect;
  intent?: Intent;
  /** The text handed to the Intent_Parser (the Borrower's words, or "top up " + them). */
  parsed: string;
  /** True when the only reply is "didn't catch that": the Phone_Brain may answer the question instead. */
  openQuestion: boolean;
}

export function initialPhoneState(): PhoneState {
  return { convo: initialConversation(), awaitingAmount: false };
}

/** Phone wording for lines written for a screen. The Call_Screen keeps its own wording. */
export function forPhone(line: SpeechLine): SpeechLine {
  const text = line.text
    .replace('The HashScan link is on your screen.', 'The HashScan link is in the cockpit.')
    .replace("I've put a signing request on your screen.", 'Nothing was sent. Sign it with your wallet in the cockpit.');
  return text === line.text ? line : { ...line, text, facts: line.facts?.map((f) => forPhoneFact(f)) };
}

function forPhoneFact(f: string): string {
  return forPhone({ text: f, kind: 'notice' }).text;
}

/** The "how much" question after "top up" with no amount (Requirement 27.8). */
export function askAmountLine(s: LoanSnapshot): SpeechLine {
  return {
    kind: 'notice',
    text: `How much tBTC should I add? Your voice limit is ${formatToken(s.mandate.perCommandTopUp)} tBTC per command, and ${formatToken(s.mandate.reserveRemaining)} tBTC is left in your reserve.`,
  };
}

/** Opening on answer (Requirement 27.4): about to be liquidated, HF, then the live round summary. */
export function phoneOpening(
  state: PhoneState,
  s: LoanSnapshot,
  now: number,
  direction: 'outbound' | 'inbound',
): { state: PhoneState; lines: SpeechLine[] } {
  const r = step(state.convo, { type: 'answer', snapshot: s, now });
  const template = r.lines[0];
  const rest = template?.facts?.slice(1) ?? [];
  const hello = direction === 'outbound' ? "Hi, it's your Soft Landing agent." : "Hi, it's your agent.";
  const first =
    s.hf < RESCUE_THRESHOLD_WAD
      ? `${hello} Your loan is about to be liquidated: its health factor is ${formatHf(s.hf)}, and liquidation starts at 1.`
      : `${hello} Your loan's health factor is ${formatHf(s.hf)}${s.crashSimulation ? ', and the price is falling in a crash simulation' : ''}.`;
  const facts = [first, ...rest];
  const line: SpeechLine = { kind: 'reply', text: facts.join(' '), topic: 'opening', facts };
  return { state: { ...state, convo: r.state }, lines: [line] };
}

/** One final utterance from the Borrower. */
export function phoneUtterance(state: PhoneState, text: string, s: LoanSnapshot, now: number): PhoneTurn {
  let parsed = text;
  if (state.awaitingAmount) {
    const candidate = `top up ${text}`;
    if (parseIntent(text).type === 'unknown' && parseIntent(candidate).type === 'add_collateral') parsed = candidate;
  }
  const hadPending = state.convo.pending !== null;
  const r = step(state.convo, { type: 'utterance', text: parsed, snapshot: s, now });
  const intent = r.intent;
  let lines = r.lines;
  let awaitingAmount = false;
  let openQuestion = false;

  if (intent?.type === 'unknown' && intent.reason === 'missing_amount') {
    lines = [...lines.filter((l) => l.text !== UNKNOWN_REPLY.text), askAmountLine(s)];
    awaitingAmount = true;
  } else if (intent?.type === 'unknown' && !hadPending && lines.length === 1 && lines[0]!.text === UNKNOWN_REPLY.text) {
    openQuestion = true;
  }

  return {
    state: { convo: r.state, awaitingAmount },
    lines: lines.map(forPhone),
    effect: r.effect,
    intent,
    parsed,
    openQuestion,
  };
}

/** New live data during the call: the state machine announces the winner once. */
export function phoneUpdate(state: PhoneState, s: LoanSnapshot, now: number): { state: PhoneState; lines: SpeechLine[] } {
  const r = step(state.convo, { type: 'update', snapshot: s, now });
  return { state: { ...state, convo: r.state }, lines: r.lines.map(forPhone) };
}

/** The executor's result for the last effect. */
export function phoneResult(state: PhoneState, result: ExecutionResult): { state: PhoneState; lines: SpeechLine[] } {
  const r = step(state.convo, { type: 'result', result });
  return { state: { ...state, convo: r.state }, lines: r.lines.map(forPhone) };
}

/** What the call has already said about the round, so each notice is said once. */
export interface RoundTracker {
  roundId: string | null;
  phase: string | null;
  sealed: number;
}

export const EMPTY_TRACKER: RoundTracker = { roundId: null, phase: null, sealed: 0 };

/** Round notices between two polls (Requirement 27.4: sealed bids and seconds left while live). */
export function roundNotices(t: RoundTracker, s: LoanSnapshot, now: number): { tracker: RoundTracker; lines: SpeechLine[] } {
  const r = s.round;
  if (!r || r.phase === 'none') return { tracker: t, lines: [] };
  const id = r.id ?? `${r.endTime}`;
  const lines: SpeechLine[] = [];
  const left = secondsLeft(r.endTime, now);
  const isNew = id !== t.roundId;
  if (isNew && r.phase === 'bidding' && left > 0) {
    lines.push({
      kind: 'notice',
      text: `Mayday: a rescue round just opened. Rescuers have ${plural(left, 'second')} to post sealed bids, and nobody, including me, can read them before then.`,
    });
  }
  const sealed = r.sealedCount;
  if (r.phase === 'bidding' && left > 0 && sealed > (isNew ? 0 : t.sealed)) {
    lines.push({ kind: 'notice', text: `${sealed === 1 ? 'One sealed bid has' : `${sealed} sealed bids have`} landed.` });
  }
  const closed = r.phase === 'revealing' || (r.phase === 'bidding' && left === 0);
  const wasClosed = !isNew && (t.phase === 'revealing' || t.phase === 'closed-bidding');
  if (closed && !wasClosed) {
    lines.push({ kind: 'notice', text: `The round closed with ${plural(sealed, 'sealed bid')}. Decrypting them now with the drand beacon.` });
  }
  return { tracker: { roundId: id, phase: closed ? (r.phase === 'revealing' ? 'revealing' : 'closed-bidding') : r.phase, sealed: Math.max(sealed, isNew ? 0 : t.sealed) }, lines };
}

/** Text for text-to-speech: product nouns spelled so Twilio's voices say them right. The transcript keeps the original. */
export function speakable(text: string): string {
  return text
    .replace(/\btBTC\b/g, 'test B T C')
    .replace(/\btUSD\b/g, 'test U S D')
    .replace(/\bHashScan\b/g, 'Hash Scan')
    .replace(/\bHCS\b/g, 'H C S');
}

/** "bye", "goodbye", "hang up": end the call when nothing is pending. */
export function isGoodbye(text: string): boolean {
  return /\b(good ?bye|bye|hang up|that's all|that is all)\b/i.test(text);
}
