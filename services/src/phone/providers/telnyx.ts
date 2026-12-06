/**
 * Telnyx Voice API (Call Control): dial out with bidirectional RTP media streaming over a
 * WebSocket, PCMU 8 kHz both ways.
 *
 * Sources (read Dec 6, 2026):
 * - Media streaming: https://developers.telnyx.com/docs/voice/programmable-voice/media-streaming
 *   Dial with stream_url + stream_track (inbound_track default | outbound_track | both_tracks).
 *   Frames to us: connected, start (start.call_control_id, start.client_state, start.media_format,
 *   stream_id), media (media.track, chunk, timestamp, payload = base64 RTP payload without
 *   headers), dtmf, mark, stop, error (payload.code/title/detail). Frames from us with
 *   stream_bidirectional_mode=rtp: {event:'media', media:{payload}} in chunks of 20 ms to 30 s,
 *   {event:'mark', mark:{name}}, {event:'clear'}. Bidirectional codecs: PCMU 8 kHz (default),
 *   PCMA, G722, OPUS, AMR-WB, L16 16 kHz. Reconnects are on by default and reuse the same
 *   stream_url, so the token in the query must stay valid for the whole call.
 *   Handshake signing: headers telnyx-signature-ed25519 (base64) and telnyx-timestamp (Unix s),
 *   signature over `${telnyx-timestamp}|${stream_url}` (the exact URL, query included), verified
 *   with the account's Ed25519 public key from Mission Control > Keys & Credentials.
 * - Dial: https://developers.telnyx.com/api-reference/call-commands/dial.md
 *   POST https://api.telnyx.com/v2/calls, Bearer API key. Fields used: connection_id, to, from,
 *   stream_url, stream_track, stream_codec (PCMU|PCMA|G722|OPUS|AMR-WB|L16|default),
 *   stream_bidirectional_mode (mp3 default | rtp), stream_bidirectional_codec (PCMU default),
 *   stream_bidirectional_target_legs (both | self default | opposite: which legs hear our audio;
 *   'self' is the dialled leg, the borrower), enable_reconnect (default true), webhook_url,
 *   webhook_url_method (POST default | GET), time_limit_secs (30..43200, default 14400),
 *   timeout_secs (5..600, default 30), client_state (must be valid base64).
 *   Response data.call_control_id. Errors: { errors: [{ code, title, detail }] }.
 * - Hangup: https://developers.telnyx.com/api-reference/call-commands/hangup-call.md
 *   POST /v2/calls/{call_control_id}/actions/hangup. Error 90018 "Call has already ended"
 *   (https://developers.telnyx.com/data/api-errors.json) is treated as success.
 * - Voice webhooks: https://developers.telnyx.com/docs/voice/programmable-voice/voice-api-webhooks.md
 *   { data: { event_type, id, occurred_at, payload: { call_control_id, hangup_cause, failure_reason, ... } } },
 *   signed like the stream handshake but over `${timestamp}|${raw body}`
 *   (https://developers.telnyx.com/docs/development/api-fundamentals/webhooks/receiving-webhooks.md).
 * - Trial accounts: https://developers.telnyx.com/docs/account-setup/levels-and-capabilities/trial.md
 *   Outbound calls only to the one verified number, 2 concurrent calls, 10 minutes per call,
 *   100 outbound calls a day and 10 an hour, and every /v2/calls call is prepended with
 *   "This is an automated call generated on the Telnyx platform, please report any abuse to
 *   fraud@telnyx.com". Pretrial accounts have no Call Control Applications at all
 *   (https://developers.telnyx.com/docs/account-setup/levels-and-capabilities/pretrial.md), so
 *   this carrier needs at least a Trial account.
 *
 * Why PCMU and not L16: PCMU is Telnyx's default bidirectional codec and the native codec of
 * most PSTN legs, so no transcoding happens on the call, and it is one byte per sample, so there
 * is no byte-order question. L16 over RTP is network byte order (big-endian, RFC 3551 section
 * 4.5.11), the opposite of the little-endian PCM16 the rest of this stack (pcm.ts) speaks; getting
 * that wrong produces full-scale noise, and the docs do not restate the order for WebSocket
 * payloads. The cost is 8 kHz narrowband audio, which is what the phone network carries anyway.
 *
 * stream_track is both_tracks (Ash's call: it lets a recording hold both sides), so the adapter
 * drops every outbound-track media frame: that is our own voice coming back and must never reach
 * speech recognition or barge-in detection.
 */
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { aLawDecode, muLawDecode, muLawEncode } from '../audio/g711.js';
import type { MediaAdapter, MediaEndpoint, MediaEvent, OutFrame, PhoneProvider, PlaceCallRequest, PlacedCall } from './types.js';

