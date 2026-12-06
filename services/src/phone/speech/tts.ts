/**
 * Text-to-speech providers for the phone agent. All return mono PCM16.
 *
 * - deepgramTts: Deepgram Aura-2 REST (`POST /v1/speak`).
 *   Docs (checked Dec 6 2026):
 *   - https://developers.deepgram.com/docs/tts-models  (model names `aura-2-<voice>-en`, e.g. `aura-2-thalia-en`; body `{"text": ...}`)
 *   - https://developers.deepgram.com/docs/tts-media-output-settings  (REST `encoding=linear16` with `container=none`
 *     supports sample_rate 8000, 16000, 24000 (default), 32000, 48000; `container=none` avoids WAV-header clicks on telephony)
 *   - https://deepgram.com/pricing  (Aura-2 $0.030 per 1k characters, billed against the free $200 credit)
 *
 * - elevenLabsTts: ElevenLabs `POST /v1/text-to-speech/{voice_id}?output_format=pcm_<rate>`, header `xi-api-key`.
 *   Docs (checked Dec 6 2026):
 *   - https://elevenlabs.io/docs/api-reference/text-to-speech/convert  (output_format values include pcm_8000, pcm_16000,
 *     pcm_22050, pcm_24000, pcm_32000, pcm_44100, pcm_48000, ulaw_8000; "PCM and WAV formats with 44.1kHz sample rate
 *     requires you to be subscribed to Pro tier or above")
 *   - https://elevenlabs.io/docs/models  (`eleven_flash_v2_5`, ~100 ms median latency)
 *   - https://elevenlabs.io/docs/quickstart  (premade voice "George" = JBFqnCBsd6RMkjVDRZzb)
 *   - https://elevenlabs.io/pricing/api  (Free: 20,000 characters on Turbo/Flash-class models; Voice Library voices
 *     cannot be used through the API on Free, so the default is a premade voice)
 *   We only request pcm rates <= 24000, which the Free tier allows, and never 44.1 kHz.
 *
 * - piperTts: local Piper (free, offline). The Windows binary comes from rhasspy/piper release
 *   2023.11.14-2 (`piper_windows_amd64.zip`, https://github.com/rhasspy/piper/releases). Its successor
 *   OHF-Voice/piper1-gpl ships Python wheels only (https://github.com/OHF-Voice/piper1-gpl/releases), no .exe.
 *   CLI: `piper --model <voice>.onnx --output-raw` reads text lines on stdin and writes raw PCM16 LE mono on
 *   stdout at the voice's `audio.sample_rate` from `<voice>.onnx.json`.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

import { pcmFromBuffer } from '../audio/pcm.js';
import {
  DEFAULT_SPEECH_TIMEOUT_MS,
  type FetchImpl,
  SpeechError,
  httpFailure,
  speechFetch,
  speechSignal,
} from './stt.js';
import type { Tts, TtsResult } from './types.js';

export { SpeechError } from './stt.js';

/** Deepgram REST linear16 + container=none sample rates. */
export const DEEPGRAM_TTS_RATES = [8000, 16000, 24000, 32000, 48000] as const;
/** ElevenLabs pcm_* rates usable on the Free tier (44.1 kHz needs Pro, so it is excluded; 48 kHz also skipped). */
export const ELEVENLABS_PCM_RATES = [8000, 16000, 22050, 24000] as const;

export const DEFAULT_DEEPGRAM_VOICE = 'aura-2-thalia-en';
/** "George", a premade voice from the ElevenLabs quickstart (usable via API on Free). */
export const DEFAULT_ELEVENLABS_VOICE = 'JBFqnCBsd6RMkjVDRZzb';
export const DEFAULT_ELEVENLABS_MODEL = 'eleven_flash_v2_5';

/** Pick `want` if supported, else the lowest supported rate >= want, else the highest. */
export function pickRate(want: number, supported: readonly number[]): number {
  if (supported.includes(want)) return want;
  const up = supported.filter((r) => r >= want);
  return up.length ? Math.min(...up) : Math.max(...supported);
}

function requireText(provider: string, text: string): string {
  const t = text.trim();
  if (!t) throw new SpeechError(provider, 0, 'empty text');
  return t;
}

export interface DeepgramTtsOptions {
  apiKey: string;
  /** Aura-2 voice id, default 'aura-2-thalia-en'. */
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: FetchImpl;
}

