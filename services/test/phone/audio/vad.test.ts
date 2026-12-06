/**
 * Energy VAD with endpointing. Synthetic 8 kHz / 16 kHz signals: seeded noise near -60 dBFS
 * plus "speech" made of 300 Hz + 800 Hz tones.
 */
import { describe, expect, it } from 'vitest';
import { concatPcm, rmsDbfs } from '../../../src/phone/audio/pcm.js';
import { Vad, type VadEvent, type VadOptions } from '../../../src/phone/audio/vad.js';

/** mulberry32: small deterministic PRNG. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Amplitude giving RMS at `dbfs`. Uniform noise in [-a, a] has RMS a / sqrt(3). */
const noiseAmp = (dbfs: number) => 32768 * 10 ** (dbfs / 20) * Math.sqrt(3);
/** Two equal sines of amplitude A have RMS A. */
const toneAmp = (dbfs: number) => 32768 * 10 ** (dbfs / 20);

type Segment = { ms: number; speechDbfs?: number };

/** Build a signal from segments: each is background noise, optionally plus speech tones. */
function signal(rate: number, segments: Segment[], seed = 1, noiseDbfs = -60): Int16Array {
  const rnd = prng(seed);
  const total = segments.reduce((s, x) => s + Math.round((x.ms * rate) / 1000), 0);
  const out = new Int16Array(total);
  const na = noiseAmp(noiseDbfs);
  let i = 0;
  for (const seg of segments) {
    const n = Math.round((seg.ms * rate) / 1000);
    const ta = seg.speechDbfs === undefined ? 0 : toneAmp(seg.speechDbfs);
    for (let k = 0; k < n; k++, i++) {
      const t = i / rate;
      const tone = ta * (Math.sin(2 * Math.PI * 300 * t) + Math.sin(2 * Math.PI * 800 * t));
      out[i] = Math.round(tone + (rnd() * 2 - 1) * na);
    }
  }
  return out;
}

function run(vad: Vad, pcm: Int16Array, chunk = 800): VadEvent[] {
  const events: VadEvent[] = [];
  for (let off = 0; off < pcm.length; off += chunk) events.push(...vad.push(pcm.subarray(off, off + chunk)));
  return events;
}

const starts = (ev: VadEvent[]) => ev.filter((e) => e.type === 'speech_start');
const ends = (ev: VadEvent[]) => ev.filter((e): e is Extract<VadEvent, { type: 'speech_end' }> => e.type === 'speech_end');

