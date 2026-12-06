import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { decodeWav, pcmFromBuffer, pcmToBuffer } from '../../src/phone/audio/pcm.js';
import {
  SpeechError,
  cleanWhisperText,
  deepgramStt,
  deepgramTts,
  elevenLabsTts,
  pickRate,
  piperTts,
  speechFromEnv,
  whisperServerStt,
  type FetchImpl,
} from '../../src/phone/speech/index.js';

const KEY = 'dg_secret_key_123456';

interface Captured {
  url: string;
  init: RequestInit;
}

function fakeFetch(respond: (c: Captured) => Response): { fetchImpl: FetchImpl; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetchImpl: FetchImpl = async (url, init) => {
    const c = { url, init: init ?? {} };
    calls.push(c);
    return respond(c);
  };
  return { fetchImpl, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const tone = (n: number) => Int16Array.from({ length: n }, (_, i) => Math.round(8000 * Math.sin(i / 5)));

describe('deepgramStt', () => {
  it('posts raw linear16 with the documented query and auth header, and parses the transcript', async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      json({ results: { channels: [{ alternatives: [{ transcript: ' How is my loan? ' }] }] } }),
    );
    const stt = deepgramStt({ apiKey: KEY, fetchImpl });
    const pcm = tone(800);
    const text = await stt.transcribe(pcm, 8000);
    expect(text).toBe('How is my loan?');
    expect(calls).toHaveLength(1);
    const u = new URL(calls[0]!.url);
    expect(u.origin + u.pathname).toBe('https://api.deepgram.com/v1/listen');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      encoding: 'linear16',
      sample_rate: '8000',
      channels: '1',
      model: 'nova-3',
      language: 'en-IN',
      smart_format: 'true',
    });
    const init = calls[0]!.init;
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Token ${KEY}`);
    expect(headers['Content-Type']).toBe('application/octet-stream');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = Buffer.from(init.body as Uint8Array);
    expect(body.equals(pcmToBuffer(pcm))).toBe(true);
  });

  it('honours model, language and sample rate options', async () => {
    const { fetchImpl, calls } = fakeFetch(() => json({ results: { channels: [{ alternatives: [{ transcript: 'x' }] }] } }));
    await deepgramStt({ apiKey: KEY, model: 'nova-2', language: 'multi', fetchImpl }).transcribe(tone(10), 16000);
    const q = new URL(calls[0]!.url).searchParams;
    expect(q.get('model')).toBe('nova-2');
    expect(q.get('language')).toBe('multi');
    expect(q.get('sample_rate')).toBe('16000');
  });

  it("returns '' for an empty transcript, a missing result, and empty audio (no request)", async () => {
    const empty = fakeFetch(() => json({ results: { channels: [{ alternatives: [{ transcript: '' }] }] } }));
    expect(await deepgramStt({ apiKey: KEY, fetchImpl: empty.fetchImpl }).transcribe(tone(10), 8000)).toBe('');
    const missing = fakeFetch(() => json({ results: { channels: [] } }));
    expect(await deepgramStt({ apiKey: KEY, fetchImpl: missing.fetchImpl }).transcribe(tone(10), 8000)).toBe('');
    const none = fakeFetch(() => json({}));
    expect(await deepgramStt({ apiKey: KEY, fetchImpl: none.fetchImpl }).transcribe(new Int16Array(0), 8000)).toBe('');
    expect(none.calls).toHaveLength(0);
  });

  it('throws SpeechError on non-2xx without leaking the key', async () => {
    const { fetchImpl } = fakeFetch(() => new Response(`invalid credentials for ${KEY}`, { status: 401 }));
    const err = await deepgramStt({ apiKey: KEY, fetchImpl })
      .transcribe(tone(10), 8000)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SpeechError);
    const se = err as SpeechError;
    expect(se.status).toBe(401);
    expect(se.provider).toBe('deepgram');
    expect(se.message).toContain('401');
    expect(se.message).not.toContain(KEY);
  });

  it('maps a timeout to SpeechError status 0', async () => {
    const fetchImpl: FetchImpl = (_u, init) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(init.signal!.reason));
      });
    const err = await deepgramStt({ apiKey: KEY, fetchImpl, timeoutMs: 20 })
      .transcribe(tone(10), 8000)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SpeechError);
    expect((err as SpeechError).status).toBe(0);
    expect((err as SpeechError).message).toContain('timed out');
  });

  it('honours a caller abort signal', async () => {
    const fetchImpl: FetchImpl = (_u, init) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(init.signal!.reason));
      });
    const ac = new AbortController();
    const p = deepgramStt({ apiKey: KEY, fetchImpl }).transcribe(tone(10), 8000, ac.signal);
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'SpeechError', message: expect.stringContaining('aborted') });
  });
});

describe('whisperServerStt', () => {
  it('posts multipart with a 16 kHz WAV file, temperature and response_format=json', async () => {
    const { fetchImpl, calls } = fakeFetch(() => json({ text: ' How is my loan?\n' }));
    const stt = whisperServerStt({ url: 'http://127.0.0.1:8178/', fetchImpl });
    const text = await stt.transcribe(tone(8000), 8000);
    expect(text).toBe('How is my loan?');
    expect(calls[0]!.url).toBe('http://127.0.0.1:8178/inference');
    expect(calls[0]!.init.method).toBe('POST');
    const form = calls[0]!.init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('temperature')).toBe('0.0');
    expect(form.get('response_format')).toBe('json');
    const file = form.get('file');
    expect(file).toBeInstanceOf(Blob);
    expect((file as File).name).toBe('utterance.wav');
    const wav = decodeWav(Buffer.from(await (file as Blob).arrayBuffer()));
    expect(wav.sampleRate).toBe(16000);
    // 1 s of 8 kHz audio resampled to 16 kHz is ~16000 samples.
    expect(Math.abs(wav.pcm.length - 16000)).toBeLessThanOrEqual(2);
  });

  it('keeps 16 kHz input as-is, strips [BLANK_AUDIO] and throws SpeechError on errors', async () => {
    const ok = fakeFetch(() => json({ text: ' [BLANK_AUDIO]' }));
    const pcm = tone(1600);
    expect(await whisperServerStt({ url: 'http://w', fetchImpl: ok.fetchImpl }).transcribe(pcm, 16000)).toBe('');
    const file = (ok.calls[0]!.init.body as FormData).get('file') as Blob;
    expect(decodeWav(Buffer.from(await file.arrayBuffer())).pcm).toEqual(pcm);

    const bad = fakeFetch(() => new Response('boom', { status: 500 }));
    await expect(whisperServerStt({ url: 'http://w', fetchImpl: bad.fetchImpl }).transcribe(pcm, 16000)).rejects.toMatchObject({
      name: 'SpeechError',
      status: 500,
      provider: 'whisper.cpp',
    });
    const errBody = fakeFetch(() => json({ error: 'failed to read WAV file' }));
    await expect(
      whisperServerStt({ url: 'http://w', fetchImpl: errBody.fetchImpl }).transcribe(pcm, 16000),
    ).rejects.toBeInstanceOf(SpeechError);
  });

  it('cleanWhisperText removes non-speech markers', () => {
    expect(cleanWhisperText(' (wind blowing) Land it. [Music] ')).toBe('Land it.');
  });
});

describe('deepgramTts', () => {
  it('requests linear16, container=none at the phone rate and parses raw PCM', async () => {
    const pcm = tone(400);
    const { fetchImpl, calls } = fakeFetch(() => new Response(new Uint8Array(pcmToBuffer(pcm)), { status: 200 }));
    const out = await deepgramTts({ apiKey: KEY, fetchImpl }).synthesize('Hello there', { sampleRate: 8000 });
    expect(out.sampleRate).toBe(8000);
    expect(out.pcm).toEqual(pcm);
    const u = new URL(calls[0]!.url);
    expect(u.origin + u.pathname).toBe('https://api.deepgram.com/v1/speak');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      model: 'aura-2-thalia-en',
      encoding: 'linear16',
      sample_rate: '8000',
      container: 'none',
    });
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Token ${KEY}`);
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ text: 'Hello there' });
  });

  it('falls back to a supported rate and errors without the key', async () => {
    const ok = fakeFetch(() => new Response(new Uint8Array(4), { status: 200 }));
    const out = await deepgramTts({ apiKey: KEY, fetchImpl: ok.fetchImpl }).synthesize('x', { sampleRate: 22050 });
    expect(out.sampleRate).toBe(24000);
    expect(new URL(ok.calls[0]!.url).searchParams.get('sample_rate')).toBe('24000');

    const bad = fakeFetch(() => new Response(`bad key ${KEY}`, { status: 403 }));
    const err = (await deepgramTts({ apiKey: KEY, fetchImpl: bad.fetchImpl })
      .synthesize('x', { sampleRate: 8000 })
      .catch((e: unknown) => e)) as SpeechError;
    expect(err).toBeInstanceOf(SpeechError);
    expect(err.status).toBe(403);
    expect(err.message).not.toContain(KEY);
  });

  it('rejects empty text', async () => {
    const { fetchImpl, calls } = fakeFetch(() => new Response(new Uint8Array(0)));
    await expect(deepgramTts({ apiKey: KEY, fetchImpl }).synthesize('  ', { sampleRate: 8000 })).rejects.toBeInstanceOf(SpeechError);
    expect(calls).toHaveLength(0);
  });
});

