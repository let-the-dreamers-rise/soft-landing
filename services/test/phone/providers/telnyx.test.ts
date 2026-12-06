/**
 * Telnyx carrier: config, dial body, REST calls through a fake fetch, the media WebSocket adapter
 * against the docs' example frames, Ed25519 handshake signatures and webhook parsing.
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { muLawDecode, muLawEncode } from '../../../src/phone/audio/g711.js';
import {
  createTelnyxProvider,
  decodeClientState,
  loadTelnyxConfig,
  parseTelnyxEvent,
  TelnyxAdapter,
  telnyxDialBody,
  TelnyxError,
  telnyxMediaEndpoint,
  verifyTelnyxSignature,
  verifyTelnyxStreamSignature,
  type TelnyxConfig,
} from '../../../src/phone/providers/telnyx.js';
import type { MediaEvent } from '../../../src/phone/providers/types.js';

const load = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8')) as Record<string, unknown>;
const WS = load('telnyx-ws-frames.json');
const HOOKS = load('telnyx-webhooks.json');
const REST = load('telnyx-rest.json');
const frame = (name: string) => JSON.stringify(WS[name]);

const PUBLIC_URL = 'https://sl.example.dev';
const REQ = { to: '+919800000001', loanId: '7', streamToken: 'tok_abc123' };
const CONFIG: TelnyxConfig = { apiKey: 'KEYtest_secret_value', connectionId: '1494404757140276705', from: '+13125550100', publicKey: null };
const ENV = { TELNYX_API_KEY: 'KEYtest_secret_value', TELNYX_CONNECTION_ID: '1494404757140276705', TELNYX_FROM: '+13125550100' };

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { privateKey, publicB64: Buffer.from(raw).toString('base64') };
}
const signB64 = (privateKey: ReturnType<typeof keyPair>['privateKey'], text: string) => sign(null, Buffer.from(text), privateKey).toString('base64');

function fakeReq(url: string, headers: Record<string, string> = {}): IncomingMessage {
  return { url, headers } as unknown as IncomingMessage;
}

interface Call {
  url: string;
  init: RequestInit;
}
function fakeFetch(...responses: Array<{ status: number; body: unknown }>) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = responses.shift() ?? { status: 500, body: {} };
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { impl, calls };
}

describe('loadTelnyxConfig', () => {
  it('loads a valid env', () => {
    const r = loadTelnyxConfig({ ...ENV, TELNYX_FROM: ' +13125550100 ' });
    expect(r).toEqual({ ok: true, config: { ...CONFIG } });
  });

  it('names every missing variable and never echoes values', () => {
    const r = loadTelnyxConfig({});
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join('\n')).toMatch(/TELNYX_API_KEY is missing/);
    expect(r.errors.join('\n')).toMatch(/TELNYX_CONNECTION_ID is missing/);
    expect(r.errors.join('\n')).toMatch(/TELNYX_FROM is missing/);
  });

  it('rejects malformed values', () => {
    const r = loadTelnyxConfig({ TELNYX_API_KEY: 'KEY with space', TELNYX_CONNECTION_ID: 'a b', TELNYX_FROM: '3125550100', TELNYX_PUBLIC_KEY: 'bm90LTMyLWJ5dGVz' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(4);
    expect(r.errors.join('\n')).not.toContain('KEY with space');
    expect(r.errors.join('\n')).toMatch(/TELNYX_FROM must be E\.164/);
    expect(r.errors.join('\n')).toMatch(/TELNYX_PUBLIC_KEY must be the base64 Ed25519/);
  });

  it('accepts a 32-byte base64 public key', () => {
    const { publicB64 } = keyPair();
    const r = loadTelnyxConfig({ ...ENV, TELNYX_PUBLIC_KEY: publicB64 });
    expect(r.ok && r.config.publicKey).toBe(publicB64);
  });
});

describe('telnyxDialBody', () => {
  it('has exactly the documented fields and values', () => {
    const body = telnyxDialBody(CONFIG, PUBLIC_URL, REQ);
    expect(body).toEqual({
      connection_id: '1494404757140276705',
      to: '+919800000001',
      from: '+13125550100',
      stream_url: 'wss://sl.example.dev/telnyx/media?loan=7&t=tok_abc123',
      stream_track: 'both_tracks',
      stream_codec: 'PCMU',
      stream_bidirectional_mode: 'rtp',
      stream_bidirectional_codec: 'PCMU',
      stream_bidirectional_target_legs: 'self',
      enable_reconnect: true,
      webhook_url: 'https://sl.example.dev/telnyx/event?t=tok_abc123',
      webhook_url_method: 'POST',
      time_limit_secs: 300,
      timeout_secs: 45,
      client_state: Buffer.from('{"loan":"7"}').toString('base64'),
    });
    expect(JSON.parse(Buffer.from(body.client_state, 'base64').toString())).toEqual({ loan: '7' });
  });

  it('keeps time limits inside the documented ranges', () => {
    const body = telnyxDialBody(CONFIG, PUBLIC_URL, REQ);
    expect(body.time_limit_secs).toBeGreaterThanOrEqual(30);
    expect(body.time_limit_secs).toBeLessThanOrEqual(43200);
    expect(body.timeout_secs).toBeGreaterThanOrEqual(5);
    expect(body.timeout_secs).toBeLessThanOrEqual(600);
  });

  it('uses ws:// for a plain http public URL, strips trailing slashes and escapes query values', () => {
    const body = telnyxDialBody(CONFIG, 'http://localhost:8787/', { ...REQ, loanId: 'a&b', streamToken: 't=1' });
    expect(body.stream_url).toBe('ws://localhost:8787/telnyx/media?loan=a%26b&t=t%3D1');
    expect(body.webhook_url).toBe('http://localhost:8787/telnyx/event?t=t%3D1');
  });

  it('refuses a non-E.164 destination', () => {
    expect(() => telnyxDialBody(CONFIG, PUBLIC_URL, { ...REQ, to: '09800000001' })).toThrow(TelnyxError);
  });
});

describe('createTelnyxProvider', () => {
  it('places a call with Bearer auth and returns call_control_id', async () => {
    const f = fakeFetch({ status: 200, body: REST['dialResponse'] });
    const logs: string[] = [];
    const p = createTelnyxProvider({ config: CONFIG, publicUrl: PUBLIC_URL, fetchImpl: f.impl, log: (l) => logs.push(l) });
    expect(p.name).toBe('telnyx');
    const placed = await p.placeCall(REQ);
    expect(placed).toEqual({ callId: 'v2:T02llQxIyaRkhfRKxgAP8nY511EhFLizdvdUKJiSw8d6A9BborherQ', mode: 'stream' });
    expect(f.calls[0]!.url).toBe('https://api.telnyx.com/v2/calls');
    expect(f.calls[0]!.init.method).toBe('POST');
    const h = f.calls[0]!.init.headers as Record<string, string>;
    expect(h['authorization']).toBe('Bearer KEYtest_secret_value');
    expect(h['content-type']).toBe('application/json');
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual(telnyxDialBody(CONFIG, PUBLIC_URL, REQ));
    expect(logs.join('\n')).not.toContain('KEYtest_secret_value');
  });

  it('maps errors[0].title/detail to TelnyxError without the key', async () => {
    const f = fakeFetch({ status: 401, body: REST['errorAuth'] });
    const p = createTelnyxProvider({ config: CONFIG, publicUrl: PUBLIC_URL, fetchImpl: f.impl, log: () => {} });
    const err = await p.placeCall(REQ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TelnyxError);
    expect((err as TelnyxError).status).toBe(401);
    expect((err as TelnyxError).code).toBe('10009');
    expect((err as Error).message).toBe(
      'Telnyx 401: Authentication failed: The required authentication headers were either invalid or not included in the request.',
    );
    expect((err as Error).message).not.toContain('KEYtest');
  });

  it('survives a non-JSON error body and a response without call_control_id', async () => {
    const f = fakeFetch({ status: 502, body: '<html>bad gateway</html>' }, { status: 200, body: { data: {} } });
    const p = createTelnyxProvider({ config: CONFIG, publicUrl: PUBLIC_URL, fetchImpl: f.impl, log: () => {} });
    await expect(p.placeCall(REQ)).rejects.toThrow('Telnyx answered 502');
    await expect(p.placeCall(REQ)).rejects.toThrow('Telnyx returned no call_control_id');
  });

  it('hangs up via actions/hangup and treats "call has already ended" as done', async () => {
    const f = fakeFetch(
      { status: 200, body: REST['hangupResponse'] },
      { status: 422, body: REST['errorCallEnded'] },
      { status: 401, body: REST['errorAuth'] },
    );
    const p = createTelnyxProvider({ config: CONFIG, publicUrl: PUBLIC_URL, fetchImpl: f.impl, log: () => {} });
    await p.hangup('v2:abc/def');
    expect(f.calls[0]!.url).toBe('https://api.telnyx.com/v2/calls/v2%3Aabc%2Fdef/actions/hangup');
    expect(f.calls[0]!.init.method).toBe('POST');
    expect((f.calls[0]!.init.headers as Record<string, string>)['authorization']).toBe('Bearer KEYtest_secret_value');
    await expect(p.hangup('v2:abc')).resolves.toBeUndefined();
    await expect(p.hangup('v2:abc')).rejects.toBeInstanceOf(TelnyxError);
  });

  it('exposes the media endpoint on /telnyx/media', () => {
    const p = createTelnyxProvider({ config: CONFIG, publicUrl: PUBLIC_URL, fetchImpl: fakeFetch().impl, log: () => {} });
    expect(p.media?.path).toBe('/telnyx/media');
    expect(p.media?.tokenOf(fakeReq('/telnyx/media?loan=7&t=tok_abc123'))).toBe('tok_abc123');
    expect(p.media?.tokenOf(fakeReq('/telnyx/media?loan=7'))).toBeNull();
    expect(p.media?.createAdapter()).toBeInstanceOf(TelnyxAdapter);
  });
});

describe('TelnyxAdapter', () => {
  const recv = (a: TelnyxAdapter, x: string | Buffer, bin = false): MediaEvent[] => a.receive(x, bin);

  it('connected gives nothing; start gives ids, from/to and client_state params', () => {
    const a = new TelnyxAdapter();
    expect(recv(a, frame('connected'))).toEqual([]);
    // The docs' client_state ("have a nice day =]") is not JSON: no params.
    expect(recv(a, frame('start'))).toEqual([
      {
        type: 'start',
        callId: 'v2:T02llQxIyaRkhfRKxgAP8nY511EhFLizdvdUKJiSw8d6A9BborherQ',
        streamId: '32DE0DEA-53CB-4B21-89A4-9E1819C043BC',
        sampleRate: 8000,
        params: {},
        from: '+13122010094',
        to: '+13122123456',
      },
    ]);
    const ours = structuredClone(WS['start']) as { start: Record<string, unknown> };
    ours.start['client_state'] = telnyxDialBody(CONFIG, PUBLIC_URL, REQ).client_state;
    const [ev] = recv(a, JSON.stringify(ours));
    expect(ev?.type === 'start' && ev.params).toEqual({ loan: '7' });
    expect(a.sampleRate).toBe(8000);
  });

  it('decodes inbound media (track inbound or inbound_track) from mu-law', () => {
    const a = new TelnyxAdapter();
    const payload = (WS['mediaInbound'] as { media: { payload: string } }).media.payload;
    const [ev] = recv(a, frame('mediaInbound'));
    expect(ev?.type).toBe('audio');
    const pcm = ev?.type === 'audio' ? ev.pcm : new Int16Array();
    expect(Array.from(pcm)).toEqual(Array.from(muLawDecode(Buffer.from(payload, 'base64'))));
    expect(pcm.length).toBe(Buffer.from(payload, 'base64').length);
    const alt = structuredClone(WS['mediaInbound']) as { media: Record<string, unknown> };
    alt.media['track'] = 'inbound_track';
    expect(recv(a, JSON.stringify(alt))[0]?.type).toBe('audio');
  });

  it('ignores our own outbound-track media and media without a track', () => {
    const a = new TelnyxAdapter();
    expect(recv(a, frame('mediaOutbound'))).toEqual([]);
    const alt = structuredClone(WS['mediaOutbound']) as { media: Record<string, unknown> };
    alt.media['track'] = 'outbound_track';
    expect(recv(a, JSON.stringify(alt))).toEqual([]);
    delete alt.media['track'];
    expect(recv(a, JSON.stringify(alt))).toEqual([]);
  });

  it('decodes A-law when the start frame says PCMA', () => {
    const a = new TelnyxAdapter();
    const s = structuredClone(WS['start']) as { start: { media_format: Record<string, unknown> } };
    s.start.media_format['encoding'] = 'PCMA';
    recv(a, JSON.stringify(s));
    const [ev] = recv(a, JSON.stringify({ event: 'media', media: { track: 'inbound', payload: Buffer.from([0xd5, 0x55]).toString('base64') } }));
    expect(ev?.type === 'audio' && Array.from(ev.pcm)).toEqual([8, -8]);
  });

  it('maps dtmf, mark, stop and error', () => {
    const a = new TelnyxAdapter();
    expect(recv(a, frame('dtmf'))).toEqual([{ type: 'dtmf', digit: '1' }]);
    expect(recv(a, frame('mark'))).toEqual([{ type: 'mark', name: 'some_mark_name' }]);
    expect(recv(a, frame('stop'))).toEqual([{ type: 'stop', reason: 'stopped' }]);
    expect(recv(a, frame('error'))).toEqual([{ type: 'error', message: 'Telnyx 100003 malformed_frame: Received frame was not formed correctly' }]);
    expect(recv(a, JSON.stringify({ event: 'error' }))).toEqual([{ type: 'error', message: 'Telnyx stream error' }]);
  });

  it('never throws on junk', () => {
    const a = new TelnyxAdapter();
    const junk: Array<string | Buffer> = [
      '',
      'not json',
      'null',
      '[]',
      '42',
      '{"event":"start"}',
      '{"event":"start","start":[]}',
      '{"event":"media"}',
      '{"event":"media","media":{"track":"inbound"}}',
      '{"event":"media","media":{"track":"inbound","payload":42}}',
      '{"event":"media","media":{"track":"inbound","payload":""}}',
      '{"event":"media","media":{"track":{"x":1},"payload":"AAAA"}}',
      '{"event":"dtmf","dtmf":{"digit":"12"}}',
      '{"event":"dtmf","dtmf":{"digit":5}}',
      '{"event":"mark","mark":{}}',
      '{"event":"error","payload":"boom"}',
      '{"event":"unknown"}',
      Buffer.from([0xff, 0x00, 0x13]),
    ];
    for (const j of junk) {
      expect(() => a.receive(j, false)).not.toThrow();
    }
    expect(a.receive(Buffer.from(frame('dtmf')), true)).toEqual([]); // binary frames are not part of the protocol
    expect(a.receive(Buffer.from(frame('dtmf')), false)).toEqual([{ type: 'dtmf', digit: '1' }]);
    expect(a.receive('{"event":"error","payload":"boom"}', false)).toEqual([{ type: 'error', message: 'Telnyx stream error' }]);
    expect(a.receive('{"event":"media","media":{"track":"inbound","payload":""}}', false)).toEqual([]);
  });

  it('frames outbound audio as 200 ms PCMU media messages and round-trips through mu-law', () => {
    const a = new TelnyxAdapter();
    const pcm = new Int16Array(4000); // 500 ms
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / 8000));
    const frames = a.audio(pcm);
    expect(frames).toHaveLength(3);
    const msgs = frames.map((f) => JSON.parse(String(f)) as { event: string; media: { payload: string } });
    for (const m of msgs) expect(Object.keys(m).sort()).toEqual(['event', 'media']);
    const sizes = msgs.map((m) => Buffer.from(m.media.payload, 'base64').length);
    expect(sizes).toEqual([1600, 1600, 800]);
    const bytes = Buffer.concat(msgs.map((m) => Buffer.from(m.media.payload, 'base64')));
    expect(bytes.equals(muLawEncode(pcm))).toBe(true);
    const back = muLawDecode(bytes);
    for (let i = 0; i < pcm.length; i++) expect(Math.abs(back[i]! - pcm[i]!)).toBeLessThanOrEqual((Math.abs(pcm[i]!) + 132) / 32);
  });

  it('pads a short tail with silence to a whole 20 ms packet', () => {
    const a = new TelnyxAdapter();
    const frames = a.audio(new Int16Array(1700).fill(1000));
    const sizes = frames.map((f) => Buffer.from((JSON.parse(String(f)) as { media: { payload: string } }).media.payload, 'base64'));
    expect(sizes.map((b) => b.length)).toEqual([1600, 160]);
    expect(sizes[1]!.subarray(100).every((b) => b === 0xff)).toBe(true); // mu-law silence
    expect(a.audio(new Int16Array(0))).toEqual([]);
  });

  it('frames mark and clear exactly as the docs show', () => {
    const a = new TelnyxAdapter();
    expect(a.mark('turn-3')).toEqual(['{"event":"mark","mark":{"name":"turn-3"}}']);
    expect(a.clear()).toEqual(['{"event":"clear"}']);
  });
});

describe('decodeClientState', () => {
  it('keeps only string values from a base64 JSON object', () => {
    const b64 = Buffer.from(JSON.stringify({ loan: '7', n: 3, nested: { a: 1 }, ref: 'x' })).toString('base64');
    expect(decodeClientState(b64)).toEqual({ loan: '7', ref: 'x' });
    expect(decodeClientState(Buffer.from('[1,2]').toString('base64'))).toEqual({});
    expect(decodeClientState('%%%')).toEqual({});
    expect(decodeClientState(undefined)).toEqual({});
  });
});

describe('Ed25519 handshake signature', () => {
  const NOW = 1_796_500_000;
  const STREAM_URL = 'wss://sl.example.dev/telnyx/media?loan=7&t=tok_abc123';

  it('accepts a valid fresh signature and rejects a wrong url, stale or future timestamps and bad input', () => {
    const { privateKey, publicB64 } = keyPair();
    const ts = String(NOW - 10);
    const signature = signB64(privateKey, `${ts}|${STREAM_URL}`);
    const base = { publicKey: publicB64, signature, timestamp: ts, streamUrl: STREAM_URL, nowS: NOW };
    expect(verifyTelnyxStreamSignature(base)).toBe(true);
    expect(verifyTelnyxStreamSignature({ ...base, streamUrl: STREAM_URL.replace('t=tok_abc123', 't=tok_evil') })).toBe(false);
    expect(verifyTelnyxStreamSignature({ ...base, nowS: NOW + 301 })).toBe(false); // older than 5 minutes
    expect(verifyTelnyxStreamSignature({ ...base, nowS: NOW - 400 })).toBe(false); // far in the future
    expect(verifyTelnyxStreamSignature({ ...base, timestamp: String(NOW - 11) })).toBe(false); // timestamp is signed
    expect(verifyTelnyxStreamSignature({ ...base, publicKey: keyPair().publicB64 })).toBe(false);
    expect(verifyTelnyxStreamSignature({ ...base, signature: null })).toBe(false);
    expect(verifyTelnyxStreamSignature({ ...base, signature: 'AAAA' })).toBe(false);
    expect(verifyTelnyxStreamSignature({ ...base, timestamp: 'abc' })).toBe(false);
    expect(verifyTelnyxStreamSignature({ ...base, publicKey: 'not-base64!' })).toBe(false);
  });

  it('verifies webhook bodies the same way', () => {
    const { privateKey, publicB64 } = keyPair();
    const body = JSON.stringify(HOOKS['callAnswered']);
    const ts = String(NOW);
    const signature = signB64(privateKey, `${ts}|${body}`);
    expect(verifyTelnyxSignature({ publicKey: publicB64, signature, timestamp: ts, signedText: body, nowS: NOW })).toBe(true);
    expect(verifyTelnyxSignature({ publicKey: publicB64, signature, timestamp: ts, signedText: `${body} `, nowS: NOW })).toBe(false);
  });

  it('tokenOf demands the signature over our public origin plus the request target when a key is set', () => {
    const { privateKey, publicB64 } = keyPair();
    const ep = telnyxMediaEndpoint({ publicUrl: PUBLIC_URL, publicKey: publicB64, now: () => NOW });
    const target = '/telnyx/media?loan=7&t=tok_abc123';
    const ts = String(NOW - 5);
    const good = fakeReq(target, { 'telnyx-timestamp': ts, 'telnyx-signature-ed25519': signB64(privateKey, `${ts}|${STREAM_URL}`) });
    expect(ep.tokenOf(good)).toBe('tok_abc123');
    expect(ep.tokenOf(fakeReq(target))).toBeNull();
    const wrongUrl = fakeReq(target, { 'telnyx-timestamp': ts, 'telnyx-signature-ed25519': signB64(privateKey, `${ts}|wss://evil.example/telnyx/media?loan=7&t=tok_abc123`) });
    expect(ep.tokenOf(wrongUrl)).toBeNull();
    const oldTs = String(NOW - 301);
    const stale = fakeReq(target, { 'telnyx-timestamp': oldTs, 'telnyx-signature-ed25519': signB64(privateKey, `${oldTs}|${STREAM_URL}`) });
    expect(ep.tokenOf(stale)).toBeNull();
    // The URL from telnyxDialBody is exactly the one Telnyx signs.
    expect(telnyxDialBody(CONFIG, PUBLIC_URL, REQ).stream_url).toBe(STREAM_URL);
  });

  it('the provider wires TELNYX_PUBLIC_KEY into tokenOf', () => {
    const { privateKey, publicB64 } = keyPair();
    const p = createTelnyxProvider({ config: { ...CONFIG, publicKey: publicB64 }, publicUrl: PUBLIC_URL, fetchImpl: fakeFetch().impl, log: () => {}, now: () => NOW });
    const ts = String(NOW);
    expect(p.media?.tokenOf(fakeReq('/telnyx/media?loan=7&t=tok_abc123'))).toBeNull();
    expect(
      p.media?.tokenOf(fakeReq('/telnyx/media?loan=7&t=tok_abc123', { 'telnyx-timestamp': ts, 'telnyx-signature-ed25519': signB64(privateKey, `${ts}|${STREAM_URL}`) })),
    ).toBe('tok_abc123');
  });
});

describe('parseTelnyxEvent', () => {
  it('parses every webhook we act on', () => {
    expect(parseTelnyxEvent(HOOKS['callInitiated'])).toEqual({ eventType: 'call.initiated', callId: 'v3:MdI91X4lWFEs7IgbBEOT9M4AigoY08M0WWZFISt1Yw2axZ_IiE4pqg' });
    expect(parseTelnyxEvent(HOOKS['callAnswered'])).toEqual({ eventType: 'call.answered', callId: 'v3:MdI91X4lWFEs7IgbBEOT9M4AigoY08M0WWZFISt1Yw2axZ_IiE4pqg' });
    expect(parseTelnyxEvent(HOOKS['callHangup'])).toEqual({
      eventType: 'call.hangup',
      callId: 'v3:MdI91X4lWFEs7IgbBEOT9M4AigoY08M0WWZFISt1Yw2axZ_IiE4pqg',
      hangupCause: 'call_rejected',
    });
    expect(parseTelnyxEvent(HOOKS['streamingStarted'])).toEqual({ eventType: 'streaming.started', callId: 'v2:T02llQxIyaRkhfRKxgAP8nY511EhFLizdvdUKJiSw8d6A9BborherQ' });
    expect(parseTelnyxEvent(HOOKS['streamingStopped'])).toEqual({ eventType: 'streaming.stopped', callId: 'v2:T02llQxIyaRkhfRKxgAP8nY511EhFLizdvdUKJiSw8d6A9BborherQ' });
    expect(parseTelnyxEvent(HOOKS['streamingFailed'])).toEqual({
      eventType: 'streaming.failed',
      callId: '31f19208-5db0-11ec-9ea7-02420a0d3a69',
      failureReason: 'connection_failed',
    });
  });

  it('accepts raw JSON text and Buffers', () => {
    expect(parseTelnyxEvent(JSON.stringify(HOOKS['callAnswered']))?.eventType).toBe('call.answered');
    expect(parseTelnyxEvent(Buffer.from(JSON.stringify(HOOKS['callHangup'])))?.hangupCause).toBe('call_rejected');
  });

  it('returns null for unknown events and malformed bodies', () => {
    expect(parseTelnyxEvent({ data: { event_type: 'call.bridged', payload: { call_control_id: 'x' } } })).toBeNull();
    expect(parseTelnyxEvent({ data: { event_type: 'call.answered', payload: {} } })).toBeNull();
    expect(parseTelnyxEvent({ data: { event_type: 'call.answered' } })).toBeNull();
    expect(parseTelnyxEvent({ data: null })).toBeNull();
    expect(parseTelnyxEvent('not json')).toBeNull();
    expect(parseTelnyxEvent(null)).toBeNull();
    expect(parseTelnyxEvent([])).toBeNull();
    expect(parseTelnyxEvent(42)).toBeNull();
  });
});
