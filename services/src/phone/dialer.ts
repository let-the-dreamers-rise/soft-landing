/**
 * Outbound calls (Requirement 27.1, 27.2, 27.18, 27.19).
 *
 * `createTwilioDialer` places a call with Twilio's REST API (`POST /Calls.json`): To is the
 * Borrower's Verified_Number, From is the trial number, Url is our signed TwiML webhook, and
 * Record=true records the call for the demo. Status and recording callbacks come back to us.
 * A trial account can only call verified numbers, so a typo can never ring a stranger.
 *
 * `CallScheduler` decides whether to dial: at most one call per Rescue_Round (or per crash
 * trigger), one active call at a time, and an hourly cap, so a loop can never drain the trial
 * credit.
 */

export const TWILIO_API = 'https://api.twilio.com/2010-04-01';

export interface PlaceCallInput {
  to: string;
  loanId: string;
}

export interface Dialer {
  placeCall(input: PlaceCallInput): Promise<{ callSid: string }>;
  /** Starts a recording on a live call (inbound calls, which REST did not create). */
  startRecording(callSid: string, loanId: string): Promise<{ recordingSid: string } | null>;
}

export interface TwilioDialerOptions {
  accountSid: string;
  authToken: string;
  from: string;
  publicUrl: string;
  record: boolean;
  /**
   * Twilio trial (TWILIO_TRIAL=1): the docs list only To, From and a Url as what a trial may set,
   * so the call carries nothing else (no StatusCallback, Record, Timeout or MachineDetection).
   */
  trial?: boolean;
  fetchImpl?: typeof fetch;
  /** Seconds to ring before giving up. */
  ringTimeoutS?: number;
}

export class TwilioError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: number | null,
  ) {
    super(message);
  }
}

function basicAuth(sid: string, token: string): string {
  return `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`;
}

async function twilioError(res: Response): Promise<TwilioError> {
  let code: number | null = null;
  let message = `Twilio answered ${res.status}`;
  try {
    const j = (await res.json()) as { code?: unknown; message?: unknown };
    if (typeof j.code === 'number') code = j.code;
    if (typeof j.message === 'string') message = `Twilio ${res.status}${code ? ` (${code})` : ''}: ${j.message}`;
  } catch {
    // not JSON
  }
  return new TwilioError(message, res.status, code);
}

/** The form body for an outbound call. Exported for tests. */
export function outboundCallForm(o: TwilioDialerOptions, input: PlaceCallInput): URLSearchParams {
  const loan = encodeURIComponent(input.loanId);
  const form = new URLSearchParams();
  form.set('To', input.to);
  form.set('From', o.from);
  form.set('Url', `${o.publicUrl}/twiml/outbound?loan=${loan}`);
  if (o.trial) return form;
  form.set('Method', 'POST');
  form.set('StatusCallback', `${o.publicUrl}/twilio/status?loan=${loan}&dir=outbound`);
  form.set('StatusCallbackMethod', 'POST');
  for (const e of ['initiated', 'ringing', 'answered', 'completed']) form.append('StatusCallbackEvent', e);
  form.set('Timeout', String(o.ringTimeoutS ?? 30));
  if (o.record) {
    form.set('Record', 'true');
    form.set('RecordingChannels', 'dual');
    form.set('RecordingStatusCallback', `${o.publicUrl}/twilio/recording?loan=${loan}&dir=outbound`);
    form.set('RecordingStatusCallbackMethod', 'POST');
    form.set('RecordingStatusCallbackEvent', 'completed');
  }
  return form;
}

export function createTwilioDialer(o: TwilioDialerOptions): Dialer {
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  const base = `${TWILIO_API}/Accounts/${encodeURIComponent(o.accountSid)}`;
  const headers = { authorization: basicAuth(o.accountSid, o.authToken), 'content-type': 'application/x-www-form-urlencoded' };
  return {
    async placeCall(input) {
      const res = await fetchImpl(`${base}/Calls.json`, { method: 'POST', headers, body: outboundCallForm(o, input).toString() });
      if (!res.ok) throw await twilioError(res);
      const j = (await res.json()) as { sid?: unknown };
      if (typeof j.sid !== 'string') throw new TwilioError('Twilio returned no call sid', res.status, null);
      return { callSid: j.sid };
    },
    async startRecording(callSid, loanId) {
      if (!o.record || o.trial) return null;
      const form = new URLSearchParams();
      form.set('RecordingStatusCallback', `${o.publicUrl}/twilio/recording?loan=${encodeURIComponent(loanId)}&dir=inbound`);
      form.set('RecordingStatusCallbackMethod', 'POST');
      form.set('RecordingStatusCallbackEvent', 'completed');
      form.set('RecordingChannels', 'dual');
      const res = await fetchImpl(`${base}/Calls/${encodeURIComponent(callSid)}/Recordings.json`, { method: 'POST', headers, body: form.toString() });
      if (!res.ok) throw await twilioError(res);
      const j = (await res.json()) as { sid?: unknown };
      return typeof j.sid === 'string' ? { recordingSid: j.sid } : null;
    },
  };
}

