/**
 * Vonage Voice API: place an outbound call whose inline NCCO connects the callee to our WebSocket
 * (audio/l16;rate=16000), then translate Vonage's WebSocket protocol into neutral media events.
 *
 * Sources (checked Dec 6, 2026):
 * - WebSockets guide: https://developer.vonage.com/en/voice/voice-api/concepts/websockets
 *   Binary messages are raw 16-bit signed little-endian PCM at the content-type rate, each about
 *   20 ms. Text messages are JSON. Inbound: websocket:connected (content-type plus our custom
 *   headers as top-level fields), websocket:notify (echoes our payload), websocket:cleared,
 *   websocket:dtmf {digit, duration}. Outbound: binary audio, {"action":"clear"},
 *   {"action":"notify","payload":{...}}. Vonage buffers up to 3072 outbound packets (~60 s).
 *   authorization {type:'custom', value} is sent verbatim as the handshake Authorization header.
 * - Frame size: https://api.support.vonage.com/hc/en-us/articles/13557658383900-Intermittent-WebSocket-Disconnections
 *   Each message must be a 20 ms sample: 320 bytes at 8 kHz, 640 bytes at 16 kHz. Odd sizes cause
 *   disconnects, so audio() always emits exact frames and pads the last one with silence.
 * - NCCO reference: https://developer.vonage.com/en/voice/voice-api/ncco-reference
 *   connect: endpoint (max one), from, eventType, timeout (1..120, default 60), limit (max 7200),
 *   eventUrl (MUST be an array), eventMethod (default POST). websocket endpoint: uri,
 *   content-type (audio/l16;rate=16000 or audio/l16;rate=8000), headers (<= 2000 bytes),
 *   authorization {type:'vonage'|'custom', value}.
 * - Create call: https://developer.vonage.com/en/api/voice#createCall
 *   (OpenAPI: https://developer.vonage.com/api/v1/developer/api/file/voice?format=json)
 *   POST https://api.nexmo.com/v1/calls, Bearer JWT. to[] {type:'phone', number: digits 7..15,
 *   no +}, from {type:'phone', number}, ncco[] or answer_url[], event_url[], event_method,
 *   length_timer (1..86400, default 7200), ringing_timer (1..120, default 60).
 *   201 -> {uuid, status, direction, conversation_uuid}.
 * - Update call: same spec, PUT https://api.nexmo.com/v1/calls/{uuid} {action:'hangup'} -> 204.
 * - JWT: https://developer.vonage.com/en/getting-started/concepts/authentication#json-web-tokens
 *   Header alg RS256, typ JWT. Claims application_id, iat, jti, optional nbf, exp
 *   (30 s .. 24 h after iat, default 15 min).
 * - Applications API v2: https://developer.vonage.com/en/api/application.v2
 *   (OpenAPI: https://developer.vonage.com/api/v1/developer/api/file/application.v2?format=json)
 *   POST https://api.nexmo.com/v2/applications, HTTP Basic api_key:api_secret, body {name,
 *   capabilities.voice.webhooks.{answer_url,event_url}.{address,http_method}}. The 201 response
 *   carries keys.private_key once, when Vonage generates the key pair.
 *   Errors are RFC 7807 style {type, title, detail, invalid_parameters?, instance}.
 * - Trial accounts: https://developer.vonage.com/en/voice/voice-api/getting-started and
 *   https://api.support.vonage.com/hc/en-us/articles/212554438-What-are-the-limitations-of-a-trial-account
 *   Use caller id 123456789; trial voice calls can only go to the number you registered with.
 * - Event webhook: https://developer.vonage.com/en/voice/voice-api/webhook-reference
 *   {from, to, uuid, conversation_uuid, status, direction, timestamp, ...}.
 */
import { createPrivateKey, randomUUID, sign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pcmFromBuffer, pcmToBuffer } from '../audio/pcm.js';
import type { MediaAdapter, MediaEndpoint, MediaEvent, OutFrame, PhoneProvider, PlaceCallRequest, PlacedCall } from './types.js';

