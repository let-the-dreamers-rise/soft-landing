/**
 * Speech provider selection from env.
 *
 * STT order: DEEPGRAM_API_KEY -> Deepgram nova-3; WHISPER_SERVER_URL -> local whisper.cpp server.
 * TTS order: ELEVENLABS_API_KEY -> ElevenLabs; DEEPGRAM_API_KEY -> Deepgram Aura-2; PIPER_BIN + PIPER_MODEL -> local Piper.
 * Overrides: PHONE_STT=deepgram|whisper, PHONE_TTS=elevenlabs|deepgram|piper (ignored with a note if the
 * chosen provider is not configured).
 * Optional: DEEPGRAM_STT_MODEL, DEEPGRAM_STT_LANGUAGE, DEEPGRAM_TTS_MODEL, ELEVENLABS_VOICE_ID, ELEVENLABS_MODEL_ID.
 */
import { deepgramStt, whisperServerStt } from './stt.js';
import { deepgramTts, elevenLabsTts, piperTts } from './tts.js';
import type { Stt, Tts } from './types.js';

export type { Stt, Tts, TtsResult } from './types.js';
export * from './stt.js';
export {
  DEEPGRAM_TTS_RATES,
  DEFAULT_DEEPGRAM_VOICE,
  DEFAULT_ELEVENLABS_MODEL,
  DEFAULT_ELEVENLABS_VOICE,
  ELEVENLABS_PCM_RATES,
  deepgramTts,
  elevenLabsTts,
  pickRate,
  piperTts,
  readPiperSampleRate,
  type DeepgramTtsOptions,
  type ElevenLabsTtsOptions,
  type PiperTtsOptions,
  type SpawnImpl,
} from './tts.js';

export interface SpeechSelection {
  stt: Stt | null;
  tts: Tts | null;
  sttName: string;
  ttsName: string;
  notes: string[];
}

type Env = Record<string, string | undefined>;

const val = (env: Env, k: string): string | undefined => {
  const v = env[k]?.trim();
  return v ? v : undefined;
};

const STT_BUILDERS: Record<string, (env: Env) => Stt | null> = {
  deepgram: (env) => {
    const apiKey = val(env, 'DEEPGRAM_API_KEY');
    if (!apiKey) return null;
    return deepgramStt({
      apiKey,
      ...(val(env, 'DEEPGRAM_STT_MODEL') ? { model: val(env, 'DEEPGRAM_STT_MODEL') } : {}),
      ...(val(env, 'DEEPGRAM_STT_LANGUAGE') ? { language: val(env, 'DEEPGRAM_STT_LANGUAGE') } : {}),
    });
  },
  whisper: (env) => {
    const url = val(env, 'WHISPER_SERVER_URL');
    return url ? whisperServerStt({ url }) : null;
  },
};

const TTS_BUILDERS: Record<string, (env: Env) => Tts | null> = {
  elevenlabs: (env) => {
    const apiKey = val(env, 'ELEVENLABS_API_KEY');
    if (!apiKey) return null;
    return elevenLabsTts({
      apiKey,
      ...(val(env, 'ELEVENLABS_VOICE_ID') ? { voiceId: val(env, 'ELEVENLABS_VOICE_ID') } : {}),
      ...(val(env, 'ELEVENLABS_MODEL_ID') ? { modelId: val(env, 'ELEVENLABS_MODEL_ID') } : {}),
    });
  },
  deepgram: (env) => {
    const apiKey = val(env, 'DEEPGRAM_API_KEY');
    if (!apiKey) return null;
    return deepgramTts({ apiKey, ...(val(env, 'DEEPGRAM_TTS_MODEL') ? { model: val(env, 'DEEPGRAM_TTS_MODEL') } : {}) });
  },
  piper: (env) => {
    const bin = val(env, 'PIPER_BIN');
    const model = val(env, 'PIPER_MODEL');
    return bin && model ? piperTts({ bin, model }) : null;
  },
};

const STT_ORDER = ['deepgram', 'whisper'] as const;
const TTS_ORDER = ['elevenlabs', 'deepgram', 'piper'] as const;

function choose<T extends { name: string }>(
  kind: 'STT' | 'TTS',
  override: string | undefined,
  order: readonly string[],
  builders: Record<string, (env: Env) => T | null>,
  env: Env,
  notes: string[],
): { impl: T | null; name: string } {
  if (override) {
    const key = override.toLowerCase();
    const build = builders[key];
    if (!build) {
      notes.push(`PHONE_${kind}=${override} is not one of ${order.join('|')}; using the default order`);
    } else {
      const impl = build(env);
      if (impl) return { impl, name: impl.name };
      notes.push(`PHONE_${kind}=${key} is not configured (missing env); using the default order`);
    }
  }
  for (const key of order) {
    const impl = builders[key]!(env);
    if (impl) return { impl, name: impl.name };
  }
  notes.push(`no ${kind} provider configured`);
  return { impl: null, name: 'none' };
}

export function speechFromEnv(env: Env): SpeechSelection {
  const notes: string[] = [];
  const stt = choose('STT', val(env, 'PHONE_STT'), STT_ORDER, STT_BUILDERS, env, notes);
  const tts = choose('TTS', val(env, 'PHONE_TTS'), TTS_ORDER, TTS_BUILDERS, env, notes);
  return { stt: stt.impl, tts: tts.impl, sttName: stt.name, ttsName: tts.name, notes };
}