export function deepgramTts(opts: DeepgramTtsOptions): Tts {
  const name = 'deepgram-aura';
  const model = opts.model ?? DEFAULT_DEEPGRAM_VOICE;
  const base = (opts.baseUrl ?? 'https://api.deepgram.com').replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? DEFAULT_SPEECH_TIMEOUT_MS;
  const fetchImpl: FetchImpl = opts.fetchImpl ?? ((u, i) => fetch(u, i));

  return {
    name,
    async synthesize(text, { sampleRate, signal }) {
      const body = requireText(name, text);
      const rate = pickRate(sampleRate, DEEPGRAM_TTS_RATES);
      const q = new URLSearchParams({ model, encoding: 'linear16', sample_rate: String(rate), container: 'none' });
      const res = await speechFetch(name, fetchImpl, `${base}/v1/speak?${q}`, {
        method: 'POST',
        headers: { Authorization: `Token ${opts.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: body }),
        signal: speechSignal(signal, timeoutMs),
      });
      if (!res.ok) throw new SpeechError(name, res.status, await httpFailure(res, [opts.apiKey]));
      return { pcm: pcmFromBuffer(Buffer.from(await res.arrayBuffer())), sampleRate: rate };
    },
  };
}

export interface ElevenLabsTtsOptions {
  apiKey: string;
  voiceId?: string;
  modelId?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: FetchImpl;
}

export function elevenLabsTts(opts: ElevenLabsTtsOptions): Tts {
  const name = 'elevenlabs';
  const voiceId = opts.voiceId || DEFAULT_ELEVENLABS_VOICE;
  const modelId = opts.modelId ?? DEFAULT_ELEVENLABS_MODEL;
  const base = (opts.baseUrl ?? 'https://api.elevenlabs.io').replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? DEFAULT_SPEECH_TIMEOUT_MS;
  const fetchImpl: FetchImpl = opts.fetchImpl ?? ((u, i) => fetch(u, i));

  return {
    name,
    async synthesize(text, { sampleRate, signal }) {
      const body = requireText(name, text);
      const rate = pickRate(sampleRate, ELEVENLABS_PCM_RATES);
      const url = `${base}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=pcm_${rate}`;
      const res = await speechFetch(name, fetchImpl, url, {
        method: 'POST',
        headers: { 'xi-api-key': opts.apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: body, model_id: modelId }),
        signal: speechSignal(signal, timeoutMs),
      });
      if (!res.ok) throw new SpeechError(name, res.status, await httpFailure(res, [opts.apiKey]));
      return { pcm: pcmFromBuffer(Buffer.from(await res.arrayBuffer())), sampleRate: rate };
    },
  };
}

/** Minimal spawn surface piperTts needs (lets tests inject a fake). */
export type SpawnImpl = typeof nodeSpawn;

export interface PiperTtsOptions {
  /** Path to piper(.exe). */
  bin: string;
  /** Path to the voice .onnx; `<model>.json` must sit next to it. */
  model: string;
  speaker?: number;
  /** >1 is slower speech. */
  lengthScale?: number;
  /** Args inserted before piper's own args (e.g. a script path when `bin` is node, for tests). */
  argsPrefix?: readonly string[];
  /** Override the sample rate instead of reading `<model>.json`. */
  sampleRate?: number;
  /** Default 15 s (first call loads the model). */
  timeoutMs?: number;
  spawnImpl?: SpawnImpl;
}

/** Read `audio.sample_rate` from a Piper voice config (`<model>.onnx.json`). */
export async function readPiperSampleRate(model: string): Promise<number> {
  const cfgPath = `${model}.json`;
  let raw: string;
  try {
    raw = await readFile(cfgPath, 'utf8');
  } catch {
    throw new SpeechError('piper', 0, `voice config not found: ${cfgPath}`);
  }
  const rate = (JSON.parse(raw) as { audio?: { sample_rate?: unknown } }).audio?.sample_rate;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    throw new SpeechError('piper', 0, `no audio.sample_rate in ${cfgPath}`);
  }
  return rate;
}

/**
 * Local Piper TTS. One process per call: simple, no shared state, and a hung
 * process is killed by the call's abort/timeout. Returns the voice's native rate
 * (typically 22050 Hz); the caller resamples to the phone line rate.
 */
export function piperTts(opts: PiperTtsOptions): Tts {
  const name = 'piper';
  const spawn = opts.spawnImpl ?? nodeSpawn;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  let ratePromise: Promise<number> | undefined;
  const nativeRate = () => {
    if (opts.sampleRate) return Promise.resolve(opts.sampleRate);
    ratePromise ??= readPiperSampleRate(opts.model).catch((e: unknown) => {
      ratePromise = undefined;
      throw e;
    });
    return ratePromise;
  };

  return {
    name,
    async synthesize(text, { signal }) {
      // Piper synthesizes one utterance per stdin line.
      const line = requireText(name, text).replace(/[\r\n]+/g, ' ');
      const sampleRate = await nativeRate();
      const args = [...(opts.argsPrefix ?? []), '--model', opts.model, '--output-raw'];
      if (opts.speaker !== undefined) args.push('--speaker', String(opts.speaker));
      if (opts.lengthScale !== undefined) args.push('--length_scale', String(opts.lengthScale));
      const sig = speechSignal(signal, timeoutMs);
      if (sig.aborted) throw new SpeechError(name, 0, 'aborted');

      return await new Promise<TtsResult>((resolve, reject) => {
        const child = spawn(opts.bin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        const chunks: Buffer[] = [];
        let stderr = '';
        let settled = false;
        const finish = (err: SpeechError | null, result?: TtsResult) => {
          if (settled) return;
          settled = true;
          sig.removeEventListener('abort', onAbort);
          if (err) reject(err);
          else resolve(result!);
        };
        const onAbort = () => {
          child.kill();
          const reason = (sig.reason as { name?: string } | undefined)?.name === 'TimeoutError' ? 'timed out' : 'aborted';
          finish(new SpeechError(name, 0, reason));
        };
        sig.addEventListener('abort', onAbort, { once: true });

        child.stdout.on('data', (c: Buffer) => chunks.push(c));
        child.stderr.on('data', (c: Buffer) => {
          if (stderr.length < 2000) stderr += c.toString();
        });
        child.on('error', (e) => finish(new SpeechError(name, 0, `spawn failed: ${e.message}`)));
        child.on('close', (code) => {
          if (code !== 0) {
            const tail = stderr.replace(/\s+/g, ' ').trim().slice(-160);
            finish(new SpeechError(name, 0, `exit ${code}${tail ? `: ${tail}` : ''}`));
            return;
          }
          finish(null, { pcm: pcmFromBuffer(Buffer.concat(chunks)), sampleRate });
        });
        child.stdin.on('error', () => {
          // EPIPE if the process died early; 'close' reports the real failure.
        });
        child.stdin.end(`${line}\n`, 'utf8');
      });
    },
  };
}
