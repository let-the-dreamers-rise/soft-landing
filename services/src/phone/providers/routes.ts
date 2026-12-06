/**
 * HTTP and WebSocket routes for the streaming carriers (Exotel, Vonage, Telnyx), plugged into the
 * phone server through `ExtraRoutes`, plus the call registry and a Dialer for CallScheduler.
 *
 * Trust: carrier webhooks are not signed the way Twilio's are, so every URL we hand a carrier
 * carries a per-call random token (`t`), and the WebSocket handshake must present the same token
 * (Exotel and Telnyx in the URL, Vonage in the Authorization header we asked it to send). The
 * Exotel flow URLs are pasted once into the dashboard, so they carry a fixed key derived from the
 * API token instead, and must also name a CallSid this process placed.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Dialer } from '../dialer.js';
import type { ExtraRoutes } from '../server.js';
import type { SessionDeps } from '../callSession.js';
import type { Stt, Tts } from '../speech/types.js';
import type { TranscriptStore } from '../transcript.js';
import { VoiceLoop } from '../stream/voiceLoop.js';
import type { ExotelFlowCalls } from './exotelFlow.js';
import type { PhoneProvider, PlacedCall, ProviderName } from './types.js';
import { parseVonageEvent, VONAGE_FINAL_STATUSES } from './vonage.js';
import { parseTelnyxEvent } from './telnyx.js';

export const MAX_WEBHOOK_BYTES = 64 * 1024;
/** After an answer, AgentStream should open our socket within this long, or the stream path is broken. */
export const STREAM_CONNECT_GRACE_MS = 12_000;

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export interface CallRecord {
  token: string;
  loanId: string;
  provider: ProviderName;
  callId: string | null;
  mode: PlacedCall['mode'] | null;
  fallbackReason: string | null;
  placedAt: number;
  answeredAt: number | null;
  streamStartedAt: number | null;
  endedAt: number | null;
  status: string | null;
}

export class CallRegistry {
  private readonly byTokenMap = new Map<string, CallRecord>();
  private readonly now: () => number;
  constructor(now?: () => number) {
    this.now = now ?? Date.now;
  }

  create(provider: ProviderName, loanId: string): CallRecord {
    this.sweep();
    const rec: CallRecord = {
      token: randomBytes(18).toString('base64url'),
      loanId,
      provider,
      callId: null,
      mode: null,
      fallbackReason: null,
      placedAt: this.now(),
      answeredAt: null,
      streamStartedAt: null,
      endedAt: null,
      status: null,
    };
    this.byTokenMap.set(rec.token, rec);
    return rec;
  }

  byToken(token: string | null | undefined): CallRecord | null {
    if (!token) return null;
    for (const [k, rec] of this.byTokenMap) {
      const a = Buffer.from(k);
      const b = Buffer.from(token);
      if (a.length === b.length && timingSafeEqual(a, b)) return rec;
    }
    return null;
  }

  byCall(callId: string | null | undefined): CallRecord | null {
    if (!callId) return null;
    for (const rec of this.byTokenMap.values()) if (rec.callId === callId) return rec;
    return null;
  }

  latest(): CallRecord | null {
    let best: CallRecord | null = null;
    for (const rec of this.byTokenMap.values()) if (!best || rec.placedAt >= best.placedAt) best = rec;
    return best;
  }

  remove(token: string): void {
    this.byTokenMap.delete(token);
  }

  /** Forgets calls older than an hour. */
  private sweep(): void {
    const cutoff = this.now() - 3_600_000;
    for (const [k, rec] of this.byTokenMap) if (rec.placedAt < cutoff) this.byTokenMap.delete(k);
  }
}