export const TELNYX_API_BASE = 'https://api.telnyx.com/v2';
export const TELNYX_MEDIA_PATH = '/telnyx/media';
export const TELNYX_EVENT_PATH = '/telnyx/event';
export const TELNYX_SAMPLE_RATE = 8000;
/** Outbound media chunk: 200 ms (docs allow 20 ms to 30 s). One PCMU byte per sample. */
export const TELNYX_CHUNK_SAMPLES = 1600;
/** 20 ms: the shortest chunk Telnyx accepts, and the RTP packet size the tail is padded to. */
export const TELNYX_MIN_CHUNK_SAMPLES = 160;
/** A demo call is capped at 5 minutes (API range 30..43200 s). */
export const TELNYX_TIME_LIMIT_S = 300;
/** Ring for 45 s before giving up (API range 5..600 s). */
export const TELNYX_TIMEOUT_S = 45;
/** Handshake signatures older (or further in the future) than this are refused. */
export const TELNYX_SIGNATURE_TOLERANCE_S = 300;
/** Error code Telnyx returns for a command on a call that already ended. */
export const TELNYX_CALL_ENDED = '90018';

export interface TelnyxConfig {
  apiKey: string;
  /** Call Control Application (Voice API application) id, sent as connection_id. */
  connectionId: string;
  /** E.164 Telnyx number the call comes from. */
  from: string;
  /** Base64 Ed25519 public key (Mission Control > Keys & Credentials > Public Key), or null to skip signature checks. */
  publicKey: string | null;
}

type Env = Record<string, string | undefined>;
const v = (env: Env, k: string) => env[k]?.trim() || null;
const E164 = /^\+[1-9]\d{6,14}$/;

/** Raw 32-byte Ed25519 key from base64, or null. */
function rawEd25519(b64: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const raw = Buffer.from(b64, 'base64');
  return raw.length === 32 ? raw : null;
}

/** Reads TELNYX_* from env. Errors name the variable and where to find it, never its value. */
export function loadTelnyxConfig(env: Env): { ok: true; config: TelnyxConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const need = (k: string, hint: string) => {
    const x = v(env, k);
    if (!x) errors.push(`${k} is missing (${hint})`);
    return x ?? '';
  };
  const apiKey = need('TELNYX_API_KEY', 'Mission Control > Keys & Credentials > API Keys');
  const connectionId = need('TELNYX_CONNECTION_ID', 'Mission Control > Voice > Programmable Voice > your Voice API application id');
  const from = need('TELNYX_FROM', 'your Telnyx number in E.164, for example +13125550100');
  const publicKey = v(env, 'TELNYX_PUBLIC_KEY');
  if (apiKey && /\s/.test(apiKey)) errors.push('TELNYX_API_KEY must not contain spaces');
  if (connectionId && !/^[\w-]{4,64}$/.test(connectionId)) errors.push('TELNYX_CONNECTION_ID is malformed (expected the numeric or uuid application id)');
  if (from && !E164.test(from)) errors.push('TELNYX_FROM must be E.164, for example +13125550100');
  if (publicKey && !rawEd25519(publicKey)) errors.push('TELNYX_PUBLIC_KEY must be the base64 Ed25519 public key (32 bytes) from Mission Control');
  if (errors.length) return { ok: false, errors };
  return { ok: true, config: { apiKey, connectionId, from, publicKey } };
}

