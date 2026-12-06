/**
 * Speech provider contracts for the phone voice agent.
 *
 * Audio is always mono PCM16 samples (host Int16Array). The phone line
 * (Exotel AgentStream) runs at 8000 Hz by default, 16000 or 24000 optionally.
 */

/** Speech-to-text: one utterance of PCM in, one transcript out ('' for silence). */
export interface Stt {
  readonly name: string;
  transcribe(pcm: Int16Array, sampleRate: number, signal?: AbortSignal): Promise<string>;
}

export interface TtsResult {
  pcm: Int16Array;
  sampleRate: number;
}

/**
 * Text-to-speech. `opts.sampleRate` is the rate the caller wants. Providers that
 * can render that rate directly do so; others return their native rate and the
 * caller resamples (check `TtsResult.sampleRate`).
 */
export interface Tts {
  readonly name: string;
  synthesize(text: string, opts: { sampleRate: number; signal?: AbortSignal }): Promise<TtsResult>;
}
