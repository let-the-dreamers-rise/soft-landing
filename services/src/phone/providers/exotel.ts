/**
 * Exotel (India): AgentStream bidirectional WebSocket, with an Exotel call flow (Gather + Passthru
 * applets, DTMF turns) as the fallback when AgentStream is not enabled on the account.
 *
 * Sources (checked Dec 6, 2026):
 * - Connect Voice AI: https://developer.exotel.com/docs/agentstream/connect-voice-ai
 *   POST https://<subdomain>/v1/Accounts/<sid>/Calls/connect, HTTP Basic api_key:api_token.
 *   Required From (the number to dial), CallerId (ExoPhone), StreamUrl (ws/wss, max 600 chars),
 *   StreamType=bidirectional. Optional TimeLimit, CustomField (128 chars), StatusCallback,
 *   StatusCallbackEvents[] (answered, terminal, ringing), StreamName (32 chars). There is no To:
 *   the destination goes in From. `?sample-rate=8000|16000|24000` on the StreamUrl picks the rate.
 * - Connect with Flow: https://developer.exotel.com/docs/agentstream/connect-voice-ai-flow
 *   Same endpoint with Url=http://my.exotel.com/<sid>/exoml/start_voice/<app_id> instead of StreamUrl.
 * - WebSocket protocol: https://developer.exotel.com/docs/agentstream/websocket-protocol
 *   Exotel sends connected, start, media, dtmf, mark, stop; we may send media, mark, clear.
 *   Raw PCM16 LE mono, 8 kHz default; outbound chunks 3,200 to 100,000 bytes, multiples of 320.
 *
 * Every Exotel field name lives in EXOTEL_FIELDS so a renamed field is a one-line fix.
 */
import type { IncomingMessage } from 'node:http';
import { pcmFromBase64, pcmToBase64 } from '../audio/pcm.js';
import type { MediaAdapter, MediaEndpoint, MediaEvent, OutFrame, PhoneProvider, PlaceCallRequest, PlacedCall } from './types.js';

/** The one place that names Exotel's Calls/connect form fields. */
export const EXOTEL_FIELDS = {
  /** The number Exotel dials first. For Connect Voice AI this is the borrower's phone (docs: no To). */
  destination: 'From',
  callerId: 'CallerId',
  streamUrl: 'StreamUrl',
  streamType: 'StreamType',
  flowUrl: 'Url',
  timeLimit: 'TimeLimit',
  timeOut: 'TimeOut',
  callType: 'CallType',
  customField: 'CustomField',
  statusCallback: 'StatusCallback',
  /** Multipart docs spell repeated values as StatusCallbackEvents[]; URL-encoded the same key repeats. */
  statusCallbackEvents: 'StatusCallbackEvents[]',
  statusCallbackContentType: 'StatusCallbackContentType',
  streamName: 'StreamName',
} as const;

/** Exotel caps nothing below 4 hours; we cap a demo call at 5 minutes. */
export const EXOTEL_MAX_TIME_LIMIT_S = 300;
export const EXOTEL_SAMPLE_RATES = [8000, 16000, 24000] as const;
/** Smallest outbound media chunk Exotel accepts, and the multiple every chunk must be. */
export const EXOTEL_MIN_CHUNK_BYTES = 3200;
export const EXOTEL_CHUNK_MULTIPLE = 320;
export const EXOTEL_MAX_CHUNK_BYTES = 100_000;

export interface ExotelConfig {
  apiKey: string;
  apiToken: string;
  sid: string;
  /** api.in.exotel.com (India, Mumbai DC) or api.exotel.com (Singapore). */
  subdomain: string;
  /** ExoPhone, as shown in the dashboard (for example 0XXXXXXXXXX or +91XXXXXXXXXX). */
  callerId: string;
  /** auto: AgentStream first, flow on refusal. stream / flow: only that path. */
  mode: 'auto' | 'stream' | 'flow';
  /** App Bazaar flow id for the fallback (EXOTEL_FLOW_APP_ID), or null. */
  flowAppId: string | null;
  sampleRate: 8000 | 16000 | 24000;
  timeLimitS: number;
}