const wsBase = (publicUrl: string) => publicUrl.replace(/\/+$/, '').replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');

/** Our stream_url: wss://host/telnyx/media?loan=..&t=<streamToken>. Telnyx signs this exact string. */
export function telnyxStreamUrl(publicUrl: string, req: Pick<PlaceCallRequest, 'loanId' | 'streamToken'>): string {
  const u = new URL(`${wsBase(publicUrl)}${TELNYX_MEDIA_PATH}`);
  u.searchParams.set('loan', req.loanId);
  u.searchParams.set('t', req.streamToken);
  return u.toString();
}

/** Our per-call webhook_url: https://host/telnyx/event?t=<streamToken>. */
export function telnyxWebhookUrl(publicUrl: string, req: Pick<PlaceCallRequest, 'streamToken'>): string {
  const u = new URL(`${publicUrl.replace(/\/+$/, '')}${TELNYX_EVENT_PATH}`);
  u.searchParams.set('t', req.streamToken);
  return u.toString();
}

export interface TelnyxDialBody {
  connection_id: string;
  to: string;
  from: string;
  stream_url: string;
  stream_track: 'both_tracks';
  stream_codec: 'PCMU';
  stream_bidirectional_mode: 'rtp';
  stream_bidirectional_codec: 'PCMU';
  stream_bidirectional_target_legs: 'self';
  enable_reconnect: true;
  webhook_url: string;
  webhook_url_method: 'POST';
  time_limit_secs: number;
  timeout_secs: number;
  client_state: string;
}

/** JSON body for POST /v2/calls. Throws on a non-E.164 destination before any request is made. */
export function telnyxDialBody(config: TelnyxConfig, publicUrl: string, req: PlaceCallRequest): TelnyxDialBody {
  if (!E164.test(req.to)) throw new TelnyxError('Telnyx needs the destination in E.164, for example +919800000000', 0);
  return {
    connection_id: config.connectionId,
    to: req.to,
    from: config.from,
    stream_url: telnyxStreamUrl(publicUrl, req),
    stream_track: 'both_tracks',
    stream_codec: 'PCMU',
    stream_bidirectional_mode: 'rtp',
    stream_bidirectional_codec: 'PCMU',
    stream_bidirectional_target_legs: 'self',
    enable_reconnect: true,
    webhook_url: telnyxWebhookUrl(publicUrl, req),
    webhook_url_method: 'POST',
    time_limit_secs: TELNYX_TIME_LIMIT_S,
    timeout_secs: TELNYX_TIMEOUT_S,
    client_state: Buffer.from(JSON.stringify({ loan: req.loanId }), 'utf8').toString('base64'),
  };
}

export class TelnyxError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'TelnyxError';
  }
}

/** Maps { errors: [{ code, title, detail }] } to a TelnyxError. Never echoes the API key. */
export async function telnyxError(res: Response): Promise<TelnyxError> {
  let message = `Telnyx answered ${res.status}`;
  let code: string | null = null;
  try {
    const j = JSON.parse(await res.text()) as { errors?: Array<{ code?: unknown; title?: unknown; detail?: unknown }> };
    const e = Array.isArray(j.errors) ? j.errors[0] : undefined;
    if (e) {
      const title = typeof e.title === 'string' ? e.title : '';
      const detail = typeof e.detail === 'string' ? e.detail : '';
      if (title || detail) message = `Telnyx ${res.status}: ${[title, detail].filter(Boolean).join(': ')}`;
      if (typeof e.code === 'string' || typeof e.code === 'number') code = String(e.code);
    }
  } catch {
    // no JSON body
  }
  return new TelnyxError(message.slice(0, 300), res.status, code);
}

// ---------------------------------------------------------------------------
// Signature verification (stream handshake)
// ---------------------------------------------------------------------------