describe('elevenLabsTts', () => {
  const EL_KEY = 'sk_eleven_secret_999';

  it('posts to the voice with output_format=pcm_<rate>, xi-api-key and model_id', async () => {
    const pcm = tone(300);
    const { fetchImpl, calls } = fakeFetch(() => new Response(new Uint8Array(pcmToBuffer(pcm)), { status: 200 }));
    const out = await elevenLabsTts({ apiKey: EL_KEY, fetchImpl }).synthesize('Say land it', { sampleRate: 16000 });
    expect(out).toEqual({ pcm, sampleRate: 16000 });
    expect(calls[0]!.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb?output_format=pcm_16000');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers['xi-api-key']).toBe(EL_KEY);
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ text: 'Say land it', model_id: 'eleven_flash_v2_5' });
  });

  it('uses a custom voice, maps 8 kHz directly and never asks for 44.1 kHz', async () => {
    const { fetchImpl, calls } = fakeFetch(() => new Response(new Uint8Array(2), { status: 200 }));
    const tts = elevenLabsTts({ apiKey: EL_KEY, voiceId: 'abc DEF', modelId: 'eleven_flash_v2', fetchImpl });
    expect((await tts.synthesize('a', { sampleRate: 8000 })).sampleRate).toBe(8000);
    expect(calls[0]!.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/abc%20DEF?output_format=pcm_8000');
    expect((await tts.synthesize('a', { sampleRate: 44100 })).sampleRate).toBe(24000);
    expect(calls[1]!.url).toContain('output_format=pcm_24000');
  });

  it('throws SpeechError without the key', async () => {
    const { fetchImpl } = fakeFetch(() => json({ detail: { message: `quota exceeded ${EL_KEY}` } }, 401));
    const err = (await elevenLabsTts({ apiKey: EL_KEY, fetchImpl })
      .synthesize('x', { sampleRate: 8000 })
      .catch((e: unknown) => e)) as SpeechError;
    expect(err).toBeInstanceOf(SpeechError);
    expect(err.provider).toBe('elevenlabs');
    expect(err.message).not.toContain(EL_KEY);
  });
});