describe('Vad', () => {
  it('sanity: synthetic levels are what the tests assume', () => {
    expect(rmsDbfs(signal(8000, [{ ms: 1000 }]))).toBeCloseTo(-60, 0);
    expect(rmsDbfs(signal(8000, [{ ms: 1000, speechDbfs: -20 }]))).toBeCloseTo(-20, 0);
  });

  it('gives no events for background noise only', () => {
    const vad = new Vad({ sampleRate: 8000 });
    expect(run(vad, signal(8000, [{ ms: 5000 }]))).toEqual([]);
    expect(vad.speaking).toBe(false);
    expect(vad.noiseFloorDbfs).toBeGreaterThan(-64);
    expect(vad.noiseFloorDbfs).toBeLessThan(-58);
  });

  it('detects one 1 s utterance with accurate timing and audio', () => {
    const vad = new Vad({ sampleRate: 8000 });
    const ev = run(vad, signal(8000, [{ ms: 1000 }, { ms: 1000, speechDbfs: -20 }, { ms: 1500 }]));
    expect(ev.map((e) => e.type)).toEqual(['speech_start', 'speech_end']);
    const [start] = starts(ev);
    const [end] = ends(ev);
    expect(Math.abs(start!.atMs - 1000)).toBeLessThanOrEqual(60);
    expect(Math.abs(end!.atMs - 2000)).toBeLessThanOrEqual(60);
    expect(end!.reason).toBe('silence');
    expect(end!.durationMs).toBeCloseTo(end!.atMs - start!.atMs, 6);
    const audioMs = (end!.audio.length / 8000) * 1000;
    expect(audioMs).toBeGreaterThanOrEqual(1200 - 60);
    expect(audioMs).toBeLessThanOrEqual(1300 + 60);
    expect(vad.speaking).toBe(false);
  });

  it('reports speaking only between start and end', () => {
    const vad = new Vad({ sampleRate: 8000 });
    vad.push(signal(8000, [{ ms: 500 }]));
    expect(vad.speaking).toBe(false);
    const ev = vad.push(signal(8000, [{ ms: 300, speechDbfs: -20 }], 2));
    expect(starts(ev)).toHaveLength(1);
    expect(vad.speaking).toBe(true);
  });

  it('ignores a 100 ms click', () => {
    const vad = new Vad({ sampleRate: 8000 });
    expect(run(vad, signal(8000, [{ ms: 1000 }, { ms: 100, speechDbfs: -20 }, { ms: 1500 }]))).toEqual([]);
  });

  it('drops the end of an utterance shorter than minSpeechMs (start is tentative)', () => {
    const vad = new Vad({ sampleRate: 8000 });
    const ev = run(vad, signal(8000, [{ ms: 1000 }, { ms: 200, speechDbfs: -20 }, { ms: 1500 }]));
    expect(ev.map((e) => e.type)).toEqual(['speech_start']);
    expect(vad.speaking).toBe(false);
  });

  it('merges utterances separated by 300 ms and splits at 900 ms', () => {
    const merged = run(
      new Vad({ sampleRate: 8000 }),
      signal(8000, [{ ms: 800 }, { ms: 500, speechDbfs: -20 }, { ms: 300 }, { ms: 500, speechDbfs: -20 }, { ms: 1500 }]),
    );
    expect(merged.map((e) => e.type)).toEqual(['speech_start', 'speech_end']);
    expect(Math.abs(ends(merged)[0]!.atMs - 2100)).toBeLessThanOrEqual(60);

    const split = run(
      new Vad({ sampleRate: 8000 }),
      signal(8000, [{ ms: 800 }, { ms: 500, speechDbfs: -20 }, { ms: 900 }, { ms: 500, speechDbfs: -20 }, { ms: 1500 }]),
    );
    expect(split.map((e) => e.type)).toEqual(['speech_start', 'speech_end', 'speech_start', 'speech_end']);
    expect(Math.abs(starts(split)[1]!.atMs - 2200)).toBeLessThanOrEqual(60);
  });

  it('forces an end at maxUtteranceMs', () => {
    const vad = new Vad({ sampleRate: 8000, maxUtteranceMs: 2000 });
    const ev = run(vad, signal(8000, [{ ms: 500 }, { ms: 3000, speechDbfs: -20 }, { ms: 1500 }]));
    const [first] = ends(ev);
    expect(first!.reason).toBe('max_length');
    expect(Math.abs(first!.atMs - 2500)).toBeLessThanOrEqual(60);
    expect(first!.durationMs).toBeCloseTo(2000, 0);
    // Speech continues after the forced end, so a new utterance follows and ends on silence.
    expect(ev.map((e) => e.type)).toEqual(['speech_start', 'speech_end', 'speech_start', 'speech_end']);
    expect(ends(ev)[1]!.reason).toBe('silence');
  });

  it('gives identical events regardless of chunk size', () => {
    const pcm = signal(
      8000,
      [{ ms: 700 }, { ms: 600, speechDbfs: -22 }, { ms: 250 }, { ms: 400, speechDbfs: -18 }, { ms: 1000 }, { ms: 900, speechDbfs: -25 }, { ms: 1200 }],
      7,
    );
    const summary = (ev: VadEvent[]) =>
      ev.map((e) => (e.type === 'speech_end' ? { ...e, audio: Array.from(e.audio) } : e));
    const a = summary(run(new Vad({ sampleRate: 8000 }), pcm, 37));
    const b = summary(run(new Vad({ sampleRate: 8000 }), pcm, 800));
    expect(a.length).toBe(4);
    expect(a).toEqual(b);
  });

  it('echo guard: quiet speech is ignored during playback, loud barge-in still triggers', () => {
    const quiet = signal(8000, [{ ms: 1000 }, { ms: 1000, speechDbfs: -41 }, { ms: 1500 }], 3);

    const normal = run(new Vad({ sampleRate: 8000 }), quiet);
    expect(starts(normal)).toHaveLength(1); // would trigger without playback

    const guarded = new Vad({ sampleRate: 8000 });
    guarded.setPlayback(true);
    expect(run(guarded, quiet)).toEqual([]);

    const loud = new Vad({ sampleRate: 8000 });
    loud.setPlayback(true);
    const ev = run(loud, signal(8000, [{ ms: 1000 }, { ms: 1000, speechDbfs: -15 }, { ms: 1500 }], 4));
    expect(ev.map((e) => e.type)).toEqual(['speech_start', 'speech_end']);
  });

  it('reset drops the current utterance but keeps the noise floor', () => {
    const vad = new Vad({ sampleRate: 8000 });
    vad.push(signal(8000, [{ ms: 1000 }, { ms: 500, speechDbfs: -20 }], 5));
    expect(vad.speaking).toBe(true);
    const floor = vad.noiseFloorDbfs;
    vad.reset();
    expect(vad.speaking).toBe(false);
    expect(vad.noiseFloorDbfs).toBe(floor);
    expect(vad.push(signal(8000, [{ ms: 1500 }], 6))).toEqual([]);
  });

  it('works at 16000 Hz', () => {
    const vad = new Vad({ sampleRate: 16000 });
    const ev = run(vad, signal(16000, [{ ms: 1000 }, { ms: 1000, speechDbfs: -20 }, { ms: 1500 }]), 1600);
    expect(ev.map((e) => e.type)).toEqual(['speech_start', 'speech_end']);
    const end = ends(ev)[0]!;
    expect(Math.abs(starts(ev)[0]!.atMs - 1000)).toBeLessThanOrEqual(60);
    expect(Math.abs(end.atMs - 2000)).toBeLessThanOrEqual(60);
    const audioMs = (end.audio.length / 16000) * 1000;
    expect(audioMs).toBeGreaterThanOrEqual(1140);
    expect(audioMs).toBeLessThanOrEqual(1360);
  });

  it('pre-roll contains audio from before the start', () => {
    const opts: VadOptions = { sampleRate: 8000, preRollMs: 200 };
    const pcm = signal(8000, [{ ms: 1000 }, { ms: 1000, speechDbfs: -20 }, { ms: 1500 }]);
    const end = ends(run(new Vad(opts), pcm))[0]!;
    // The first 200 ms of the audio are the noise just before the speech began.
    expect(Array.from(end.audio.subarray(0, 1600))).toEqual(Array.from(pcm.subarray(6400, 8000)));
    expect(rmsDbfs(concatPcm([end.audio.subarray(1600, 1760)]))).toBeGreaterThan(-25);
  });
});