/** DER SubjectPublicKeyInfo prefix for an Ed25519 key (OID 1.3.101.112); the raw 32 bytes follow. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export interface TelnyxSignatureInput {
  /** Base64 Ed25519 public key (raw 32 bytes). */
  publicKey: string;
  /** telnyx-signature-ed25519 header (base64). */
  signature: string | null | undefined;
  /** telnyx-timestamp header (Unix seconds). */
  timestamp: string | null | undefined;
  /** The exact signed text after `${timestamp}|`: the stream_url for the handshake, the raw body for webhooks. */
  signedText: string;
  /** Current Unix time in seconds (tests inject it). */
  nowS?: number;
  toleranceS?: number;
}

/** True when the Ed25519 signature over `${timestamp}|${signedText}` is valid and fresh. Never throws. */
export function verifyTelnyxSignature(i: TelnyxSignatureInput): boolean {
  try {
    if (!i.signature || !i.timestamp || !/^\d{1,12}$/.test(i.timestamp)) return false;
    const now = i.nowS ?? Math.floor(Date.now() / 1000);
    if (Math.abs(now - Number(i.timestamp)) > (i.toleranceS ?? TELNYX_SIGNATURE_TOLERANCE_S)) return false;
    const raw = rawEd25519(i.publicKey);
    if (!raw) return false;
    const sig = Buffer.from(i.signature, 'base64');
    if (sig.length !== 64) return false;
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
    return cryptoVerify(null, Buffer.from(`${i.timestamp}|${i.signedText}`, 'utf8'), key, sig);
  } catch {
    return false;
  }
}

/** The handshake check: signature over `${telnyx-timestamp}|${stream_url}`. */
export function verifyTelnyxStreamSignature(i: Omit<TelnyxSignatureInput, 'signedText'> & { streamUrl: string }): boolean {
  const { streamUrl, ...rest } = i;
  return verifyTelnyxSignature({ ...rest, signedText: streamUrl });
}

const header = (req: IncomingMessage, name: string): string | null => {
  const h = req.headers[name];
  return typeof h === 'string' ? h : Array.isArray(h) ? (h[0] ?? null) : null;
};

export interface TelnyxMediaOptions {
  publicUrl: string;
  publicKey: string | null;
  /** Unix seconds; tests inject it. */
  now?: () => number;
}

/**
 * Media endpoint. tokenOf returns query `t`; when a public key is configured it also requires a
 * valid, fresh telnyx-signature-ed25519 over `${telnyx-timestamp}|${stream_url}`, rebuilding
 * stream_url from our public origin plus the request target Telnyx asked for.
 */
export function telnyxMediaEndpoint(o: TelnyxMediaOptions): MediaEndpoint {
  return {
    path: TELNYX_MEDIA_PATH,
    tokenOf(req: IncomingMessage) {
      const target = req.url ?? '/';
      const t = new URL(target, 'http://local').searchParams.get('t');
      if (!t) return null;
      if (!o.publicKey) return t;
      const streamUrl = `${wsBase(new URL(o.publicUrl).origin)}${target}`;
      const ok = verifyTelnyxStreamSignature({
        publicKey: o.publicKey,
        signature: header(req, 'telnyx-signature-ed25519'),
        timestamp: header(req, 'telnyx-timestamp'),
        streamUrl,
        ...(o.now ? { nowS: o.now() } : {}),
      });
      return ok ? t : null;
    },
    createAdapter: () => new TelnyxAdapter(),
  };
}

// ---------------------------------------------------------------------------
// REST provider
// ---------------------------------------------------------------------------

export interface TelnyxProviderOptions {
  config: TelnyxConfig;
  publicUrl: string;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  /** Unix seconds for signature checks; tests inject it. */
  now?: () => number;
}