export const VONAGE_API = 'https://api.nexmo.com';
export const VONAGE_CALLS_URL = `${VONAGE_API}/v1/calls`;
export const VONAGE_APPLICATIONS_URL = `${VONAGE_API}/v2/applications`;
/** Documented caller id for trial accounts (getting-started guide). */
export const VONAGE_TRIAL_FROM = '123456789';
/** NCCO websocket content-type rates (NCCO reference). */
export const VONAGE_SAMPLE_RATES = [8000, 16000] as const;
export type VonageSampleRate = (typeof VONAGE_SAMPLE_RATES)[number];
/** We cap a demo call at 5 minutes (Vonage allows up to 86400 s). */
export const VONAGE_LENGTH_TIMER_S = 300;
/** Seconds of ringing before Vonage gives up (1..120). */
export const VONAGE_RINGING_TIMER_S = 45;
/** Call states after which nothing else happens on the leg (webhook reference). */
export const VONAGE_FINAL_STATUSES: ReadonlySet<string> = new Set(['completed', 'failed', 'unanswered', 'busy', 'timeout', 'rejected', 'cancelled']);
export const VONAGE_STATUSES = [
  'started',
  'ringing',
  'answered',
  'machine',
  'human',
  'completed',
  'failed',
  'unanswered',
  'busy',
  'timeout',
  'rejected',
  'cancelled',
  'disconnected',
  'reconnecting',
  'reconnected',
] as const;

/** Repo root: this file lives in services/{src,dist}/phone/providers. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
export const VONAGE_KEY_FILE = '.secrets/vonage-private.key';

export interface VonageConfig {
  apiKey: string | null;
  apiSecret: string | null;
  applicationId: string | null;
  /** PEM text, read from VONAGE_PRIVATE_KEY_PATH or VONAGE_PRIVATE_KEY. */
  privateKeyPem: string | null;
  /** Caller id digits, no +. */
  from: string;
  /** True when application id and private key are set, so calls can be placed now. */
  canCall: boolean;
}

type Env = Record<string, string | undefined>;
const v = (env: Env, k: string) => env[k]?.trim() || null;
const APP_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isPem = (s: string) => /-----BEGIN (RSA )?PRIVATE KEY-----[\s\S]+-----END (RSA )?PRIVATE KEY-----/.test(s);

export interface LoadVonageOptions {
  /** Relative VONAGE_PRIVATE_KEY_PATH values resolve against this (default: repo root). */
  baseDir?: string;
  readFile?: (path: string) => string;
}

/** Reads VONAGE_* from env. Errors name the variable and where to find it; they never echo a key. */
export function loadVonageConfig(env: Env, o: LoadVonageOptions = {}): { ok: true; config: VonageConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const readFile = o.readFile ?? ((p: string) => readFileSync(p, 'utf8'));
  const apiKey = v(env, 'VONAGE_API_KEY');
  const apiSecret = v(env, 'VONAGE_API_SECRET');
  const applicationId = v(env, 'VONAGE_APPLICATION_ID');
  const keyPath = v(env, 'VONAGE_PRIVATE_KEY_PATH');
  const keyInline = v(env, 'VONAGE_PRIVATE_KEY');

  if (apiKey && !/^[0-9a-zA-Z]{6,32}$/.test(apiKey)) errors.push('VONAGE_API_KEY is malformed (dashboard.vonage.com > API settings shows an 8-character key)');
  if (apiKey && !apiSecret) errors.push('VONAGE_API_SECRET is missing (same page as the API key)');
  if (apiSecret && !apiKey) errors.push('VONAGE_API_KEY is missing (Vonage dashboard > API settings)');
  if (applicationId && !APP_ID_RE.test(applicationId)) errors.push('VONAGE_APPLICATION_ID must be the application UUID (dashboard > Applications)');

  let privateKeyPem: string | null = null;
  if (keyPath) {
    const full = isAbsolute(keyPath) ? keyPath : resolve(o.baseDir ?? REPO_ROOT, keyPath);
    try {
      privateKeyPem = readFile(full);
    } catch {
      errors.push(`VONAGE_PRIVATE_KEY_PATH points to a file that cannot be read (${keyPath})`);
    }
  } else if (keyInline) {
    privateKeyPem = keyInline.replace(/\\n/g, '\n');
  }
  if (privateKeyPem !== null && !isPem(privateKeyPem)) {
    errors.push(`${keyPath ? 'VONAGE_PRIVATE_KEY_PATH' : 'VONAGE_PRIVATE_KEY'} is not a PEM private key (expected -----BEGIN PRIVATE KEY-----)`);
    privateKeyPem = null;
  }

  if (applicationId && !privateKeyPem && !keyPath && !keyInline) errors.push('VONAGE_APPLICATION_ID needs VONAGE_PRIVATE_KEY_PATH (the private.key file) or VONAGE_PRIVATE_KEY');
  if ((keyPath || keyInline) && !applicationId && !(apiKey && apiSecret)) errors.push('VONAGE_PRIVATE_KEY needs VONAGE_APPLICATION_ID (the application it belongs to)');
  if (!applicationId && !apiKey && !apiSecret && !keyPath && !keyInline) {
    errors.push('Vonage is not configured: set VONAGE_APPLICATION_ID + VONAGE_PRIVATE_KEY_PATH, or VONAGE_API_KEY + VONAGE_API_SECRET so the app can be created');
  }

  const fromRaw = v(env, 'VONAGE_FROM') ?? VONAGE_TRIAL_FROM;
  const from = fromRaw.replace(/^\+/, '');
  if (!/^\d{6,15}$/.test(from)) errors.push('VONAGE_FROM must be digits (your Vonage number, or 123456789 on a trial account)');

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    config: { apiKey, apiSecret, applicationId, privateKeyPem, from, canCall: Boolean(applicationId && privateKeyPem) },
  };
}

