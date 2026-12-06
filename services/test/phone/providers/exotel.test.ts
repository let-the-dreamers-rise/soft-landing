/**
 * Exotel: Calls/connect request building (AgentStream and flow), error mapping, the stream-to-flow
 * fallback, and the AgentStream WebSocket protocol against frames copied from Exotel's docs.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pcmFromBase64 } from '../../../src/phone/audio/pcm.js';
import {
  callSidOf,
  createExotelProvider,
  EXOTEL_FIELDS,
  ExotelAdapter,
  exotelChunkBytes,
  exotelConnectUrl,
  ExotelError,
  exotelFlowForm,
  exotelMediaEndpoint,
  exotelStreamForm,
  exotelStreamUrl,
  loadExotelConfig,
  streamRefused,
  type ExotelConfig,
} from '../../../src/phone/providers/exotel.js';

const F = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/exotel-ws-messages.json', import.meta.url)), 'utf8')) as Record<string, unknown>;
const frame = (k: string) => JSON.stringify(F[k]);

const ENV = {
  EXOTEL_API_KEY: 'key123',
  EXOTEL_API_TOKEN: 'tok456',
  EXOTEL_SID: 'softlanding1',
  EXOTEL_SUBDOMAIN: 'api.in.exotel.com',
  EXOTEL_CALLER_ID: '08047112233',
};
const cfg = (over: Record<string, string> = {}): ExotelConfig => {
  const r = loadExotelConfig({ ...ENV, ...over });
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.config;
};
const REQ = { to: '+919876543210', loanId: '7', streamToken: 'tok_abc-123' };
const PUBLIC = 'https://abc.trycloudflare.com';

describe('Exotel config', () => {
  it('loads with India defaults and names every missing variable', () => {
    const c = cfg();
    expect(c).toMatchObject({ subdomain: 'api.in.exotel.com', mode: 'auto', sampleRate: 8000, timeLimitS: 300, flowAppId: null });
    const bad = loadExotelConfig({ EXOTEL_SUBDOMAIN: 'evil.example.com', EXOTEL_MODE: 'flow', EXOTEL_SAMPLE_RATE: '11025' });
    expect(bad.ok).toBe(false);
    const text = bad.ok ? '' : bad.errors.join('\n');
    for (const k of ['EXOTEL_API_KEY', 'EXOTEL_API_TOKEN', 'EXOTEL_SID', 'EXOTEL_CALLER_ID', 'EXOTEL_SUBDOMAIN', 'EXOTEL_MODE=flow needs', 'EXOTEL_SAMPLE_RATE']) expect(text).toContain(k);
    expect(text).not.toContain('tok456');
  });

  it('caps TimeLimit at 300 s and accepts https:// in the subdomain', () => {
    expect(cfg({ EXOTEL_TIME_LIMIT: '9999' }).timeLimitS).toBe(300);
    expect(cfg({ EXOTEL_TIME_LIMIT: '5' }).timeLimitS).toBe(30);
    expect(cfg({ EXOTEL_SUBDOMAIN: 'https://api.exotel.com/' }).subdomain).toBe('api.exotel.com');
  });
});

describe('Calls/connect request building', () => {
  it('AgentStream: the borrower goes in From (no To), bidirectional StreamUrl with loan, token and rate', () => {
    const f = exotelStreamForm(cfg(), PUBLIC, REQ);
    expect(f.get('From')).toBe('+919876543210');
    expect(f.has('To')).toBe(false);
    expect(f.get('CallerId')).toBe('08047112233');
    expect(f.get('StreamType')).toBe('bidirectional');
    expect(f.get('StreamUrl')).toBe('wss://abc.trycloudflare.com/exotel/media?loan=7&t=tok_abc-123&sample-rate=8000');
    expect(f.get('TimeLimit')).toBe('300');
    expect(f.get('CallType')).toBe('trans');
    expect(f.getAll('StatusCallbackEvents[]')).toEqual(['answered', 'terminal']);
    expect(f.get('StatusCallback')).toBe('https://abc.trycloudflare.com/exotel/status?loan=7&t=tok_abc-123');
    expect(f.get('StatusCallbackContentType')).toBe('application/json');
    expect(f.get('CustomField')!.length).toBeLessThanOrEqual(128);
    expect(f.has('Url')).toBe(false);
    expect(exotelConnectUrl(cfg())).toBe('https://api.in.exotel.com/v1/Accounts/softlanding1/Calls/connect.json');
  });

  it('keeps every field name in one map', () => {
    expect(EXOTEL_FIELDS.destination).toBe('From');
    const keys = [...exotelStreamForm(cfg(), PUBLIC, REQ).keys()];
    const known = new Set<string>(Object.values(EXOTEL_FIELDS));
    for (const k of keys) expect(known.has(k)).toBe(true);
  });

  it('flow: Url is the App Bazaar flow and there is no StreamUrl', () => {
    const f = exotelFlowForm(cfg({ EXOTEL_FLOW_APP_ID: '123456' }), PUBLIC, REQ);
    expect(f.get('Url')).toBe('http://my.exotel.com/softlanding1/exoml/start_voice/123456');
    expect(f.has('StreamUrl')).toBe(false);
    expect(f.get('From')).toBe('+919876543210');
    expect(() => exotelFlowForm(cfg(), PUBLIC, REQ)).toThrow(/EXOTEL_FLOW_APP_ID/);
  });

  it('uses the sample rate in the StreamUrl and refuses a URL over 600 characters', () => {
    expect(exotelStreamUrl(PUBLIC, REQ, 16000)).toContain('sample-rate=16000');
    expect(() => exotelStreamUrl(`https://${'a'.repeat(600)}.example.com`, REQ, 8000)).toThrow(/600/);
  });
});

function fakeFetch(answers: { status: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    const a = answers.shift() ?? { status: 500, body: {} };
    return new Response(typeof a.body === 'string' ? a.body : JSON.stringify(a.body), { status: a.status });
  };
  return { impl, calls };
}

describe('Exotel provider', () => {
  it('places an AgentStream call with HTTP basic auth and returns Call.Sid', async () => {
    const f = fakeFetch([{ status: 200, body: F['connectResponse'] }]);
    const p = createExotelProvider({ config: cfg(), publicUrl: PUBLIC, fetchImpl: f.impl, log: () => {} });
    const placed = await p.placeCall(REQ);
    expect(placed).toEqual({ callId: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6', mode: 'stream' });
    const h = f.calls[0]!.init.headers as Record<string, string>;
    expect(h['authorization']).toBe(`Basic ${Buffer.from('key123:tok456').toString('base64')}`);
    expect(h['content-type']).toBe('application/x-www-form-urlencoded');
    expect(new URLSearchParams(String(f.calls[0]!.init.body)).get('StreamType')).toBe('bidirectional');
    expect(p.lastMode()).toBe('stream');
  });

  it('auto mode: a refused AgentStream falls back to the flow, logs it, and later calls go straight to the flow', async () => {
    const logs: string[] = [];
    const f = fakeFetch([
      { status: 403, body: { RestException: { Status: 403, Message: 'Voicebot streaming is not enabled for this account' } } },
      { status: 200, body: { Call: { Sid: 'flowcall0001' } } },
      { status: 200, body: { Call: { Sid: 'flowcall0002' } } },
    ]);
    const p = createExotelProvider({ config: cfg({ EXOTEL_FLOW_APP_ID: '42' }), publicUrl: PUBLIC, fetchImpl: f.impl, log: (l) => logs.push(l) });
    const first = await p.placeCall(REQ);
    expect(first.mode).toBe('flow');
    expect(first.fallbackReason).toMatch(/AgentStream refused: Exotel 403: Voicebot streaming is not enabled/);
    expect(new URLSearchParams(String(f.calls[1]!.init.body)).get('Url')).toContain('/exoml/start_voice/42');
    expect(logs.some((l) => /mode=flow/.test(l))).toBe(true);
    const second = await p.placeCall(REQ);
    expect(second.mode).toBe('flow');
    expect(f.calls).toHaveLength(3);
  });

  it('does not fall back on bad credentials, and stream mode never falls back', async () => {
    const f = fakeFetch([{ status: 401, body: F['error401'] }]);
    const p = createExotelProvider({ config: cfg({ EXOTEL_FLOW_APP_ID: '42' }), publicUrl: PUBLIC, fetchImpl: f.impl, log: () => {} });
    await expect(p.placeCall(REQ)).rejects.toThrow(/Exotel 401: Authentication failed/);
    expect(f.calls).toHaveLength(1);
    const g = fakeFetch([{ status: 403, body: { RestException: { Message: 'stream not enabled' } } }]);
    const q = createExotelProvider({ config: cfg({ EXOTEL_FLOW_APP_ID: '42', EXOTEL_MODE: 'stream' }), publicUrl: PUBLIC, fetchImpl: g.impl, log: () => {} });
    await expect(q.placeCall(REQ)).rejects.toThrow(/stream not enabled/);
  });

  it('streamMissing switches later calls to the flow', async () => {
    const f = fakeFetch([{ status: 200, body: { Call: { Sid: 'flowcall0003' } } }]);
    const p = createExotelProvider({ config: cfg({ EXOTEL_FLOW_APP_ID: '42' }), publicUrl: PUBLIC, fetchImpl: f.impl, log: () => {} });
    p.streamMissing('answered but no socket');
    expect((await p.placeCall(REQ)).mode).toBe('flow');
  });

  it('parses Call Sid from JSON or legacy XML, and classifies refusals', () => {
    expect(callSidOf(JSON.stringify(F['connectResponse']))).toBe('a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6');
    expect(callSidOf('<TwilioResponse><Call><Sid>abc123def456</Sid></Call></TwilioResponse>')).toBe('abc123def456');
    expect(callSidOf('{}')).toBeNull();
    expect(streamRefused(new ExotelError('Exotel 400: bad', 400))).toBe(true);
    expect(streamRefused(new ExotelError('x', 401))).toBe(false);
    expect(streamRefused(new ExotelError('x', 429))).toBe(false);
    expect(streamRefused(new ExotelError('x', 503))).toBe(false);
    expect(streamRefused(new Error('network'))).toBe(false);
  });
});

describe('AgentStream WebSocket protocol (fixtures from the docs)', () => {
  it('connected gives nothing; start gives the call, stream, rate and custom parameters', () => {
    const a = new ExotelAdapter();
    expect(a.receive(frame('connected'), false)).toEqual([]);
    expect(a.receive(frame('start'), false)).toEqual([
      {
        type: 'start',
        callId: 'CAxxxxxxxxxxxxxxxxxxxxxxxx',
        streamId: 'MZxxxxxxxxxxxxxxxxxxxxxxxx',
        sampleRate: 8000,
        params: { key1: 'value1' },
        from: '+919876543210',
        to: '+918047491899',
      },
    ]);
    const b = new ExotelAdapter();
    b.receive(frame('start16k'), false);
    expect(b.sampleRate).toBe(16000);
  });

  it('media decodes base64 little-endian PCM16; dtmf, mark and stop map to neutral events', () => {
    const a = new ExotelAdapter();
    a.receive(frame('start'), false);
    const [m] = a.receive(frame('media'), false);
    expect(m?.type).toBe('audio');
    expect(m && m.type === 'audio' ? [...m.pcm] : []).toEqual([1, -1, 0, -32768, 0, 32767]);
    expect(a.receive(frame('dtmf'), false)).toEqual([{ type: 'dtmf', digit: '5' }]);
    expect(a.receive(frame('mark'), false)).toEqual([{ type: 'mark', name: 'my-label' }]);
    expect(a.receive(frame('stop'), false)).toEqual([{ type: 'stop', reason: 'callended' }]);
  });

  it('drops junk without throwing', () => {
    const a = new ExotelAdapter();
    for (const junk of ['', 'not json', '[]', 'null', '{"event":"start"}', '{"event":"media","media":{}}', '{"event":"dtmf","dtmf":{"digit":"x"}}', '{"event":"whatever"}']) {
      expect(a.receive(junk, false)).toEqual([]);
    }
    expect(a.receive(Buffer.from([1, 2, 3]), true)).toEqual([]);
  });

  it('outbound media uses the stream_sid, chunks of 3,200+ bytes in multiples of 320, padded; mark and clear match the docs', () => {
    const a = new ExotelAdapter();
    a.receive(frame('start'), false);
    const pcm = new Int16Array(4000).map((_, i) => (i % 100) - 50);
    const frames = a.audio(pcm).map((f) => JSON.parse(String(f)) as { event: string; stream_sid: string; media: { payload: string } });
    expect(frames).toHaveLength(3); // 1,600 samples (3,200 bytes) a chunk
    for (const f of frames) {
      expect(f.event).toBe('media');
      expect(f.stream_sid).toBe('MZxxxxxxxxxxxxxxxxxxxxxxxx');
      const bytes = Buffer.from(f.media.payload, 'base64').length;
      expect(bytes % 320).toBe(0);
      expect(bytes).toBeGreaterThanOrEqual(3200);
    }
    const back = frames.flatMap((f) => [...pcmFromBase64(f.media.payload)]);
    expect(back.slice(0, 4000)).toEqual([...pcm]);
    expect(back.slice(4000).every((x) => x === 0)).toBe(true);
    expect(JSON.parse(String(a.mark('turn-3-end')[0]))).toEqual({ event: 'mark', stream_sid: 'MZxxxxxxxxxxxxxxxxxxxxxxxx', mark: { name: 'turn-3-end' } });
    expect(JSON.parse(String(a.clear()[0]))).toEqual({ event: 'clear', stream_sid: 'MZxxxxxxxxxxxxxxxxxxxxxxxx' });
  });

  it('chunk size scales with the rate and stays inside Exotel limits', () => {
    expect(exotelChunkBytes(8000)).toBe(3200);
    expect(exotelChunkBytes(16000)).toBe(6400);
    expect(exotelChunkBytes(24000)).toBe(9600);
  });

  it('media endpoint reads the per-call token from the URL', () => {
    const ep = exotelMediaEndpoint();
    expect(ep.path).toBe('/exotel/media');
    expect(ep.tokenOf({ url: '/exotel/media?loan=7&t=abc' } as never)).toBe('abc');
    expect(ep.tokenOf({ url: '/exotel/media' } as never)).toBeNull();
  });
});
