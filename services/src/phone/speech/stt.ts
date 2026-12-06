/**
 * Speech-to-text providers for the phone agent.
 *
 * - deepgramStt: Deepgram pre-recorded REST (`POST /v1/listen`) with raw linear16.
 *   Docs (checked Dec 6 2026):
 *   - https://developers.deepgram.com/docs/pre-recorded-audio  (POST /v1/listen, `Authorization: Token <key>`, model=nova-3, smart_format=true)
 *   - https://developers.deepgram.com/docs/encoding            (raw audio needs `encoding=linear16`: "16-bit, little endian, signed PCM")
 *   - https://developers.deepgram.com/docs/sample-rate         (`sample_rate` is required together with `encoding` for raw audio)
 *   - https://developers.deepgram.com/docs/models-languages-overview (nova-3 monolingual lists English `en`, `en-US`, `en-AU`, `en-GB`, `en-IN`, `en-NZ`)
 *   - https://deepgram.com/pricing  (free $200 credit, "no credit card required", credit does not expire)
 *   nova-3 supports `en-IN` monolingual, so that is the default (Indian English callers on Exotel).
 *
 * - whisperServerStt: whisper.cpp `whisper-server` (examples/server), fully local and free.
 *   Docs: https://github.com/ggml-org/whisper.cpp/blob/master/examples/server/README.md
 *   (`POST /inference`, multipart/form-data fields `file`, `temperature`, `response_format=json`;
 *   "WAV files are passed to the inference model"). whisper wants 16 kHz mono, so we resample first.
 */
import { encodeWav, pcmToBuffer, resample } from '../audio/pcm.js';
import type { Stt } from './types.js';

/** A provider call failed. The message never contains credentials. */
export class SpeechError extends Error {
  readonly provider: string;
  /** HTTP status, or 0 for network, timeout, abort or local-process failures. */
  readonly status: number;

  constructor(provider: string, status: number, message: string) {
    super(`${provider}: ${message}`);
    this.name = 'SpeechError';
    this.provider = provider;
    this.status = status;
  }
}

export type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;

export const DEFAULT_SPEECH_TIMEOUT_MS = 8_000;

/** Combine the caller's signal (if any) with a per-call timeout. */
export function speechSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const t = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, t]) : t;
}

/** Short, key-free description of a failed HTTP response. */
export async function httpFailure(res: Response, secrets: readonly string[] = []): Promise<string> {
  let body = '';
  try {
    body = (await res.text()).replace(/\s+/g, ' ').trim().slice(0, 160);
  } catch {
    // unreadable body: status alone is enough
  }
  for (const s of secrets) if (s) body = body.split(s).join('***');
  return `HTTP ${res.status}${body ? ` ${body}` : ''}`;
}

/** fetch wrapper that turns network errors, timeouts and aborts into SpeechError. */
export async function speechFetch(
  provider: string,
  fetchImpl: FetchImpl,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetchImpl(url, init);
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    const why = name === 'TimeoutError' ? 'timed out' : name === 'AbortError' ? 'aborted' : 'network error';
    throw new SpeechError(provider, 0, why);
  }
}

export interface DeepgramSttOptions {
  apiKey: string;
  /** Default 'nova-3'. */
  model?: string;
  /** Default 'en-IN' (supported by nova-3 monolingual). Use 'multi' for code-switching. */
  language?: string;
  /** Default https://api.deepgram.com (EU: https://api.eu.deepgram.com). */
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: FetchImpl;
}

export function deepgramStt(opts: DeepgramSttOptions): Stt {
  const name = 'deepgram';
  const model = opts.model ?? 'nova-3';
  const language = opts.language ?? 'en-IN';
  const base = (opts.baseUrl ?? 'https://api.deepgram.com').replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? DEFAULT_SPEECH_TIMEOUT_MS;
  const fetchImpl: FetchImpl = opts.fetchImpl ?? ((u, i) => fetch(u, i));

  return {
    name,
    async transcribe(pcm, sampleRate, signal) {
      if (pcm.length === 0) return '';
      const q = new URLSearchParams({
        encoding: 'linear16',
        sample_rate: String(sampleRate),
        channels: '1',
        model,
        language,
        smart_format: 'true',
      });
      const res = await speechFetch(name, fetchImpl, `${base}/v1/listen?${q}`, {
        method: 'POST',
        headers: {
          Authorization: `Token ${opts.apiKey}`,
          // Raw audio: the format is declared by encoding/sample_rate, so the body is opaque bytes.
          'Content-Type': 'application/octet-stream',
        },
        body: new Uint8Array(pcmToBuffer(pcm)),
        signal: speechSignal(signal, timeoutMs),
      });
      if (!res.ok) throw new SpeechError(name, res.status, await httpFailure(res, [opts.apiKey]));
      const json = (await res.json()) as {
        results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> };
      };
      return (json.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '').trim();
    },
  };
}

export interface WhisperServerSttOptions {
  /** Base URL of whisper-server, e.g. http://127.0.0.1:8178 */
  url: string;
  /** Default '/inference' (whisper-server --inference-path). */
  inferencePath?: string;
  timeoutMs?: number;
  fetchImpl?: FetchImpl;
}

/** whisper.cpp models expect 16 kHz mono input. */
export const WHISPER_SAMPLE_RATE = 16_000;

export function whisperServerStt(opts: WhisperServerSttOptions): Stt {
  const name = 'whisper.cpp';
  const url = `${opts.url.replace(/\/+$/, '')}${opts.inferencePath ?? '/inference'}`;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_SPEECH_TIMEOUT_MS;
  const fetchImpl: FetchImpl = opts.fetchImpl ?? ((u, i) => fetch(u, i));

  return {
    name,
    async transcribe(pcm, sampleRate, signal) {
      if (pcm.length === 0) return '';
      const pcm16k = sampleRate === WHISPER_SAMPLE_RATE ? pcm : resample(pcm, sampleRate, WHISPER_SAMPLE_RATE);
      const wav = encodeWav(pcm16k, WHISPER_SAMPLE_RATE);
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'utterance.wav');
      form.append('temperature', '0.0');
      form.append('response_format', 'json');
      const res = await speechFetch(name, fetchImpl, url, {
        method: 'POST',
        body: form,
        signal: speechSignal(signal, timeoutMs),
      });
      if (!res.ok) throw new SpeechError(name, res.status, await httpFailure(res));
      const json = (await res.json()) as { text?: string; error?: string };
      if (typeof json.error === 'string') throw new SpeechError(name, res.status, json.error.slice(0, 160));
      return cleanWhisperText(json.text ?? '');
    },
  };
}

/** Drop whisper's non-speech markers such as "[BLANK_AUDIO]" or "(music)" and collapse whitespace. */
export function cleanWhisperText(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