// ---------------------------------------------------------------------------
// JWT (RS256, node:crypto only)
// ---------------------------------------------------------------------------

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export interface VonageJwtOptions {
  applicationId: string;
  privateKeyPem: string;
  /** Milliseconds since epoch (default Date.now()). */
  now?: number;
  /** Lifetime in seconds: 30..86400 per the docs. */
  ttlS?: number;
  jti?: string;
}

export function vonageJwt({ applicationId, privateKeyPem, now = Date.now(), ttlS = 900, jti = randomUUID() }: VonageJwtOptions): string {
  if (!(ttlS >= 30 && ttlS <= 86400)) throw new RangeError('Vonage JWT ttl must be between 30 seconds and 24 hours');
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ application_id: applicationId, iat, jti, exp: iat + Math.floor(ttlS) }));
  const data = `${header}.${payload}`;
  const sig = sign('RSA-SHA256', Buffer.from(data), createPrivateKey(privateKeyPem));
  return `${data}.${b64url(sig)}`;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class VonageError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly title: string | null = null,
    readonly detail: string | null = null,
  ) {
    super(message);
    this.name = 'VonageError';
  }
}

const SECRETISH = /(eyJ[\w-]+\.[\w-]+\.[\w-]+|-----BEGIN[\s\S]*?-----END[^-]*-----|Bearer\s+\S+|Basic\s+\S+)/g;
const scrub = (s: string) => s.replace(SECRETISH, '[redacted]');

/** Maps a failed response to a VonageError with Vonage's title/detail. Never echoes credentials. */
export async function vonageError(res: Response, what = 'Vonage'): Promise<VonageError> {
  let title: string | null = null;
  let detail: string | null = null;
  try {
    const j = JSON.parse(await res.text()) as Record<string, unknown>;
    title = typeof j['title'] === 'string' ? j['title'] : typeof j['error_title'] === 'string' ? j['error_title'] : null;
    detail = typeof j['detail'] === 'string' ? j['detail'] : null;
    const inv = j['invalid_parameters'];
    if (Array.isArray(inv) && inv.length) {
      const parts = inv
        .map((p) => (p && typeof p === 'object' ? `${String((p as Record<string, unknown>)['name'] ?? '?')}: ${String((p as Record<string, unknown>)['reason'] ?? '?')}` : null))
        .filter(Boolean);
      if (parts.length) detail = `${detail ?? 'invalid parameters'} (${parts.join('; ')})`;
    }
  } catch {
    // empty or non-JSON body
  }
  title = title && scrub(title).slice(0, 120);
  detail = detail && scrub(detail).slice(0, 300);
  const msg = `${what} answered ${res.status}${title ? `: ${title}` : ''}${detail ? ` (${detail})` : ''}`;
  return new VonageError(msg.slice(0, 400), res.status, title, detail);
}