// ---------------------------------------------------------------------------
// Scheduling policy
// ---------------------------------------------------------------------------

export type CallReason = 'mayday' | 'crash' | 'manual';

export interface CallRequest {
  loanId: string;
  /** The Rescue_Round, when known (Mayday). A crash trigger has none yet. */
  roundId: string | null;
  reason: CallReason;
}

export type ScheduleResult =
  | { status: 'placed'; callSid: string }
  | { status: 'skipped'; reason: 'already_called' | 'call_active' | 'hourly_cap' }
  | { status: 'failed'; error: string };

export interface SchedulerOptions {
  dialer: Dialer;
  to: string;
  maxPerHour: number;
  now?: () => number;
  /** An active call that never reports completion is forgotten after this long. Default 15 min. */
  activeTimeoutMs?: number;
  /** A crash trigger counts as the call for any round that opens within this long. Default 3 min. */
  crashCoversRoundMs?: number;
  onPlaced?: (r: CallRequest & { callSid: string }) => void;
  onFailed?: (r: CallRequest, error: string) => void;
}

export class CallScheduler {
  private readonly called = new Map<string, number>();
  private readonly placedAt: number[] = [];
  private active: { callSid: string | null; loanId: string; since: number } | null = null;
  private readonly lastCrash = new Map<string, number>();
  private readonly now: () => number;
  /** Most recent loan a call was placed or connected for: inbound calls talk about it. */
  lastLoanId: string | null = null;

  constructor(private readonly o: SchedulerOptions) {
    this.now = o.now ?? Date.now;
  }

  private key(r: CallRequest): string {
    return r.roundId ? `${r.loanId}:round:${r.roundId}` : `${r.loanId}:${r.reason}:${Math.floor(this.now() / 60_000)}`;
  }

  isActive(): boolean {
    if (this.active && this.now() - this.active.since > (this.o.activeTimeoutMs ?? 15 * 60_000)) this.active = null;
    return this.active !== null;
  }

  async request(r: CallRequest): Promise<ScheduleResult> {
    const now = this.now();
    const key = this.key(r);
    if (this.called.has(key)) return { status: 'skipped', reason: 'already_called' };
    // A Mayday right after a crash call for the same loan is the same emergency.
    const crashAt = this.lastCrash.get(r.loanId);
    if (r.reason === 'mayday' && crashAt !== undefined && now - crashAt < (this.o.crashCoversRoundMs ?? 180_000)) {
      this.called.set(key, now);
      return { status: 'skipped', reason: 'already_called' };
    }
    if (this.isActive()) return { status: 'skipped', reason: 'call_active' };
    while (this.placedAt.length && now - this.placedAt[0]! > 3_600_000) this.placedAt.shift();
    if (this.placedAt.length >= this.o.maxPerHour) return { status: 'skipped', reason: 'hourly_cap' };

    this.called.set(key, now);
    this.placedAt.push(now);
    this.active = { callSid: null, loanId: r.loanId, since: now };
    if (r.reason === 'crash') this.lastCrash.set(r.loanId, now);
    try {
      const { callSid } = await this.o.dialer.placeCall({ to: this.o.to, loanId: r.loanId });
      this.active = { callSid, loanId: r.loanId, since: now };
      this.lastLoanId = r.loanId;
      this.o.onPlaced?.({ ...r, callSid });
      return { status: 'placed', callSid };
    } catch (err) {
      this.active = null;
      this.called.delete(key);
      const error = err instanceof Error ? err.message : String(err);
      this.o.onFailed?.(r, error);
      return { status: 'failed', error };
    }
  }

  /** Call sid of the active call, once the carrier returned it. */
  activeCallSid(): string | null {
    return this.isActive() ? (this.active?.callSid ?? null) : null;
  }

  /** A call connected (outbound answered, or inbound): it is the active call. */
  connected(callSid: string, loanId: string): void {
    this.active = { callSid, loanId, since: this.now() };
    this.lastLoanId = loanId;
  }

  /** Twilio reported a final status, or the socket closed. */
  ended(callSid: string | null): void {
    if (!this.active) return;
    if (callSid === null || this.active.callSid === null || this.active.callSid === callSid) this.active = null;
  }
}

/** Twilio call statuses that end a call. */
export const FINAL_STATUSES = new Set(['completed', 'busy', 'failed', 'no-answer', 'canceled']);
