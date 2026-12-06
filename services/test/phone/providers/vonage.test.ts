import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { pcmFromBuffer } from '../../../src/phone/audio/pcm.js';
import {
  VONAGE_APPLICATIONS_URL,
  VONAGE_CALLS_URL,
  VONAGE_FINAL_STATUSES,
  VonageAdapter,
  VonageError,
  createVonageApplication,
  createVonageProvider,
  ensureVonageApplication,
  loadVonageConfig,
  parseVonageEvent,
  vonageCallBody,
  vonageFrameBytes,
  vonageJwt,
  vonageNcco,
  vonageTokenOf,
  type VonageConfig,
} from '../../../src/phone/providers/vonage.js';

const fx = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8')) as Record<string, unknown>;
const WS = fx('vonage-ws-messages.json');
const REST = fx('vonage-rest.json');
const ws = (k: string) => JSON.stringify(WS[k]);

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const APP_ID = 'aaaaaaaa-bbbb-cccc-dddd-0123456789ab';
const PUBLIC = 'https://sl.example.com';
const REQ = { to: '+91 98765 43210', loanId: '42', streamToken: 'tok_abc123' };
const tmp = mkdtempSync(join(tmpdir(), 'vonage-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;

type Call = { url: string; init: RequestInit };
function fakeFetch(responses: Array<{ status: number; body?: unknown }>) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = responses.shift() ?? { status: 500 };
    const body = r.body === undefined ? null : typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(r.status === 204 ? null : body, { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { impl, calls };
}

const header = (c: Call, k: string) => (c.init.headers as Record<string, string>)[k];

describe('loadVonageConfig', () => {
  it('needs something configured', () => {
    const r = loadVonageConfig({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(/VONAGE_APPLICATION_ID.*VONAGE_API_KEY/);
  });

  it('pairs key with secret and app id with private key', () => {
    const r = loadVonageConfig({ VONAGE_API_KEY: 'abcd1234', VONAGE_APPLICATION_ID: APP_ID });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toContain('VONAGE_API_SECRET is missing (same page as the API key)');
      expect(r.errors.some((e) => e.includes('VONAGE_PRIVATE_KEY_PATH'))).toBe(true);
    }
  });

  it('rejects a malformed app id, from, unreadable or non-PEM keys without echoing them', () => {
    const r = loadVonageConfig({ VONAGE_APPLICATION_ID: 'nope', VONAGE_PRIVATE_KEY: 'secret-not-a-pem', VONAGE_FROM: 'abc' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const all = r.errors.join('\n');
      expect(all).toMatch(/VONAGE_APPLICATION_ID must be/);
      expect(all).toMatch(/VONAGE_PRIVATE_KEY is not a PEM/);
      expect(all).toMatch(/VONAGE_FROM must be digits/);
      expect(all).not.toContain('secret-not-a-pem');
    }
    const r2 = loadVonageConfig({ VONAGE_APPLICATION_ID: APP_ID, VONAGE_PRIVATE_KEY_PATH: join(tmp, 'missing.key') });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.errors[0]).toMatch(/cannot be read/);
  });

  it('loads the key from a path (relative to baseDir) and defaults the trial caller id', () => {
    writeFileSync(join(tmp, 'private.key'), privateKey);
    const r = loadVonageConfig({ VONAGE_APPLICATION_ID: APP_ID, VONAGE_PRIVATE_KEY_PATH: 'private.key' }, { baseDir: tmp });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.privateKeyPem).toBe(privateKey);
      expect(r.config.from).toBe('123456789');
      expect(r.config.canCall).toBe(true);
    }
  });

  it('accepts an inline PEM with \\n escapes and strips + from VONAGE_FROM', () => {
    const r = loadVonageConfig({ VONAGE_APPLICATION_ID: APP_ID, VONAGE_PRIVATE_KEY: privateKey.replace(/\n/g, '\\n'), VONAGE_FROM: '+14155550100' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.privateKeyPem).toBe(privateKey);
      expect(r.config.from).toBe('14155550100');
    }
  });

  it('accepts api key + secret alone (app to be created), canCall false', () => {
    const r = loadVonageConfig({ VONAGE_API_KEY: 'abcd1234', VONAGE_API_SECRET: 's3cr3tS3cr3t' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config).toMatchObject({ apiKey: 'abcd1234', apiSecret: 's3cr3tS3cr3t', applicationId: null, canCall: false });
  });
});

describe('vonageJwt', () => {
  it('signs RS256 with the documented claims and verifies with the public key', () => {
    const now = 1_765_000_000_123;
    const jwt = vonageJwt({ applicationId: APP_ID, privateKeyPem: privateKey, now });
    const [h, p, s] = jwt.split('.');
    expect(decode(h!)).toEqual({ alg: 'RS256', typ: 'JWT' });
    const claims = decode(p!);
    expect(Object.keys(claims).sort()).toEqual(['application_id', 'exp', 'iat', 'jti']);
    expect(claims['application_id']).toBe(APP_ID);
    expect(claims['iat']).toBe(1_765_000_000);
    expect(claims['exp']).toBe(1_765_000_900);
    expect(claims['jti']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s!, 'base64url'))).toBe(true);
    const other = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    expect(verify('RSA-SHA256', Buffer.from(`${h}.${p}`), other.publicKey, Buffer.from(s!, 'base64url'))).toBe(false);
  });

  it('uses a fresh jti each time and enforces the 30 s .. 24 h lifetime', () => {
    const a = decode(vonageJwt({ applicationId: APP_ID, privateKeyPem: privateKey }).split('.')[1]!);
    const b = decode(vonageJwt({ applicationId: APP_ID, privateKeyPem: privateKey }).split('.')[1]!);
    expect(a['jti']).not.toBe(b['jti']);
    expect(() => vonageJwt({ applicationId: APP_ID, privateKeyPem: privateKey, ttlS: 10 })).toThrow(RangeError);
    expect(() => vonageJwt({ applicationId: APP_ID, privateKeyPem: privateKey, ttlS: 86401 })).toThrow(RangeError);
  });
});

describe('NCCO and call body', () => {
  it('builds the connect-to-websocket NCCO with the documented field names', () => {
    expect(vonageNcco(PUBLIC, REQ)).toEqual([
      {
        action: 'connect',
        eventUrl: ['https://sl.example.com/vonage/event?loan=42&t=tok_abc123'],
        eventMethod: 'POST',
        from: '123456789',
        limit: 300,
        endpoint: [
          {
            type: 'websocket',
            uri: 'wss://sl.example.com/vonage/media?loan=42',
            'content-type': 'audio/l16;rate=16000',
            headers: { loan: '42' },
            authorization: { type: 'custom', value: 'Bearer tok_abc123' },
          },
        ],
      },
    ]);
    expect(vonageNcco('http://localhost:8787/', REQ, 8000)[0]!.endpoint[0]!).toMatchObject({ uri: 'ws://localhost:8787/vonage/media?loan=42', 'content-type': 'audio/l16;rate=8000' });
    expect(() => vonageNcco(PUBLIC, REQ, 24000 as 16000)).toThrow(RangeError);
  });

  it('builds the POST /v1/calls body with digits-only numbers and timers', () => {
    const body = vonageCallBody({ from: '123456789' }, PUBLIC, REQ);
    expect(body).toEqual({
      to: [{ type: 'phone', number: '919876543210' }],
      from: { type: 'phone', number: '123456789' },
      ncco: vonageNcco(PUBLIC, REQ),
      event_url: ['https://sl.example.com/vonage/event?loan=42&t=tok_abc123'],
      event_method: 'POST',
      length_timer: 300,
      ringing_timer: 45,
    });
    expect(() => vonageCallBody({ from: '123456789' }, PUBLIC, { ...REQ, to: '12' })).toThrow(VonageError);
  });
});

describe('Applications API', () => {
  const opts = { apiKey: 'abcd1234', apiSecret: 's3cr3tS3cr3t', name: 'Soft Landing phone agent', answerUrl: `${PUBLIC}/vonage/answer`, eventUrl: `${PUBLIC}/vonage/event` };
  const created = () => ({ ...(REST['createApplicationResponse'] as object), keys: { public_key: publicKey, private_key: privateKey } });

  it('POSTs /v2/applications with Basic auth and the voice webhooks', async () => {
    const f = fakeFetch([{ status: 201, body: created() }]);
    const r = await createVonageApplication({ ...opts, fetchImpl: f.impl });
    expect(r).toEqual({ id: '78d335fa-323d-0114-9c3d-d6f0d48968cf', privateKeyPem: privateKey });
    expect(f.calls[0]!.url).toBe(VONAGE_APPLICATIONS_URL);
    expect(f.calls[0]!.url).toBe('https://api.nexmo.com/v2/applications');
    expect(f.calls[0]!.init.method).toBe('POST');
    expect(header(f.calls[0]!, 'authorization')).toBe(`Basic ${Buffer.from('abcd1234:s3cr3tS3cr3t').toString('base64')}`);
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({
      name: 'Soft Landing phone agent',
      capabilities: {
        voice: {
          webhooks: {
            answer_url: { address: 'https://sl.example.com/vonage/answer', http_method: 'POST' },
            event_url: { address: 'https://sl.example.com/vonage/event', http_method: 'POST' },
          },
        },
      },
    });
  });

  it('maps validation errors with invalid_parameters and never leaks the secret', async () => {
    const f = fakeFetch([{ status: 400, body: REST['createApplication400'] }]);
    const err = (await createVonageApplication({ ...opts, fetchImpl: f.impl }).catch((e: unknown) => e)) as VonageError;
    expect(err).toBeInstanceOf(VonageError);
    expect(err.status).toBe(400);
    expect(err.title).toBe('Bad Request');
    expect(err.message).toContain('answer_url.http_method: must be one of: GET, POST');
    expect(err.message).not.toContain('s3cr3t');
  });

  it('ensureVonageApplication writes the key under .secrets and returns id + path only', async () => {
    const f = fakeFetch([{ status: 201, body: created() }]);
    const r = await ensureVonageApplication({ ...opts, fetchImpl: f.impl, repoRoot: tmp });
    expect(r).toEqual({ id: '78d335fa-323d-0114-9c3d-d6f0d48968cf', privateKeyPath: '.secrets/vonage-private.key' });
    expect(readFileSync(join(tmp, '.secrets', 'vonage-private.key'), 'utf8')).toBe(privateKey);
    expect(JSON.stringify(r)).not.toContain('PRIVATE KEY');
    const loaded = loadVonageConfig({ VONAGE_APPLICATION_ID: r.id, VONAGE_PRIVATE_KEY_PATH: r.privateKeyPath }, { baseDir: tmp });
    expect(loaded.ok && loaded.config.canCall).toBe(true);
  });

  it('root .gitignore ignores .secrets/', () => {
    const gi = readFileSync(fileURLToPath(new URL('../../../../.gitignore', import.meta.url)), 'utf8');
    expect(gi.split(/\r?\n/)).toContain('.secrets/');
  });
});

describe('createVonageProvider', () => {
  const config: VonageConfig = { apiKey: null, apiSecret: null, applicationId: APP_ID, privateKeyPem: privateKey, from: '123456789', canCall: true };
  const logs: string[] = [];

  it('refuses to build without app id + key', () => {
    expect(() => createVonageProvider({ config: { ...config, privateKeyPem: null }, publicUrl: PUBLIC })).toThrow(/VONAGE_APPLICATION_ID/);
  });

  it('places a call with a valid Bearer JWT and returns the uuid', async () => {
    const f = fakeFetch([{ status: 201, body: REST['createCallResponse'] }]);
    const p = createVonageProvider({ config, publicUrl: PUBLIC, fetchImpl: f.impl, log: (l) => logs.push(l) });
    expect(p.name).toBe('vonage');
    const placed = await p.placeCall(REQ);
    expect(placed).toEqual({ callId: '63f61863-4a51-4f6b-86e1-46edebcf9356', mode: 'stream' });
    const c = f.calls[0]!;
    expect(c.url).toBe(VONAGE_CALLS_URL);
    expect(c.url).toBe('https://api.nexmo.com/v1/calls');
    expect(c.init.method).toBe('POST');
    const auth = header(c, 'authorization')!;
    expect(auth).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    const [h, pl, s] = auth.slice(7).split('.');
    expect(verify('RSA-SHA256', Buffer.from(`${h}.${pl}`), publicKey, Buffer.from(s!, 'base64url'))).toBe(true);
    expect(decode(pl!)['application_id']).toBe(APP_ID);
    expect(JSON.parse(String(c.init.body))).toEqual(vonageCallBody(config, PUBLIC, REQ));
    expect(logs.join('\n')).not.toContain(auth.slice(7));
  });

  it('hangs up with PUT /v1/calls/{uuid} {action: hangup}', async () => {
    const f = fakeFetch([{ status: 204 }]);
    const p = createVonageProvider({ config, publicUrl: PUBLIC, fetchImpl: f.impl, log: () => {} });
    await p.hangup('63f61863-4a51-4f6b-86e1-46edebcf9356');
    expect(f.calls[0]!.url).toBe('https://api.nexmo.com/v1/calls/63f61863-4a51-4f6b-86e1-46edebcf9356');
    expect(f.calls[0]!.init.method).toBe('PUT');
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({ action: 'hangup' });
    expect(header(f.calls[0]!, 'authorization')).toMatch(/^Bearer /);
  });

  it('maps errors to VonageError with title/detail and no JWT', async () => {
    const f = fakeFetch([{ status: 401, body: REST['createCallError401'] }, { status: 404, body: '' }]);
    const p = createVonageProvider({ config, publicUrl: PUBLIC, fetchImpl: f.impl, log: () => {} });
    const err = (await p.placeCall(REQ).catch((e: unknown) => e)) as VonageError;
    expect(err).toBeInstanceOf(VonageError);
    expect(err.status).toBe(401);
    expect(err.title).toBe('Unauthorized');
    expect(err.detail).toBe('You did not provide correct credentials.');
    expect(err.message).toBe('Vonage Voice API answered 401: Unauthorized (You did not provide correct credentials.)');
    const jwt = header(f.calls[0]!, 'authorization')!.slice(7);
    expect(err.message).not.toContain(jwt);
    const err2 = (await p.hangup('x-y-z-123456').catch((e: unknown) => e)) as VonageError;
    expect(err2.status).toBe(404);
    expect(err2.message).toBe('Vonage Voice API answered 404');
  });

  it('scrubs tokens a body might echo', async () => {
    const f = fakeFetch([{ status: 400, body: { title: 'Bad Request', detail: 'bad header Bearer eyJabc.def.ghi' } }]);
    const p = createVonageProvider({ config, publicUrl: PUBLIC, fetchImpl: f.impl, log: () => {} });
    const err = (await p.placeCall(REQ).catch((e: unknown) => e)) as VonageError;
    expect(err.message).not.toContain('eyJabc');
    expect(err.message).toContain('[redacted]');
  });

  it('fails clearly when the 201 has no uuid', async () => {
    const f = fakeFetch([{ status: 201, body: {} }]);
    const p = createVonageProvider({ config, publicUrl: PUBLIC, fetchImpl: f.impl, log: () => {} });
    await expect(p.placeCall(REQ)).rejects.toThrow(/no call uuid/);
  });

  it('exposes the media endpoint', () => {
    const p = createVonageProvider({ config, publicUrl: PUBLIC, log: () => {} });
    expect(p.media.path).toBe('/vonage/media');
    expect(p.media.createAdapter()).toBeInstanceOf(VonageAdapter);
  });
});

describe('vonageTokenOf', () => {
  const req = (headers: Record<string, string>, url = '/vonage/media?loan=42') => ({ headers, url }) as unknown as IncomingMessage;
  it('reads Authorization: Bearer <token>', () => {
    expect(vonageTokenOf(req({ authorization: 'Bearer tok_abc123' }))).toBe('tok_abc123');
    expect(vonageTokenOf(req({ authorization: 'bearer   tok_abc123 ' }))).toBe('tok_abc123');
  });
  it('falls back to query t, else null', () => {
    expect(vonageTokenOf(req({}, '/vonage/media?loan=42&t=qtok'))).toBe('qtok');
    expect(vonageTokenOf(req({ authorization: 'Basic abc' }, '/vonage/media?t=qtok'))).toBe('qtok');
    expect(vonageTokenOf(req({}))).toBeNull();
  });
});

describe('parseVonageEvent', () => {
  it('reads uuid, status and conversation_uuid', () => {
    expect(parseVonageEvent(REST['eventStarted'])).toEqual({ callId: 'aaaaaaaa-bbbb-cccc-dddd-0123456789ab', status: 'started', conversationUuid: 'CON-aaaaaaaa-bbbb-cccc-dddd-0123456789ab' });
    expect(parseVonageEvent(REST['eventDisconnected'])?.status).toBe('disconnected');
    expect(parseVonageEvent(REST['eventCompleted'])?.status).toBe('completed');
  });
  it('returns null for junk', () => {
    for (const b of [null, undefined, 'x', [], {}, { uuid: 'aaaaaaaa-1' }, { status: 'answered' }, { uuid: 5, status: 'answered' }]) expect(parseVonageEvent(b)).toBeNull();
  });
  it('final statuses', () => {
    for (const s of ['completed', 'failed', 'unanswered', 'busy', 'timeout', 'rejected', 'cancelled']) expect(VONAGE_FINAL_STATUSES.has(s)).toBe(true);
    for (const s of ['started', 'ringing', 'answered', 'disconnected', 'reconnecting']) expect(VONAGE_FINAL_STATUSES.has(s)).toBe(false);
  });
});

describe('VonageAdapter', () => {
  it('websocket:connected gives start with rate and our headers as params', () => {
    const a = new VonageAdapter();
    expect(a.receive(ws('connectedOurs'), false)).toEqual([{ type: 'start', callId: null, streamId: null, sampleRate: 16000, params: { loan: '42' }, from: null, to: null }]);
    expect(a.receive(ws('connected'), false)[0]).toMatchObject({ params: { prop1: 'value1', prop2: 'value2' } });
    const r = a.receive(ws('connectedReconnect'), false)[0];
    expect(r).toMatchObject({ type: 'start', params: { 'caller-id': '447700900123' } });
    const b = new VonageAdapter();
    expect(b.receive(Buffer.from(ws('connected8k')), false)[0]).toMatchObject({ sampleRate: 8000, params: { loan: '7' } });
    expect(b.sampleRate).toBe(8000);
  });

  it('notify, cleared and dtmf', () => {
    const a = new VonageAdapter();
    expect(a.receive(ws('notify'), false)).toEqual([{ type: 'mark', name: 'reply-3' }]);
    expect(a.receive(ws('notifyDocs'), false)).toEqual([]);
    expect(a.receive(ws('cleared'), false)).toEqual([{ type: 'cleared' }]);
    expect(a.receive(ws('dtmf'), false)).toEqual([{ type: 'dtmf', digit: '5' }]);
    expect(a.receive(JSON.stringify({ event: 'websocket:dtmf', digit: '55' }), false)).toEqual([]);
  });

  it('binary frames are LE PCM16 audio', () => {
    const a = new VonageAdapter();
    const buf = Buffer.from([0x01, 0x00, 0xff, 0x7f, 0x00, 0x80, 0xff, 0xff]);
    const ev = a.receive(buf, true);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.type).toBe('audio');
    if (ev[0]!.type === 'audio') expect(Array.from(ev[0]!.pcm)).toEqual([1, 32767, -32768, -1]);
  });

  it('malformed input gives [] and never throws', () => {
    const a = new VonageAdapter();
    for (const [d, bin] of [
      ['not json', false],
      ['[]', false],
      ['null', false],
      ['42', false],
      [JSON.stringify({ event: 'websocket:unknown' }), false],
      [JSON.stringify({ event: 'websocket:notify', payload: 'x' }), false],
      [JSON.stringify({ event: 'websocket:notify' }), false],
      ['text-as-binary', true],
      [Buffer.from([1]), true],
      [Buffer.alloc(0), true],
      [Buffer.from([0xff, 0xfe, 0x00]), false],
    ] as Array<[Buffer | string, boolean]>) {
      expect(() => a.receive(d, bin)).not.toThrow();
      expect(a.receive(d, bin)).toEqual([]);
    }
  });

  it('audio() emits exact 640-byte binary frames at 16 kHz with a zero-padded tail', () => {
    const a = new VonageAdapter();
    expect(vonageFrameBytes(16000)).toBe(640);
    expect(vonageFrameBytes(8000)).toBe(320);
    const pcm = new Int16Array(320 * 2 + 100).map((_, i) => (i % 2 ? -i : i));
    const frames = a.audio(pcm);
    expect(frames).toHaveLength(3);
    for (const f of frames) {
      expect(Buffer.isBuffer(f)).toBe(true);
      expect((f as Buffer).length).toBe(640);
    }
    const back = pcmFromBuffer(Buffer.concat(frames as Buffer[]));
    expect(Array.from(back.subarray(0, pcm.length))).toEqual(Array.from(pcm));
    expect(back.subarray(pcm.length).every((x) => x === 0)).toBe(true);
    // Little-endian on the wire: sample 3 = -3 = 0xfffd -> fd ff.
    expect((frames[0] as Buffer).subarray(6, 8)).toEqual(Buffer.from([0xfd, 0xff]));
    expect(a.audio(new Int16Array(0))).toEqual([]);
    expect(a.audio(new Int16Array(320))).toHaveLength(1);
  });

  it('audio() uses 320-byte frames after an 8 kHz connect', () => {
    const a = new VonageAdapter();
    a.receive(ws('connected8k'), false);
    const frames = a.audio(new Int16Array(500));
    expect(frames.map((f) => (f as Buffer).length)).toEqual([320, 320, 320, 320]);
  });

  it('mark and clear are JSON text commands', () => {
    const a = new VonageAdapter();
    expect(a.mark('reply-3')).toEqual([JSON.stringify({ action: 'notify', payload: { name: 'reply-3' } })]);
    expect(a.clear()).toEqual([JSON.stringify({ action: 'clear' })]);
    // The notify we send comes back as a mark.
    const echoed = { event: 'websocket:notify', payload: JSON.parse(a.mark('m1')[0] as string).payload };
    expect(a.receive(JSON.stringify(echoed), false)).toEqual([{ type: 'mark', name: 'm1' }]);
  });
});