describe('pickRate', () => {
  it('prefers exact, then the next higher, then the highest', () => {
    expect(pickRate(8000, [8000, 16000])).toBe(8000);
    expect(pickRate(11025, [8000, 16000])).toBe(16000);
    expect(pickRate(96000, [8000, 16000])).toBe(16000);
  });
});

describe('speechFromEnv', () => {
  it('returns nulls with notes when nothing is configured', () => {
    const s = speechFromEnv({});
    expect(s.stt).toBeNull();
    expect(s.tts).toBeNull();
    expect(s.sttName).toBe('none');
    expect(s.ttsName).toBe('none');
    expect(s.notes).toEqual(['no STT provider configured', 'no TTS provider configured']);
  });

  it('prefers Deepgram STT and ElevenLabs TTS when all keys are present', () => {
    const s = speechFromEnv({
      DEEPGRAM_API_KEY: KEY,
      WHISPER_SERVER_URL: 'http://127.0.0.1:8178',
      ELEVENLABS_API_KEY: 'el',
      PIPER_BIN: 'piper.exe',
      PIPER_MODEL: 'v.onnx',
    });
    expect(s.sttName).toBe('deepgram');
    expect(s.ttsName).toBe('elevenlabs');
    expect(s.notes).toEqual([]);
  });

  it('falls through: Deepgram key gives Aura TTS; local only gives whisper + piper', () => {
    expect(speechFromEnv({ DEEPGRAM_API_KEY: KEY }).ttsName).toBe('deepgram-aura');
    const local = speechFromEnv({ WHISPER_SERVER_URL: 'http://w', PIPER_BIN: 'p', PIPER_MODEL: 'm.onnx' });
    expect(local.sttName).toBe('whisper.cpp');
    expect(local.ttsName).toBe('piper');
    expect(speechFromEnv({ PIPER_BIN: 'p' }).tts).toBeNull();
    expect(speechFromEnv({ DEEPGRAM_API_KEY: '  ' }).stt).toBeNull();
  });

  it('applies PHONE_STT / PHONE_TTS overrides', () => {
    const s = speechFromEnv({
      DEEPGRAM_API_KEY: KEY,
      WHISPER_SERVER_URL: 'http://w',
      ELEVENLABS_API_KEY: 'el',
      PIPER_BIN: 'p',
      PIPER_MODEL: 'm.onnx',
      PHONE_STT: 'whisper',
      PHONE_TTS: 'Piper',
    });
    expect(s.sttName).toBe('whisper.cpp');
    expect(s.ttsName).toBe('piper');
    const d = speechFromEnv({ DEEPGRAM_API_KEY: KEY, ELEVENLABS_API_KEY: 'el', PHONE_TTS: 'deepgram' });
    expect(d.ttsName).toBe('deepgram-aura');
  });

  it('notes an unconfigured or unknown override and falls back to the default order', () => {
    const s = speechFromEnv({ WHISPER_SERVER_URL: 'http://w', PHONE_STT: 'deepgram', PHONE_TTS: 'polly' });
    expect(s.sttName).toBe('whisper.cpp');
    expect(s.ttsName).toBe('none');
    expect(s.notes.some((n) => n.includes('PHONE_STT=deepgram is not configured'))).toBe(true);
    expect(s.notes.some((n) => n.includes('PHONE_TTS=polly is not one of'))).toBe(true);
    expect(s.notes.join(' ')).not.toContain(KEY);
  });
});

