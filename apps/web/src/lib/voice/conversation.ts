/**
 * Voice_Agent conversation: a pure state machine (Requirements 10 and 11).
 *
 * Inputs are Borrower utterances (voice or typed), live {@link LoanSnapshot}s
 * and execution results. Outputs are lines to speak plus at most one
 * {@link CallEffect}. No clock, network, LLM or randomness: the caller passes
 * `now` and a snapshot read at the time of the input (Req 10.6).
 *
 * Fund-moving safety (Req 11.4 to 11.10):
 *
 * - Only `parseIntent` decides the Intent type and amount. LLM output is
 *   never an input here.
 * - A Fund_Moving_Intent is read back with `printIntent` and becomes pending.
 *   The NEXT utterance must parse as `confirm` to proceed; any other Intent,
 *   including `unknown`, cancels it.
 * - On confirm, `checkIntent` (Mandate_Guard) runs against the fresh
 *   snapshot. Allowed gives an `execute` effect; over the per-command limit or
 *   the reserve gives a `walletSign` effect; anything else is refused aloud.
 * - `land_it` outside the consent phase is refused before any read-back.
 *
 * @module conversation
 */
import {
  amountToWei,
  checkIntent,
  isFundMoving,
  parseIntent,
  printIntent,
  type FundMovingIntent,
  type Intent,
  type MandateState,
} from '@soft-landing/core';
import {
  BUSY_REPLY,
  CANCELLED_REPLY,
  CANCEL_IDLE_REPLY,
  NOTHING_PENDING_REPLY,
  SENDING_REPLY,
  UNKNOWN_REPLY,
  bidsReply,
  doNothingReply,
  failureReply,
  guardBlockedReply,
  landNotReadyReply,
  openingReply,
  refundReply,
  riskReply,
  successReply,
  winnerReply,
  type TemplateReply,
} from './templates';
import type {
  CallEffect,
  ExecutionResult,
  LoanSnapshot,
  SpeechLine,
  WinnerSnapshot,
} from './types';

export interface ConversationState {
  /** Fund_Moving_Intent that was read back and waits for the next utterance. */
  pending: FundMovingIntent | null;
  /** Winner at the time of a land_it read-back, for the spoken confirmation. */
  pendingWinner: WinnerSnapshot | null;
  /** Effect handed to the executor or wallet, waiting for its result. */
  inFlight: { intent: FundMovingIntent; winner: WinnerSnapshot | null } | null;
  /** Round whose winner has been announced, so it is announced once. */
  announcedRound: string | null;
  /** Liquidation round whose Borrower_Refund has been stated, so it is stated once (Req 15.8). */
  announcedRefund?: string | null;
}

export type ConversationInput =
  /** The Borrower tapped accept: speak the opening summary (Req 9.4). */
  | { type: 'answer'; snapshot: LoanSnapshot; now: number }
  /** One final utterance, spoken or typed. */
  | { type: 'utterance'; text: string; snapshot: LoanSnapshot; now: number }
  /** New live data, for example the reveal finished. */
  | { type: 'update'; snapshot: LoanSnapshot; now: number }
  /** Result of the last `execute` or `walletSign` effect. */
  | { type: 'result'; result: ExecutionResult };

export interface StepResult {
  state: ConversationState;
  lines: SpeechLine[];
  effect: CallEffect;
  /** The parsed Intent for an utterance input. */
  intent?: Intent;
}

const NONE: CallEffect = { type: 'none' };

export function initialConversation(): ConversationState {
  return { pending: null, pendingWinner: null, inFlight: null, announcedRound: null, announcedRefund: null };
}

/** Mandate_Guard input from a snapshot. */
export function mandateStateOf(s: LoanSnapshot): MandateState {
  return {
    sender: s.sender,
    delegate: s.mandate.delegate,
    borrower: s.borrower,
    perCommandTopUp: s.mandate.perCommandTopUp,
    reserveRemaining: s.mandate.reserveRemaining,
    roundPhase: s.round?.phase ?? 'none',
    hasWinner: Boolean(s.winner),
  };
}

function roundKey(s: LoanSnapshot): string | null {
  if (!s.round) return null;
  return s.round.id ?? `${s.round.endTime}:${s.round.drandRound}`;
}

function line(t: TemplateReply, kind: SpeechLine['kind'] = 'reply'): SpeechLine {
  const out: SpeechLine = { text: t.text, kind };
  if (t.topic && kind === 'reply') {
    out.topic = t.topic;
    out.facts = t.facts;
  }
  return out;
}

/** Answers a question Intent. Returns null for any other Intent. */
function answer(
  intent: Intent,
  s: LoanSnapshot,
  now: number,
  state: ConversationState,
): { lines: SpeechLine[]; state: ConversationState } | null {
  switch (intent.type) {
    case 'ask_risk':
      return { lines: [line(riskReply(s))], state };
    case 'ask_do_nothing':
      return { lines: [line(doNothingReply(s))], state };
    case 'ask_bids': {
      const r = bidsReply(s, now);
      const announced = r.topic === 'winner' ? roundKey(s) : state.announcedRound;
      return { lines: [line(r)], state: { ...state, announcedRound: announced } };
    }
    default:
      return null;
  }
}