export function createTelnyxProvider(o: TelnyxProviderOptions): PhoneProvider {
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  const log = o.log ?? ((l: string) => console.info(l));
  const headers = {
    authorization: `Bearer ${o.config.apiKey}`,
    'content-type': 'application/json',
    accept: 'application/json',
  };

  return {
    name: 'telnyx',
    async placeCall(req): Promise<PlacedCall> {
      const body = telnyxDialBody(o.config, o.publicUrl, req);
      const res = await fetchImpl(`${TELNYX_API_BASE}/calls`, { method: 'POST', headers, body: JSON.stringify(body) });
      if (!res.ok) throw await telnyxError(res);
      let callId: unknown;
      try {
        callId = ((await res.json()) as { data?: { call_control_id?: unknown } }).data?.call_control_id;
      } catch {
        callId = undefined;
      }
      if (typeof callId !== 'string' || !callId || callId.length > 256) throw new TelnyxError('Telnyx returned no call_control_id', res.status);
      log(`[telnyx] mode=stream (bidirectional RTP, PCMU 8 kHz) call ${callId.slice(-6)}`);
      return { callId, mode: 'stream' };
    },
    async hangup(callId: string) {
      const res = await fetchImpl(`${TELNYX_API_BASE}/calls/${encodeURIComponent(callId)}/actions/hangup`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      if (res.ok) return;
      const err = await telnyxError(res);
      if (err.code === TELNYX_CALL_ENDED) return;
      throw err;
    },
    media: telnyxMediaEndpoint({ publicUrl: o.publicUrl, publicKey: o.config.publicKey, ...(o.now ? { now: o.now } : {}) }),
  };
}

// ---------------------------------------------------------------------------
// Media WebSocket adapter
// ---------------------------------------------------------------------------

const str = (x: unknown, max = 256) => (typeof x === 'string' && x.length <= max ? x : null);
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** client_state (base64 JSON) to string params. Anything else gives {}. */
export function decodeClientState(b64: unknown): Record<string, string> {
  const params: Record<string, string> = {};
  if (typeof b64 !== 'string' || b64.length > 4096) return params;
  try {
    const j = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')) as unknown;
    if (!isObj(j)) return params;
    for (const [k, val] of Object.entries(j)) if (typeof val === 'string' && k.length <= 64 && val.length <= 256) params[k] = val;
  } catch {
    // not JSON
  }
  return params;
}

const INBOUND_TRACKS = new Set(['inbound', 'inbound_track']);

export class TelnyxAdapter implements MediaAdapter {
  readonly sampleRate = TELNYX_SAMPLE_RATE;
  /** Codec of the frames Telnyx sends us (start.media_format.encoding). We ask for PCMU. */
  private inbound: 'PCMU' | 'PCMA' = 'PCMU';

  receive(data: Buffer | string, isBinary: boolean): MediaEvent[] {
    if (isBinary && typeof data !== 'string') return [];
    let m: Record<string, unknown>;
    try {
      const x = JSON.parse(typeof data === 'string' ? data : data.toString('utf8')) as unknown;
      if (!isObj(x)) return [];
      m = x;
    } catch {
      return [];
    }
    const obj = (k: string) => (isObj(m[k]) ? (m[k] as Record<string, unknown>) : null);
    switch (m['event']) {
      case 'connected':
        return [];
      case 'start': {
        const s = obj('start');
        if (!s) return [];
        const fmt = isObj(s['media_format']) ? s['media_format'] : {};
        this.inbound = fmt['encoding'] === 'PCMA' ? 'PCMA' : 'PCMU';
        return [
          {
            type: 'start',
            callId: str(s['call_control_id']),
            streamId: str(m['stream_id'], 128),
            sampleRate: this.sampleRate,
            params: decodeClientState(s['client_state']),
            from: str(s['from'], 64),
            to: str(s['to'], 64),
          },
        ];
      }
      case 'media': {
        const md = obj('media');
        if (!md || !INBOUND_TRACKS.has(md['track'] as string)) return []; // our own outbound audio, or no track
        const p = str(md['payload'], 400_000);
        if (!p) return [];
        const bytes = Buffer.from(p, 'base64');
        if (!bytes.length) return [];
        return [{ type: 'audio', pcm: this.inbound === 'PCMA' ? aLawDecode(bytes) : muLawDecode(bytes) }];
      }
      case 'dtmf': {
        const d = str(obj('dtmf')?.['digit'], 4);
        return d && /^[0-9*#A-D]$/.test(d) ? [{ type: 'dtmf', digit: d }] : [];
      }
      case 'mark': {
        const n = str(obj('mark')?.['name'], 128);
        return n ? [{ type: 'mark', name: n }] : [];
      }
      case 'stop':
        return [{ type: 'stop', reason: 'stopped' }];
      case 'error': {
        const p = obj('payload');
        const code = typeof p?.['code'] === 'number' || typeof p?.['code'] === 'string' ? String(p['code']) : null;
        const title = str(p?.['title'], 128);
        const detail = str(p?.['detail'], 512);
        const text = [title, detail].filter(Boolean).join(': ') || 'stream error';
        return [{ type: 'error', message: code ? `Telnyx ${code} ${text}` : `Telnyx ${text}` }];
      }
      default:
        return [];
    }
  }

  /** PCM16 at 8 kHz to PCMU media frames of 200 ms; the tail is padded with silence to a whole 20 ms packet. */
  audio(pcm: Int16Array): OutFrame[] {
    const out: OutFrame[] = [];
    for (let i = 0; i < pcm.length; i += TELNYX_CHUNK_SAMPLES) {
      let chunk = pcm.subarray(i, i + TELNYX_CHUNK_SAMPLES);
      const rem = chunk.length % TELNYX_MIN_CHUNK_SAMPLES;
      if (rem) {
        const padded = new Int16Array(chunk.length + TELNYX_MIN_CHUNK_SAMPLES - rem);
        padded.set(chunk);
        chunk = padded;
      }
      out.push(JSON.stringify({ event: 'media', media: { payload: muLawEncode(chunk).toString('base64') } }));
    }
    return out;
  }

  mark(name: string): OutFrame[] {
    return [JSON.stringify({ event: 'mark', mark: { name } })];
  }

  clear(): OutFrame[] {
    return [JSON.stringify({ event: 'clear' })];
  }
}

// ---------------------------------------------------------------------------
// Voice webhooks
// ---------------------------------------------------------------------------

export const TELNYX_WEBHOOK_EVENTS = [
  'call.initiated',
  'call.answered',
  'call.hangup',
  'streaming.started',
  'streaming.stopped',
  'streaming.failed',
] as const;
export type TelnyxWebhookEventType = (typeof TELNYX_WEBHOOK_EVENTS)[number];

export interface TelnyxEvent {
  eventType: TelnyxWebhookEventType;
  callId: string;
  hangupCause?: string;
  failureReason?: string;
}

/** A Voice API webhook body (object or raw JSON text) to the fields we act on, or null. */
export function parseTelnyxEvent(body: unknown): TelnyxEvent | null {
  let b = body;
  if (typeof b === 'string' || Buffer.isBuffer(b)) {
    try {
      b = JSON.parse(b.toString()) as unknown;
    } catch {
      return null;
    }
  }
  if (!isObj(b) || !isObj(b['data'])) return null;
  const d = b['data'];
  const eventType = d['event_type'];
  if (typeof eventType !== 'string' || !(TELNYX_WEBHOOK_EVENTS as readonly string[]).includes(eventType)) return null;
  const p = isObj(d['payload']) ? d['payload'] : null;
  const callId = str(p?.['call_control_id']);
  if (!callId) return null;
  const ev: TelnyxEvent = { eventType: eventType as TelnyxWebhookEventType, callId };
  const hc = str(p?.['hangup_cause'], 128);
  if (hc && eventType === 'call.hangup') ev.hangupCause = hc;
  const fr = str(p?.['failure_reason'], 256);
  if (fr && eventType === 'streaming.failed') ev.failureReason = fr;
  return ev;
}