describe('piperTts (fake bin = node + script)', () => {
  let dir: string;
  let script: string;
  let model: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'piper-fake-'));
    script = join(dir, 'fake-piper.mjs');
    // Echoes argv to stderr-free JSON file, reads one stdin line, writes N samples of PCM16 LE.
    // --hang: never exit (to test abort). --fail: exit 3 with a stderr message.
    writeFileSync(
      script,
      `import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
writeFileSync(${JSON.stringify(join(dir, 'argv.json'))}, JSON.stringify(args));
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  writeFileSync(${JSON.stringify(join(dir, 'stdin.txt'))}, input);
  if (args.includes('--fail')) { process.stderr.write('Unable to load model'); process.exit(3); }
  if (args.includes('--hang')) { setInterval(() => {}, 1000); return; }
  const n = 1000;
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(i - 500, i * 2);
  process.stdout.write(buf);
});
`,
    );
    model = join(dir, 'voice.onnx');
    writeFileSync(`${model}.json`, JSON.stringify({ audio: { sample_rate: 22050 } }));
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('spawns with --model/--output-raw, writes text to stdin and reads PCM at the model rate', async () => {
    const tts = piperTts({ bin: process.execPath, argsPrefix: [script], model, speaker: 2, lengthScale: 0.9 });
    const out = await tts.synthesize('How is\nmy loan', { sampleRate: 8000 });
    expect(out.sampleRate).toBe(22050);
    expect(out.pcm.length).toBe(1000);
    expect(out.pcm[0]).toBe(-500);
    expect(out.pcm[999]).toBe(499);
    const { readFileSync } = await import('node:fs');
    expect(JSON.parse(readFileSync(join(dir, 'argv.json'), 'utf8'))).toEqual([
      '--model',
      model,
      '--output-raw',
      '--speaker',
      '2',
      '--length_scale',
      '0.9',
    ]);
    expect(readFileSync(join(dir, 'stdin.txt'), 'utf8')).toBe('How is my loan\n');
  });

  it('kills the process on abort', async () => {
    const tts = piperTts({ bin: process.execPath, argsPrefix: [script, '--hang'], model });
    const ac = new AbortController();
    const p = tts.synthesize('hello', { sampleRate: 8000, signal: ac.signal });
    setTimeout(() => ac.abort(), 300);
    const t0 = Date.now();
    await expect(p).rejects.toMatchObject({ name: 'SpeechError', provider: 'piper', message: expect.stringContaining('aborted') });
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('times out a hung process', async () => {
    const tts = piperTts({ bin: process.execPath, argsPrefix: [script, '--hang'], model, timeoutMs: 300 });
    await expect(tts.synthesize('hello', { sampleRate: 8000 })).rejects.toMatchObject({
      message: expect.stringContaining('timed out'),
    });
  });

  it('reports a non-zero exit with stderr, a missing binary and a missing voice config', async () => {
    const fail = piperTts({ bin: process.execPath, argsPrefix: [script, '--fail'], model });
    await expect(fail.synthesize('hi', { sampleRate: 8000 })).rejects.toMatchObject({
      message: expect.stringMatching(/exit 3: Unable to load model/),
    });
    const missingBin = piperTts({ bin: join(dir, 'no-such-piper.exe'), model });
    await expect(missingBin.synthesize('hi', { sampleRate: 8000 })).rejects.toMatchObject({
      message: expect.stringContaining('spawn failed'),
    });
    const noCfg = piperTts({ bin: process.execPath, argsPrefix: [script], model: join(dir, 'missing.onnx') });
    await expect(noCfg.synthesize('hi', { sampleRate: 8000 })).rejects.toMatchObject({
      message: expect.stringContaining('voice config not found'),
    });
  });

  it('accepts an injected spawnImpl and a sampleRate override', async () => {
    const { spawn } = await import('node:child_process');
    let called = 0;
    const tts = piperTts({
      bin: process.execPath,
      argsPrefix: [script],
      model: join(dir, 'whatever.onnx'),
      sampleRate: 16000,
      spawnImpl: ((...a: Parameters<typeof spawn>) => {
        called++;
        return spawn(...a);
      }) as typeof spawn,
    });
    const out = await tts.synthesize('x', { sampleRate: 8000 });
    expect(called).toBe(1);
    expect(out.sampleRate).toBe(16000);
    expect(pcmFromBuffer(pcmToBuffer(out.pcm))).toEqual(out.pcm);
  });
});