type Env = Record<string, string | undefined>;
const v = (env: Env, k: string) => env[k]?.trim() || null;

/** Reads EXOTEL_* from env. Errors name the variable and where to find it. */
export function loadExotelConfig(env: Env): { ok: true; config: ExotelConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const need = (k: string, hint: string) => {
    const x = v(env, k);
    if (!x) errors.push(`${k} is missing (${hint})`);
    return x ?? '';
  };
  const apiKey = need('EXOTEL_API_KEY', 'Exotel dashboard > Developer settings > API settings');
  const apiToken = need('EXOTEL_API_TOKEN', 'same page as the API key');
  const sid = need('EXOTEL_SID', 'Account SID, same page');
  const callerId = need('EXOTEL_CALLER_ID', 'your ExoPhone, dashboard > ExoPhones');
  const subdomain = (v(env, 'EXOTEL_SUBDOMAIN') ?? 'api.in.exotel.com').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!/^api(\.in)?\.exotel\.com$/.test(subdomain)) errors.push('EXOTEL_SUBDOMAIN must be api.in.exotel.com (India) or api.exotel.com (Singapore)');
  if (sid && !/^[\w-]{2,64}$/.test(sid)) errors.push('EXOTEL_SID is malformed');
  if (callerId && !/^\+?\d{6,15}$/.test(callerId)) errors.push('EXOTEL_CALLER_ID must be digits, for example 08047112233');
  const modeRaw = (v(env, 'EXOTEL_MODE') ?? 'auto').toLowerCase();
  if (!['auto', 'stream', 'flow'].includes(modeRaw)) errors.push('EXOTEL_MODE must be auto, stream or flow');
  const flowAppId = v(env, 'EXOTEL_FLOW_APP_ID');
  if (flowAppId && !/^\d{1,12}$/.test(flowAppId)) errors.push('EXOTEL_FLOW_APP_ID must be the numeric App Bazaar flow id');
  if (modeRaw === 'flow' && !flowAppId) errors.push('EXOTEL_MODE=flow needs EXOTEL_FLOW_APP_ID');
  const rate = Number(v(env, 'EXOTEL_SAMPLE_RATE') ?? 8000);
  if (!EXOTEL_SAMPLE_RATES.includes(rate as 8000)) errors.push('EXOTEL_SAMPLE_RATE must be 8000, 16000 or 24000');
  const limit = Number(v(env, 'EXOTEL_TIME_LIMIT') ?? EXOTEL_MAX_TIME_LIMIT_S);
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    config: {
      apiKey,
      apiToken,
      sid,
      subdomain,
      callerId,
      mode: modeRaw as ExotelConfig['mode'],
      flowAppId,
      sampleRate: rate as ExotelConfig['sampleRate'],
      timeLimitS: Math.max(30, Math.min(EXOTEL_MAX_TIME_LIMIT_S, Number.isFinite(limit) ? Math.trunc(limit) : EXOTEL_MAX_TIME_LIMIT_S)),
    },
  };
}

export const exotelConnectUrl = (c: Pick<ExotelConfig, 'subdomain' | 'sid'>) =>
  `https://${c.subdomain}/v1/Accounts/${encodeURIComponent(c.sid)}/Calls/connect.json`;

export const exotelFlowUrl = (c: Pick<ExotelConfig, 'sid'>, appId: string) =>
  `http://my.exotel.com/${encodeURIComponent(c.sid)}/exoml/start_voice/${encodeURIComponent(appId)}`;