/** Announces the winner once per round, when nothing else is pending. */
function maybeAnnounce(state: ConversationState, s: LoanSnapshot): { lines: SpeechLine[]; state: ConversationState } {
  if (state.pending || state.inFlight) return { lines: [], state };
  const refund = refundReply(s);
  if (refund && s.liquidation && s.liquidation.roundId !== state.announcedRefund) {
    return { lines: [line(refund)], state: { ...state, announcedRefund: s.liquidation.roundId } };
  }
  const key = roundKey(s);
  const w = winnerReply(s);
  if (!w || key === null || key === state.announcedRound) return { lines: [], state };
  return { lines: [line(w)], state: { ...state, announcedRound: key } };
}

function onConfirm(state: ConversationState, pending: FundMovingIntent, s: LoanSnapshot, now: number): StepResult {
  const cleared: ConversationState = { ...state, pending: null, pendingWinner: null };
  const guard = checkIntent(pending, mandateStateOf(s));
  const winner = pending.type === 'land_it' ? (s.winner ?? state.pendingWinner) : null;

  if (guard.allowed) {
    return {
      state: { ...cleared, inFlight: { intent: pending, winner } },
      lines: [line(SENDING_REPLY, 'notice')],
      effect: { type: 'execute', intent: pending, amountWei: guard.amountWei ?? null },
    };
  }

  if (guard.needsWalletSignature && (guard.reason === 'over_per_command' || guard.reason === 'over_reserve')) {
    const amountWei = pending.type === 'add_collateral' ? amountToWei(pending.amount) : null;
    const limitWei = guard.reason === 'over_per_command' ? s.mandate.perCommandTopUp : s.mandate.reserveRemaining;
    return {
      state: { ...cleared, inFlight: { intent: pending, winner } },
      lines: [line(guardBlockedReply(guard.reason, pending, s, now), 'notice')],
      effect: { type: 'walletSign', intent: pending, amountWei, reason: guard.reason, limitWei },
    };
  }

  return {
    state: cleared,
    lines: [line(guardBlockedReply(guard.reason, pending, s, now), 'error')],
    effect: NONE,
  };
}

function onUtterance(state: ConversationState, text: string, s: LoanSnapshot, now: number): StepResult {
  const intent = parseIntent(text);

  // A read-back is waiting: only confirm proceeds, everything else cancels (Req 11.5, 11.6).
  if (state.pending) {
    if (intent.type === 'confirm') return { ...onConfirm(state, state.pending, s, now), intent };
    let next: ConversationState = { ...state, pending: null, pendingWinner: null };
    const lines = [line(CANCELLED_REPLY, 'notice')];
    const answered = answer(intent, s, now, next);
    if (answered) {
      lines.push(...answered.lines);
      next = answered.state;
    }
    return { state: next, lines, effect: NONE, intent };
  }

  const answered = answer(intent, s, now, state);
  if (answered) {
    const announced = maybeAnnounce(answered.state, s);
    return { state: announced.state, lines: [...answered.lines, ...announced.lines], effect: NONE, intent };
  }

  if (isFundMoving(intent)) {
    if (state.inFlight) return { state, lines: [line(BUSY_REPLY, 'notice')], effect: NONE, intent };
    if (intent.type === 'land_it' && (s.round?.phase !== 'consent' || !s.winner)) {
      return { state, lines: [line(landNotReadyReply(s, now), 'notice')], effect: NONE, intent };
    }
    return {
      state: {
        ...state,
        pending: intent,
        pendingWinner: intent.type === 'land_it' ? (s.winner ?? null) : null,
        announcedRound: intent.type === 'land_it' ? (roundKey(s) ?? state.announcedRound) : state.announcedRound,
      },
      lines: [{ text: printIntent(intent), kind: 'readback' }],
      effect: NONE,
      intent,
    };
  }

  switch (intent.type) {
    case 'confirm':
      return { state, lines: [line(NOTHING_PENDING_REPLY, 'notice')], effect: NONE, intent };
    case 'cancel':
      return { state, lines: [line(CANCEL_IDLE_REPLY, 'notice')], effect: NONE, intent };
    default:
      return { state, lines: [line(UNKNOWN_REPLY, 'notice')], effect: NONE, intent };
  }
}

function onResult(state: ConversationState, result: ExecutionResult): StepResult {
  if (!state.inFlight) return { state, lines: [], effect: NONE };
  const { intent, winner } = state.inFlight;
  const next: ConversationState = { ...state, inFlight: null };
  if (result.ok) {
    const l = line(successReply(intent, winner, result.snapshot, Boolean(result.hashscanUrl)), 'confirmation');
    if (result.hashscanUrl) l.link = { href: result.hashscanUrl, label: 'View on HashScan' };
    if (result.simulated) l.simulated = true;
    return { state: next, lines: [l], effect: NONE };
  }
  const l = line(failureReply(result.reason), 'error');
  if (result.simulated) l.simulated = true;
  return { state: next, lines: [l], effect: NONE };
}

/** Advances the conversation by one input. Pure. */
export function step(state: ConversationState, input: ConversationInput): StepResult {
  switch (input.type) {
    case 'answer': {
      const opening = openingReply(input.snapshot, input.now);
      const includesWinner = input.snapshot.round?.phase === 'consent' && Boolean(input.snapshot.winner);
      const next = includesWinner ? { ...state, announcedRound: roundKey(input.snapshot) } : state;
      return { state: next, lines: [line(opening)], effect: NONE };
    }
    case 'utterance':
      return onUtterance(state, input.text, input.snapshot, input.now);
    case 'update': {
      const announced = maybeAnnounce(state, input.snapshot);
      return { state: announced.state, lines: announced.lines, effect: NONE };
    }
    case 'result':
      return onResult(state, input.result);
  }
}