// ---------------------------------------------------------------------------
// Applications API v2
// ---------------------------------------------------------------------------

export interface CreateVonageApplicationOptions {
  apiKey: string;
  apiSecret: string;
  name: string;
  answerUrl: string;
  eventUrl: string;
  fetchImpl?: typeof fetch;
}

/** Body for POST /v2/applications with the voice capability. Vonage generates the key pair. */
export function vonageApplicationBody(o: Pick<CreateVonageApplicationOptions, 'name' | 'answerUrl' | 'eventUrl'>) {
  return {
    name: o.name,
    capabilities: {
      voice: {
        webhooks: {
          answer_url: { address: o.answerUrl, http_method: 'POST' },
          event_url: { address: o.eventUrl, http_method: 'POST' },
        },
      },
    },
  };
}

export async function createVonageApplication(o: CreateVonageApplicationOptions): Promise<{ id: string; privateKeyPem: string }> {
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  const res = await fetchImpl(VONAGE_APPLICATIONS_URL, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${o.apiKey}:${o.apiSecret}`).toString('base64')}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(vonageApplicationBody(o)),
  });
  if (!res.ok) throw await vonageError(res, 'Vonage Applications API');
  let j: { id?: unknown; keys?: { private_key?: unknown } };
  try {
    j = (await res.json()) as typeof j;
  } catch {
    throw new VonageError('Vonage Applications API returned a body that is not JSON', res.status);
  }
  const id = typeof j.id === 'string' && APP_ID_RE.test(j.id) ? j.id : null;
  const privateKeyPem = typeof j.keys?.private_key === 'string' && isPem(j.keys.private_key) ? j.keys.private_key : null;
  if (!id) throw new VonageError('Vonage Applications API returned no application id', res.status);
  if (!privateKeyPem) throw new VonageError('Vonage Applications API returned no private key', res.status);
  return { id, privateKeyPem };
}

export interface EnsureVonageApplicationOptions extends CreateVonageApplicationOptions {
  /** Directory that holds .secrets/ (default: repo root). */
  repoRoot?: string;
}

/**
 * Creates the application and writes its private key to <repo>/.secrets/vonage-private.key (mode 600,
 * gitignored). Returns the id and the path to put in VONAGE_PRIVATE_KEY_PATH; never the key.
 */
export async function ensureVonageApplication(o: EnsureVonageApplicationOptions): Promise<{ id: string; privateKeyPath: string }> {
  const { id, privateKeyPem } = await createVonageApplication(o);
  const root = o.repoRoot ?? REPO_ROOT;
  const full = resolve(root, VONAGE_KEY_FILE);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, privateKeyPem, { encoding: 'utf8', mode: 0o600 });
  return { id, privateKeyPath: VONAGE_KEY_FILE };
}

// ---------------------------------------------------------------------------
// Call placement
// ---------------------------------------------------------------------------

const wsBase = (publicUrl: string) => publicUrl.replace(/\/+$/, '').replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
const httpBase = (publicUrl: string) => publicUrl.replace(/\/+$/, '');

/** Our event webhook: <publicUrl>/vonage/event?loan=..&t=<token>. */
export function vonageEventUrl(publicUrl: string, req: PlaceCallRequest): string {
  const u = new URL(`${httpBase(publicUrl)}/vonage/event`);
  u.searchParams.set('loan', req.loanId);
  u.searchParams.set('t', req.streamToken);
  return u.toString();
}

/** Our media socket: wss://host/vonage/media?loan=.. (the token travels in the Authorization header). */
export function vonageMediaUri(publicUrl: string, req: PlaceCallRequest): string {
  const u = new URL(`${wsBase(publicUrl)}/vonage/media`);
  u.searchParams.set('loan', req.loanId);
  return u.toString();
}

export function vonageNcco(publicUrl: string, req: PlaceCallRequest, rate: VonageSampleRate = 16000, from: string = VONAGE_TRIAL_FROM) {
  if (!VONAGE_SAMPLE_RATES.includes(rate)) throw new RangeError('Vonage websockets take audio/l16 at 8000 or 16000 Hz');
  return [
    {
      action: 'connect',
      eventUrl: [vonageEventUrl(publicUrl, req)],
      eventMethod: 'POST',
      from,
      limit: VONAGE_LENGTH_TIMER_S,
      endpoint: [
        {
          type: 'websocket',
          uri: vonageMediaUri(publicUrl, req),
          'content-type': `audio/l16;rate=${rate}`,
          headers: { loan: req.loanId },
          authorization: { type: 'custom', value: `Bearer ${req.streamToken}` },
        },
      ],
    },
  ];
}

const digits = (n: string) => n.replace(/[^\d]/g, '');

/** Body for POST /v1/calls with the NCCO inline. */
export function vonageCallBody(config: Pick<VonageConfig, 'from'>, publicUrl: string, req: PlaceCallRequest, rate: VonageSampleRate = 16000) {
  const to = digits(req.to);
  if (!/^\d{7,15}$/.test(to)) throw new VonageError('Vonage needs the destination as 7 to 15 digits (E.164 without +)', 400);
  return {
    to: [{ type: 'phone', number: to }],
    from: { type: 'phone', number: config.from },
    ncco: vonageNcco(publicUrl, req, rate, config.from),
    event_url: [vonageEventUrl(publicUrl, req)],
    event_method: 'POST',
    length_timer: VONAGE_LENGTH_TIMER_S,
    ringing_timer: VONAGE_RINGING_TIMER_S,
  };
}

export interface VonageProviderOptions {
  config: VonageConfig;
  publicUrl: string;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  sampleRate?: VonageSampleRate;
  now?: () => number;
}

export function createVonageProvider(o: VonageProviderOptions): PhoneProvider & { readonly media: MediaEndpoint } {
  const { applicationId, privateKeyPem } = o.config;
  if (!applicationId || !privateKeyPem) {
    throw new Error('Vonage needs VONAGE_APPLICATION_ID and VONAGE_PRIVATE_KEY_PATH to place calls (run the application setup first)');
  }
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  const log = o.log ?? ((l: string) => console.info(l));
  const rate = o.sampleRate ?? 16000;
  const now = o.now ?? Date.now;
  const auth = () => `Bearer ${vonageJwt({ applicationId, privateKeyPem, now: now() })}`;

  return {
    name: 'vonage',
    async placeCall(req): Promise<PlacedCall> {
      const res = await fetchImpl(VONAGE_CALLS_URL, {
        method: 'POST',
        headers: { authorization: auth(), 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(vonageCallBody(o.config, o.publicUrl, req, rate)),
      });
      if (!res.ok) throw await vonageError(res, 'Vonage Voice API');
      let uuid: unknown;
      try {
        uuid = ((await res.json()) as { uuid?: unknown }).uuid;
      } catch {
        uuid = undefined;
      }
      if (typeof uuid !== 'string' || !/^[\w-]{8,64}$/.test(uuid)) throw new VonageError('Vonage returned no call uuid', res.status);
      log(`[vonage] mode=stream (websocket audio/l16;rate=${rate}) call ${uuid.slice(-6)}`);
      return { callId: uuid, mode: 'stream' };
    },
    async hangup(callId: string) {
      const res = await fetchImpl(`${VONAGE_CALLS_URL}/${encodeURIComponent(callId)}`, {
        method: 'PUT',
        headers: { authorization: auth(), 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ action: 'hangup' }),
      });
      if (!res.ok) throw await vonageError(res, 'Vonage Voice API');
    },
    media: vonageMediaEndpoint(rate),
  };
}

// ---------------------------------------------------------------------------
// Event webhook
// ---------------------------------------------------------------------------

export interface VonageEvent {
  callId: string;
  status: string;
  conversationUuid: string | null;
}

export function parseVonageEvent(body: unknown): VonageEvent | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const uuid = typeof b['uuid'] === 'string' && /^[\w-]{8,64}$/.test(b['uuid']) ? b['uuid'] : null;
  const status = typeof b['status'] === 'string' && /^[a-z_]{2,32}$/.test(b['status']) ? b['status'] : null;
  if (!uuid || !status) return null;
  const conv = typeof b['conversation_uuid'] === 'string' && b['conversation_uuid'].length <= 80 ? b['conversation_uuid'] : null;
  return { callId: uuid, status, conversationUuid: conv };
}

// ---------------------------------------------------------------------------
// Media WebSocket
// ---------------------------------------------------------------------------

/** The token from `Authorization: Bearer <token>` (NCCO custom authorization), else query `t`. */
export function vonageTokenOf(req: IncomingMessage): string | null {
  const h = req.headers?.authorization;
  const m = typeof h === 'string' ? /^Bearer\s+(\S{1,512})$/i.exec(h.trim()) : null;
  if (m) return m[1]!;
  try {
    return new URL(req.url ?? '/', 'http://local').searchParams.get('t');
  } catch {
    return null;
  }
}

export function vonageMediaEndpoint(rate: VonageSampleRate = 16000): MediaEndpoint {
  return {
    path: '/vonage/media',
    tokenOf: vonageTokenOf,
    createAdapter: () => new VonageAdapter(rate),
  };
}

/** Bytes in one 20 ms frame of PCM16 mono: 640 at 16 kHz, 320 at 8 kHz. */
export const vonageFrameBytes = (sampleRate: number) => (sampleRate / 50) * 2;

const rateOf = (ct: unknown): number | null => {
  if (typeof ct !== 'string') return null;
  const m = /^audio\/l16;\s*rate=(\d+)$/i.exec(ct.trim());
  return m ? Number(m[1]) : null;
};

export class VonageAdapter implements MediaAdapter {
  sampleRate: number;

  constructor(rate: VonageSampleRate = 16000) {
    this.sampleRate = rate;
  }

  receive(data: Buffer | string, isBinary: boolean): MediaEvent[] {
    try {
      if (isBinary) {
        if (typeof data === 'string' || data.length < 2) return [];
        return [{ type: 'audio', pcm: pcmFromBuffer(data) }];
      }
      const x = JSON.parse(typeof data === 'string' ? data : data.toString('utf8')) as unknown;
      if (!x || typeof x !== 'object' || Array.isArray(x)) return [];
      const m = x as Record<string, unknown>;
      switch (m['event']) {
        case 'websocket:connected': {
          const r = rateOf(m['content-type']);
          if (r && (VONAGE_SAMPLE_RATES as readonly number[]).includes(r)) this.sampleRate = r;
          const params: Record<string, string> = {};
          for (const [k, val] of Object.entries(m)) {
            if (k === 'event' || k === 'content-type') continue;
            if (typeof val === 'string' && k.length <= 64 && val.length <= 256) params[k] = val;
          }
          const s = (k: string, max: number) => (typeof m[k] === 'string' && (m[k] as string).length <= max ? (m[k] as string) : null);
          return [{ type: 'start', callId: s('uuid', 128), streamId: null, sampleRate: this.sampleRate, params, from: s('from', 32), to: s('to', 32) }];
        }
        case 'websocket:notify': {
          const p = m['payload'];
          const name = p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>)['name'] : null;
          return typeof name === 'string' && name.length <= 128 ? [{ type: 'mark', name }] : [];
        }
        case 'websocket:cleared':
          return [{ type: 'cleared' }];
        case 'websocket:dtmf': {
          const d = m['digit'];
          return typeof d === 'string' && /^[0-9*#]$/.test(d) ? [{ type: 'dtmf', digit: d }] : [];
        }
        default:
          return [];
      }
    } catch {
      return [];
    }
  }

  /** Exact 20 ms binary frames; the last one is padded with silence (Vonage drops odd sizes). */
  audio(pcm: Int16Array): OutFrame[] {
    const per = vonageFrameBytes(this.sampleRate) / 2;
    const out: OutFrame[] = [];
    for (let i = 0; i < pcm.length; i += per) {
      let chunk = pcm.subarray(i, i + per);
      if (chunk.length < per) {
        const padded = new Int16Array(per);
        padded.set(chunk);
        chunk = padded;
      }
      out.push(pcmToBuffer(chunk));
    }
    return out;
  }

  mark(name: string): OutFrame[] {
    return [JSON.stringify({ action: 'notify', payload: { name } })];
  }

  clear(): OutFrame[] {
    return [JSON.stringify({ action: 'clear' })];
  }
}