/** Our StreamUrl: wss://host/exotel/media?loan=..&t=<token>&sample-rate=8000 (≤ 600 chars). */
export function exotelStreamUrl(publicUrl: string, req: PlaceCallRequest, sampleRate: number): string {
  const u = new URL(`${publicUrl.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:')}/exotel/media`);
  u.searchParams.set('loan', req.loanId);
  u.searchParams.set('t', req.streamToken);
  u.searchParams.set('sample-rate', String(sampleRate));
  const s = u.toString();
  if (s.length > 600) throw new Error('StreamUrl is longer than the 600 characters Exotel accepts');
  return s;
}

function common(c: ExotelConfig, publicUrl: string, req: PlaceCallRequest, tag: string): URLSearchParams {
  const f = new URLSearchParams();
  f.set(EXOTEL_FIELDS.destination, req.to);
  f.set(EXOTEL_FIELDS.callerId, c.callerId);
  // Transactional (loan safety alert), never promotional: TRAI/DND rules.
  f.set(EXOTEL_FIELDS.callType, 'trans');
  f.set(EXOTEL_FIELDS.timeLimit, String(c.timeLimitS));
  f.set(EXOTEL_FIELDS.customField, `soft-landing:${tag}:loan-${req.loanId}`.slice(0, 128));
  f.set(EXOTEL_FIELDS.statusCallback, `${publicUrl}/exotel/status?loan=${encodeURIComponent(req.loanId)}&t=${encodeURIComponent(req.streamToken)}`);
  // JSON callbacks are simpler to parse than the multipart default.
  f.set(EXOTEL_FIELDS.statusCallbackContentType, 'application/json');
  return f;
}

/** Calls/connect form for AgentStream (Connect Voice AI). */
export function exotelStreamForm(c: ExotelConfig, publicUrl: string, req: PlaceCallRequest): URLSearchParams {
  const f = common(c, publicUrl, req, 'stream');
  f.set(EXOTEL_FIELDS.streamUrl, exotelStreamUrl(publicUrl, req, c.sampleRate));
  f.set(EXOTEL_FIELDS.streamType, 'bidirectional');
  f.set(EXOTEL_FIELDS.streamName, 'soft-landing');
  f.append(EXOTEL_FIELDS.statusCallbackEvents, 'answered');
  f.append(EXOTEL_FIELDS.statusCallbackEvents, 'terminal');
  return f;
}

/** Calls/connect form for the flow fallback (Connect with Flow). Flow docs take StatusCallbackEvents as one value. */
export function exotelFlowForm(c: ExotelConfig, publicUrl: string, req: PlaceCallRequest): URLSearchParams {
  if (!c.flowAppId) throw new Error('EXOTEL_FLOW_APP_ID is not set');
  const f = common(c, publicUrl, req, 'flow');
  f.set(EXOTEL_FIELDS.flowUrl, exotelFlowUrl(c, c.flowAppId));
  f.set('StatusCallbackEvents', 'terminal');
  return f;
}

export class ExotelError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Exotel errors look like { RestException: { Status, Message } }. Never echoes credentials. */
export async function exotelError(res: Response): Promise<ExotelError> {
  let message = `Exotel answered ${res.status}`;
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text) as { RestException?: { Message?: unknown; Status?: unknown } };
      if (typeof j.RestException?.Message === 'string') message = `Exotel ${res.status}: ${j.RestException.Message}`;
    } catch {
      const m = /<Message>([^<]{1,300})<\/Message>/.exec(text);
      if (m) message = `Exotel ${res.status}: ${m[1]}`;
    }
  } catch {
    // no body
  }
  return new ExotelError(message.slice(0, 300), res.status);
}

/**
 * True when an error from the stream path means "this account cannot stream" rather than
 * "this request is broken for any path": then the flow fallback is worth trying.
 * Auth (401), rate limit (429) and server errors are not.
 */
export function streamRefused(err: unknown): boolean {
  if (!(err instanceof ExotelError)) return false;
  if (err.status === 401 || err.status === 429 || err.status >= 500) return false;
  return err.status === 400 || err.status === 403 || err.status === 404 || /stream|voicebot|not (enabled|allowed|permitted)/i.test(err.message);
}

