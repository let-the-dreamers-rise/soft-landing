/**
 * Call_Events (Requirement 27.16, 27.17): every call event goes to the Call_Topic on HCS, in
 * order, and to an in-process bus that feeds the cockpit's SSE stream at once. HCS submits are
 * serialised so consensus order matches call order. A failed submit is reported on the bus and
 * in the log; it never breaks the call.
 */
import { looksLikePhoneNumber, MAX_CALL_TEXT, validateHcsMessage, type CallEventKind, type CallMessage } from '@soft-landing/core';

export interface CallEventInput {
  callId: string;
  loanId: string;
  event: CallEventKind;
  dir: 'outbound' | 'inbound';
  text?: string;
  intent?: string | null;
  txId?: string | null;
}

/** What the SSE stream carries: the Call_Event plus its HCS link once consensus is reached. */
export type BusEvent =
  | { kind: 'event'; message: CallMessage }
  | { kind: 'hcs'; callId: string; seq: number; hashscanUrl: string; sequenceNumber: number }
  | { kind: 'hcs_error'; callId: string; seq: number; error: string };

export type SubmitCall = (msg: CallMessage) => Promise<{ hashscanUrl: string; sequenceNumber: number }>;

export interface CallLogOptions {
  /** Null: events stay on the bus and in the server log (no Call_Topic configured). */
  submit: SubmitCall | null;
  now?: () => number;
  /** Events kept for late SSE subscribers and GET /calls/recent. */
  keep?: number;
  log?: (line: string) => void;
}

/** Cleans text for a Call_Event: one line, capped, and never a phone number. */
export function cleanEventText(text: string | undefined): string {
  const one = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CALL_TEXT);
  return looksLikePhoneNumber(one) ? one.replace(/\+?\d[\d\s-]{5,}\d/g, '[number removed]').slice(0, MAX_CALL_TEXT) : one;
}

export class CallLog {
  private readonly seqs = new Map<string, number>();
  private readonly recent: BusEvent[] = [];
  private readonly listeners = new Set<(e: BusEvent) => void>();
  private queue: Promise<void> = Promise.resolve();
  private readonly now: () => number;
  private readonly keep: number;
  private readonly log: (line: string) => void;

  constructor(private readonly opts: CallLogOptions) {
    this.now = opts.now ?? Date.now;
    this.keep = opts.keep ?? 300;
    this.log = opts.log ?? ((l) => console.info(l));
  }

  /** Records one event. Returns the validated message (or null if it could not be built). */
  emit(input: CallEventInput): CallMessage | null {
    const seq = this.seqs.get(input.callId) ?? 0;
    const candidate = {
      type: 'call',
      v: 1,
      callId: input.callId,
      loanId: input.loanId,
      seq,
      event: input.event,
      dir: input.dir,
      text: cleanEventText(input.text),
      intent: input.intent ?? null,
      txId: input.txId ? String(input.txId).slice(0, 200) : null,
      at: this.now(),
    };
    const v = validateHcsMessage(candidate);
    if (!v.ok || v.message.type !== 'call') {
      this.log(`[call-log] dropped invalid event: ${v.ok ? 'wrong type' : v.error}`);
      return null;
    }
    const message = v.message;
    this.seqs.set(input.callId, seq + 1);
    this.publish({ kind: 'event', message });
    this.log(`[call ${message.callId.slice(-6)}] #${seq} ${message.event}${message.intent ? ` (${message.intent})` : ''}: ${message.text}${message.txId ? ` tx=${message.txId}` : ''}`);
    const submit = this.opts.submit;
    if (submit) {
      this.queue = this.queue.then(async () => {
        try {
          const r = await submit(message);
          this.publish({ kind: 'hcs', callId: message.callId, seq, hashscanUrl: r.hashscanUrl, sequenceNumber: r.sequenceNumber });
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          this.log(`[call-log] HCS submit failed: ${error}`);
          this.publish({ kind: 'hcs_error', callId: message.callId, seq, error: error.slice(0, 200) });
        }
      });
    }
    return message;
  }

  /** Resolves when every queued HCS submit has finished. */
  flush(): Promise<void> {
    return this.queue;
  }

  history(): readonly BusEvent[] {
    return this.recent;
  }

  subscribe(listener: (e: BusEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private publish(e: BusEvent): void {
    this.recent.push(e);
    if (this.recent.length > this.keep) this.recent.splice(0, this.recent.length - this.keep);
    for (const l of [...this.listeners]) {
      try {
        l(e);
      } catch {
        // a broken subscriber never breaks the call
      }
    }
  }
}