/** A Dialer (for CallScheduler) that places calls through any carrier. */
export function providerDialer(provider: PhoneProvider, registry: CallRegistry, onPlaced?: (rec: CallRecord) => void): Dialer {
  return {
    async placeCall({ to, loanId }) {
      const rec = registry.create(provider.name, loanId);
      try {
        const placed = await provider.placeCall({ to, loanId, streamToken: rec.token });
        rec.callId = placed.callId;
        rec.mode = placed.mode;
        rec.fallbackReason = placed.fallbackReason ?? null;
        onPlaced?.(rec);
        return { callSid: placed.callId };
      } catch (err) {
        registry.remove(rec.token);
        throw err;
      }
    },
    async startRecording() {
      return null;
    },
  };
}

/** Stable key for the Exotel flow URLs, derived from the API token (never the token itself). */
export function exotelFlowKey(apiToken: string): string {
  return createHmac('sha256', apiToken).update('soft-landing/exotel-flow/v1').digest('hex').slice(0, 24);
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export interface CarrierRoutesOptions {
  provider: PhoneProvider & { streamMissing?(reason: string): void };
  registry: CallRegistry;
  borrower: string;
  stt: Stt | null;
  tts: Tts | null;
  session: Omit<SessionDeps, 'send' | 'onConnected' | 'onEnded' | 'defaultLoanId'>;
  defaultLoanId(): string | null;
  transcripts: TranscriptStore;
  /** The scheduler's bookkeeping: a call connected, a call ended. */
  connected(callId: string, loanId: string): void;
  ended(callId: string | null): void;
  /** Exotel flow fallback, when configured. */
  flow?: { calls: ExotelFlowCalls; key: string } | null;
  log?: (line: string) => void;
  now?: () => number;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_WEBHOOK_BYTES) {
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** JSON, URL-encoded or simple multipart/form-data, flattened to string fields. */
export function parseWebhookBody(body: string, contentType: string | undefined): Record<string, unknown> {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('json') || /^\s*[[{]/.test(body)) {
    try {
      const v = JSON.parse(body) as unknown;
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (ct.includes('multipart/form-data')) {
    const out: Record<string, string> = {};
    const re = /name="([^"]{1,64})"\r?\n(?:[^\r\n]*\r?\n)*?\r?\n([\s\S]*?)\r?\n--/g;
    for (let m = re.exec(body); m; m = re.exec(body)) out[m[1]!] = m[2]!.slice(0, 2000);
    return out;
  }
  return Object.fromEntries(new URLSearchParams(body));
}

const json = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
};
const empty = (res: ServerResponse, status: number) => {
  res.writeHead(status, { 'cache-control': 'no-store' });
  res.end();
};

const EXOTEL_FINAL = new Set(['completed', 'failed', 'busy', 'no-answer', 'canceled']);
const TELNYX_FINAL = new Set(['call.hangup']);

export function createCarrierRoutes(o: CarrierRoutesOptions): ExtraRoutes {
  const log = o.log ?? ((l: string) => console.info(l));
  const now = o.now ?? Date.now;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });
  const sockets = new Set<WebSocket>();
  const name = o.provider.name;

  function finalStatus(rec: CallRecord, status: string): void {
    rec.status = status;
    rec.endedAt ??= now();
    log(`[${name}] call ${rec.callId?.slice(-6) ?? '?'} ended: ${status}`);
    o.ended(rec.callId);
    if (rec.callId) {
      o.flow?.calls.end(rec.callId);
      o.transcripts.meta(rec.callId, { endedAt: now() });
      o.transcripts.entry(rec.callId, { kind: 'carrier_status', text: `Carrier status: ${status}` });
      o.transcripts.end(rec.callId);
    }
  }

  function answered(rec: CallRecord): void {
    rec.answeredAt ??= now();
    if (rec.mode !== 'stream') return;
    setTimeout(() => {
      if (!rec.streamStartedAt && !rec.endedAt) {
        const why = `call answered but the ${name} media stream never connected within ${STREAM_CONNECT_GRACE_MS / 1000} s`;
        log(`[${name}] ${why}`);
        if (rec.callId) o.transcripts.entry(rec.callId, { kind: 'error', text: why });
        o.provider.streamMissing?.(why);
      }
    }, STREAM_CONNECT_GRACE_MS).unref?.();
  }

  async function onExotel(req: IncomingMessage, res: ServerResponse, path: string, q: URLSearchParams): Promise<boolean> {
    if (path === '/exotel/status') {
      const rec = o.registry.byToken(q.get('t'));
      if (!rec) return json(res, 403, { error: 'unknown_call' }), true;
      const body = parseWebhookBody(await readBody(req), req.headers['content-type']);
      const status = String(body['Status'] ?? body['CallStatus'] ?? body['EventType'] ?? '').toLowerCase();
      rec.callId ??= typeof body['CallSid'] === 'string' ? body['CallSid'] : null;
      if (status === 'in-progress' || status === 'answered') answered(rec);
      if (EXOTEL_FINAL.has(status)) finalStatus(rec, status);
      return empty(res, 204), true;
    }
    if (path === '/exotel/gather' || path === '/exotel/passthru') {
      const key = q.get('k') ?? '';
      const ok = o.flow && key.length === o.flow.key.length && timingSafeEqual(Buffer.from(key), Buffer.from(o.flow.key));
      if (!o.flow || !ok) return json(res, 403, { error: 'forbidden' }), true;
      const callSid = q.get('CallSid') ?? '';
      const rec = o.registry.byCall(callSid);
      if (!rec) {
        log(`[exotel] flow request for an unknown call ${callSid.slice(-6)} refused`);
        return path === '/exotel/gather' ? (json(res, 404, { error: 'unknown_call' }), true) : (empty(res, 302), true);
      }
      if (path === '/exotel/gather') {
        if (!rec.answeredAt) {
          answered(rec);
          o.connected(callSid, rec.loanId);
          o.transcripts.meta(callSid, { provider: 'exotel', mode: 'flow', loanId: rec.loanId, fallbackReason: rec.fallbackReason });
        }
        const g = await o.flow.calls.gather(callSid);
        if (!g) return json(res, 404, { error: 'unknown_call' }), true;
        return json(res, 200, g), true;
      }
      const code = await o.flow.calls.passthru(callSid, q.get('digits'));
      return empty(res, code), true;
    }
    return false;
  }

  async function onVonage(req: IncomingMessage, res: ServerResponse, path: string, q: URLSearchParams): Promise<boolean> {
    if (path === '/vonage/answer') {
      // Outbound calls carry their NCCO inline; this only answers someone calling the number.
      return json(res, 200, [{ action: 'talk', text: 'This line only calls the registered borrower. Goodbye.' }]), true;
    }
    if (path === '/vonage/event') {
      const rec = o.registry.byToken(q.get('t'));
      if (!rec) return json(res, 403, { error: 'unknown_call' }), true;
      const ev = parseVonageEvent(parseWebhookBody(await readBody(req), req.headers['content-type']));
      if (ev) {
        // Events for the websocket leg carry another uuid; the phone leg is the one we created.
        const isPhoneLeg = !rec.callId || ev.callId === rec.callId;
        if (isPhoneLeg && ev.status === 'answered') answered(rec);
        if (isPhoneLeg && VONAGE_FINAL_STATUSES.has(ev.status)) finalStatus(rec, ev.status);
      }
      return empty(res, 204), true;
    }
    return false;
  }

  async function onTelnyx(req: IncomingMessage, res: ServerResponse, path: string, q: URLSearchParams): Promise<boolean> {
    if (path === '/telnyx/event') {
      const rec = o.registry.byToken(q.get('t'));
      if (!rec) return json(res, 403, { error: 'unknown_call' }), true;
      const ev = parseTelnyxEvent(await readBody(req));
      if (ev) {
        if (ev.eventType === 'call.answered') answered(rec);
        if (ev.eventType === 'streaming.failed') log(`[telnyx] streaming failed: ${ev.failureReason ?? 'unknown reason'}`);
        if (TELNYX_FINAL.has(ev.eventType)) finalStatus(rec, ev.hangupCause ?? 'hangup');
      }
      return json(res, 200, { ok: true }), true;
    }
    return false;
  }

  function onMedia(ws: WebSocket, rec: CallRecord, urlParams: Record<string, string>): void {
    sockets.add(ws);
    const media = o.provider.media!;
    const adapter = media.createAdapter();
    const stt = o.stt!;
    const tts = o.tts!;
    let closed = false;
    const loop = new VoiceLoop({
      provider: name,
      adapter,
      send: (f) => {
        if (ws.readyState === ws.OPEN) ws.send(f, { binary: typeof f !== 'string' });
      },
      hangup: (reason) => {
        log(`[${name}] hanging up: ${reason}`);
        if (rec.callId) void o.provider.hangup(rec.callId).catch((err: unknown) => log(`[${name}] hangup failed: ${err instanceof Error ? err.message : String(err)}`));
        setTimeout(() => ws.close(1000, 'done'), 300).unref?.();
      },
      stt,
      tts,
      session: { ...o.session, defaultLoanId: () => rec.loanId ?? o.defaultLoanId() },
      urlParams: { loan: rec.loanId, ...urlParams },
      borrower: o.borrower,
      callIdHint: rec.callId,
      transcripts: o.transcripts,
      log,
      now,
      onStart: ({ callId }) => {
        rec.streamStartedAt = now();
        rec.callId ??= callId;
        o.connected(callId, rec.loanId);
        if (rec.fallbackReason) o.transcripts.meta(callId, { fallbackReason: rec.fallbackReason });
      },
      onStop: ({ callId }) => {
        if (!closed) o.ended(callId);
      },
    });
    ws.on('message', (data, isBinary) => {
      const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      void loop.receive(isBinary ? buf : buf.toString('utf8'), isBinary);
    });
    ws.on('close', () => {
      closed = true;
      sockets.delete(ws);
      loop.close('socket closed');
      o.ended(rec.callId);
    });
    ws.on('error', () => ws.close());
  }

  return {
    async http(req, res, path) {
      const q = new URL(req.url ?? '/', 'http://local').searchParams;
      try {
        if (name === 'exotel' && path.startsWith('/exotel/')) return await onExotel(req, res, path, q);
        if (name === 'vonage' && path.startsWith('/vonage/')) return await onVonage(req, res, path, q);
        if (name === 'telnyx' && path.startsWith('/telnyx/')) return await onTelnyx(req, res, path, q);
      } catch (err) {
        log(`[${name}] ${path} failed: ${err instanceof Error ? err.message : String(err)}`);
        if (!res.headersSent) json(res, 400, { error: 'bad_request' });
        return true;
      }
      return false;
    },
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
      const media = o.provider.media;
      const path = (req.url ?? '/').split('?')[0];
      if (!media || path !== media.path) return false;
      const refuse = (why: string) => {
        log(`[${name}] refused media socket: ${why}`);
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        socket.destroy();
        return true;
      };
      if (!o.stt || !o.tts) return refuse('no speech-to-text or text-to-speech configured (see docs/PHONE_CALL.md)');
      const rec = o.registry.byToken(media.tokenOf(req));
      if (!rec) return refuse('unknown or missing stream token');
      const q = new URL(req.url ?? '/', 'http://local').searchParams;
      const urlParams: Record<string, string> = {};
      const loan = q.get('loan');
      if (loan && /^\d{1,18}$/.test(loan)) urlParams['loan'] = loan;
      wss.handleUpgrade(req, socket, head, (ws) => onMedia(ws, rec, urlParams));
      return true;
    },
    async close() {
      for (const ws of sockets) ws.terminate();
      wss.close();
    },
  };
}