/** Call.Sid from a JSON body, or <Sid> from the legacy XML body. */
export function callSidOf(body: string): string | null {
  try {
    const j = JSON.parse(body) as { Call?: { Sid?: unknown } };
    return typeof j.Call?.Sid === 'string' && /^[\w-]{6,64}$/.test(j.Call.Sid) ? j.Call.Sid : null;
  } catch {
    const m = /<Sid>([\w-]{6,64})<\/Sid>/.exec(body);
    return m ? m[1]! : null;
  }
}

export interface ExotelProviderOptions {
  config: ExotelConfig;
  publicUrl: string;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

/** Exotel's REST side. Remembers a refused AgentStream so later calls go straight to the flow. */
export type ExotelProvider = PhoneProvider & { lastMode(): 'stream' | 'flow' | null; streamMissing(reason: string): void };

export function createExotelProvider(o: ExotelProviderOptions): ExotelProvider {
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  const log = o.log ?? ((l: string) => console.info(l));
  const auth = `Basic ${Buffer.from(`${o.config.apiKey}:${o.config.apiToken}`).toString('base64')}`;
  let streamOff = o.config.mode === 'flow';
  let last: 'stream' | 'flow' | null = null;

  async function connect(form: URLSearchParams): Promise<string> {
    const res = await fetchImpl(exotelConnectUrl(o.config), {
      method: 'POST',
      headers: { authorization: auth, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: form.toString(),
    });
    if (!res.ok) throw await exotelError(res);
    const sid = callSidOf(await res.text());
    if (!sid) throw new ExotelError('Exotel returned no Call Sid', res.status);
    return sid;
  }

  return {
    name: 'exotel',
    lastMode: () => last,
    async placeCall(req): Promise<PlacedCall> {
      let fallbackReason: string | undefined;
      if (!streamOff) {
        try {
          const callId = await connect(exotelStreamForm(o.config, o.publicUrl, req));
          last = 'stream';
          log(`[exotel] mode=stream (AgentStream bidirectional) call ${callId.slice(-6)}`);
          return { callId, mode: 'stream' };
        } catch (err) {
          if (o.config.mode === 'stream' || !o.config.flowAppId || !streamRefused(err)) throw err;
          fallbackReason = `AgentStream refused: ${(err as Error).message}`;
          streamOff = true;
          log(`[exotel] ${fallbackReason}. Falling back to the call flow (DTMF turns).`);
        }
      }
      const callId = await connect(exotelFlowForm(o.config, o.publicUrl, req));
      last = 'flow';
      log(`[exotel] mode=flow (Gather + Passthru applets) call ${callId.slice(-6)}`);
      return { callId, mode: 'flow', ...(fallbackReason ? { fallbackReason } : {}) };
    },
    /** Exotel v1 has no hangup for a Connect call; the call ends when our socket closes or TimeLimit hits. */
    async hangup() {},
    /** The call was answered but AgentStream never opened our socket: use the flow for later calls. */
    streamMissing(reason: string) {
      if (streamOff || !o.config.flowAppId || o.config.mode === 'stream') return;
      streamOff = true;
      log(`[exotel] ${reason}. Later calls use the call flow (DTMF turns).`);
    },
    media: exotelMediaEndpoint(),
  };
}

// ---------------------------------------------------------------------------
// Media WebSocket (AgentStream protocol)
// ---------------------------------------------------------------------------

const str = (x: unknown, max = 256) => (typeof x === 'string' && x.length <= max ? x : null);

export function exotelMediaEndpoint(): MediaEndpoint {
  return {
    path: '/exotel/media',
    tokenOf: (req: IncomingMessage) => new URL(req.url ?? '/', 'http://local').searchParams.get('t'),
    createAdapter: () => new ExotelAdapter(),
  };
}

/** Bytes per outbound chunk: about 200 ms, at least 3,200, a multiple of 320. */
export function exotelChunkBytes(sampleRate: number): number {
  const want = Math.round((sampleRate * 2) / 5);
  return Math.min(EXOTEL_MAX_CHUNK_BYTES, Math.max(EXOTEL_MIN_CHUNK_BYTES, Math.round(want / EXOTEL_CHUNK_MULTIPLE) * EXOTEL_CHUNK_MULTIPLE));
}

export class ExotelAdapter implements MediaAdapter {
  sampleRate = 8000;
  private streamSid = '';

  receive(data: Buffer | string, isBinary: boolean): MediaEvent[] {
    if (isBinary && typeof data !== 'string') return [];
    let m: Record<string, unknown>;
    try {
      const x = JSON.parse(typeof data === 'string' ? data : data.toString('utf8')) as unknown;
      if (!x || typeof x !== 'object' || Array.isArray(x)) return [];
      m = x as Record<string, unknown>;
    } catch {
      return [];
    }
    const obj = (k: string) => (m[k] && typeof m[k] === 'object' && !Array.isArray(m[k]) ? (m[k] as Record<string, unknown>) : null);
    switch (m['event']) {
      case 'connected':
        return [];
      case 'start': {
        const s = obj('start');
        if (!s) return [];
        this.streamSid = str(s['stream_sid'], 128) ?? str(m['stream_sid'], 128) ?? '';
        const fmt = s['media_format'] && typeof s['media_format'] === 'object' ? (s['media_format'] as Record<string, unknown>) : {};
        const rate = Number(fmt['sample_rate'] ?? 8000);
        this.sampleRate = EXOTEL_SAMPLE_RATES.includes(rate as 8000) ? rate : 8000;
        const params: Record<string, string> = {};
        const cp = s['custom_parameters'];
        if (cp && typeof cp === 'object' && !Array.isArray(cp)) {
          for (const [k, val] of Object.entries(cp)) if (typeof val === 'string' && k.length <= 64 && val.length <= 256) params[k] = val;
        }
        return [
          {
            type: 'start',
            callId: str(s['call_sid'], 128),
            streamId: this.streamSid || null,
            sampleRate: this.sampleRate,
            params,
            from: str(s['from'], 32),
            to: str(s['to'], 32),
          },
        ];
      }
      case 'media': {
        const p = str(obj('media')?.['payload'], 400_000);
        return p ? [{ type: 'audio', pcm: pcmFromBase64(p) }] : [];
      }
      case 'dtmf': {
        const d = str(obj('dtmf')?.['digit'], 4);
        return d && /^[0-9*#]$/.test(d) ? [{ type: 'dtmf', digit: d }] : [];
      }
      case 'mark': {
        const n = str(obj('mark')?.['name'], 128);
        return n ? [{ type: 'mark', name: n }] : [];
      }
      case 'stop':
        return [{ type: 'stop', reason: str(obj('stop')?.['reason'], 64) ?? 'stopped' }];
      default:
        return [];
    }
  }

  audio(pcm: Int16Array): OutFrame[] {
    const per = exotelChunkBytes(this.sampleRate) / 2;
    const out: OutFrame[] = [];
    for (let i = 0; i < pcm.length; i += per) {
      let chunk = pcm.subarray(i, i + per);
      if (chunk.length < per) {
        // Pad the tail with silence up to a valid chunk size.
        const padded = new Int16Array(per);
        padded.set(chunk);
        chunk = padded;
      }
      out.push(JSON.stringify({ event: 'media', stream_sid: this.streamSid, media: { payload: pcmToBase64(chunk) } }));
    }
    return out;
  }

  mark(name: string): OutFrame[] {
    return [JSON.stringify({ event: 'mark', stream_sid: this.streamSid, mark: { name } })];
  }

  clear(): OutFrame[] {
    return [JSON.stringify({ event: 'clear', stream_sid: this.streamSid })];
  }
}
