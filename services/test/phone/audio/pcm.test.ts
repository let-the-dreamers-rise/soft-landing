/**
 * PCM16 primitives for the phone voice agent: base64/Buffer codecs, resampling (incl. anti-alias),
 * WAV encode/decode, levels and helpers. Synthetic signals only.
 */
import { describe, expect, it } from 'vitest';
import {
  concatPcm,
  decodeWav,
  durationMs,
  encodeWav,
  pcmFromBase64,
  pcmFromBuffer,
  pcmToBase64,
  pcmToBuffer,
  resample,
  rmsDbfs,
} from '../../../src/phone/audio/pcm.js';

function sine(freq: number, rate: number, seconds: number, amp = 10000): Int16Array {
  const n = Math.round(rate * seconds);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round(amp * Math.sin((2 * Math.PI * freq * i) / rate));
  return out;
}

/** RMS of the middle part of a signal (skips filter edge effects). */
function midRms(pcm: Int16Array, edgeFraction = 0.1): number {
  const s = Math.floor(pcm.length * edgeFraction);
  const e = pcm.length - s;
  let sum = 0;
  for (let i = s; i < e; i++) sum += pcm[i]! * pcm[i]!;
  return Math.sqrt(sum / (e - s));
}

/** Frequency estimate from sign changes over the middle of the signal. */
function zeroCrossingHz(pcm: Int16Array, rate: number): number {
  const s = Math.floor(pcm.length * 0.1);
  const e = pcm.length - s;
  let crossings = 0;
  for (let i = s + 1; i < e; i++) {
    if ((pcm[i - 1]! < 0) !== (pcm[i]! < 0)) crossings++;
  }
  return crossings / 2 / ((e - s) / rate);
}

describe('base64 and Buffer codecs', () => {
  it('round-trips samples including negatives and extremes', () => {
    const pcm = Int16Array.from([0, 1, -1, 12345, -12345, 32767, -32768, 256, -256]);
    const b64 = pcmToBase64(pcm);
    expect(Array.from(pcmFromBase64(b64))).toEqual(Array.from(pcm));
  });

  it('encodes little-endian', () => {
    const buf = pcmToBuffer(Int16Array.from([0x0102, -2]));
    expect(Array.from(buf)).toEqual([0x02, 0x01, 0xfe, 0xff]);
    expect(Array.from(pcmFromBuffer(buf))).toEqual([0x0102, -2]);
  });

  it('ignores an odd trailing byte', () => {
    const b64 = Buffer.from([0x01, 0x00, 0xff, 0xff, 0x7f]).toString('base64');
    expect(Array.from(pcmFromBase64(b64))).toEqual([1, -1]);
    expect(pcmFromBase64('').length).toBe(0);
  });

  it('decodes from an unaligned Buffer view', () => {
    const backing = Buffer.alloc(9);
    const view = backing.subarray(1); // byteOffset 1: an Int16Array view would throw
    Buffer.from([0x34, 0x12, 0x00, 0x80, 0xff, 0x7f, 0x02, 0x00]).copy(view);
    expect(view.byteOffset % 2).toBe(1);
    expect(Array.from(pcmFromBuffer(view))).toEqual([0x1234, -32768, 32767, 2]);
  });
});

describe('resample', () => {
  const pairs: Array<[number, number]> = [
    [22050, 8000],
    [24000, 8000],
    [16000, 8000],
    [8000, 16000],
    [44100, 16000],
    [8000, 24000],
  ];

  it.each(pairs)('output length is round(n * to / from) for %i -> %i', (from, to) => {
    for (const n of [0, 1, 7, 1000, 12345]) {
      const out = resample(new Int16Array(n), from, to);
      expect(out.length).toBe(Math.round((n * to) / from));
    }
  });

  it('returns a copy when rates are equal', () => {
    const pcm = Int16Array.from([1, 2, 3]);
    const out = resample(pcm, 8000, 8000);
    expect(Array.from(out)).toEqual([1, 2, 3]);
    expect(out).not.toBe(pcm);
  });

  it('rejects invalid rates', () => {
    expect(() => resample(new Int16Array(4), 0, 8000)).toThrow(/invalid rates/);
    expect(() => resample(new Int16Array(4), 8000, Number.NaN)).toThrow(/invalid rates/);
  });

  it.each(pairs)('preserves a DC level for %i -> %i', (from, to) => {
    const out = resample(new Int16Array(from / 10).fill(-7000), from, to);
    for (const v of out) expect(Math.abs(v + 7000)).toBeLessThanOrEqual(1);
  });

  it('keeps frequency and amplitude of 440 Hz at 22050 -> 8000', () => {
    const input = sine(440, 22050, 1);
    const out = resample(input, 22050, 8000);
    expect(zeroCrossingHz(out, 8000)).toBeCloseTo(440, -1); // within ±5 Hz
    expect(Math.abs(zeroCrossingHz(out, 8000) - 440)).toBeLessThan(3);
    const ratio = midRms(out) / midRms(input);
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
  });

  it('attenuates a 6000 Hz tone by at least 20 dB at 24000 -> 8000 (anti-alias)', () => {
    const input = sine(6000, 24000, 1);
    const out = resample(input, 24000, 8000);
    const db = 20 * Math.log10(midRms(out) / midRms(input));
    expect(db).toBeLessThan(-20);
  });

  it('keeps frequency when upsampling 8000 -> 16000', () => {
    const input = sine(1000, 8000, 1);
    const out = resample(input, 8000, 16000);
    expect(Math.abs(zeroCrossingHz(out, 16000) - 1000)).toBeLessThan(3);
    const ratio = midRms(out) / midRms(input);
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
  });

  it('clamps to int16', () => {
    // A full-scale square wave overshoots after low-pass filtering (Gibbs); output must stay in range.
    const sq = new Int16Array(4410);
    for (let i = 0; i < sq.length; i++) sq[i] = Math.floor(i / 20) % 2 === 0 ? 32767 : -32768;
    const out = resample(sq, 44100, 16000);
    for (const v of out) {
      expect(v).toBeGreaterThanOrEqual(-32768);
      expect(v).toBeLessThanOrEqual(32767);
    }
  });

  it('is fast enough for real time (5 s at 22050 -> 8000 under 200 ms)', () => {
    const clip = sine(440, 22050, 5);
    resample(clip.subarray(0, 2205), 22050, 8000); // warm up JIT and kernel cache
    const t0 = performance.now();
    const out = resample(clip, 22050, 8000);
    const elapsed = performance.now() - t0;
    expect(out.length).toBe(40000);
    expect(elapsed).toBeLessThan(200);
  });
});

describe('WAV', () => {
  it('round-trips mono PCM16 with a 44-byte header', () => {
    const pcm = sine(300, 16000, 0.05);
    const wav = encodeWav(pcm, 16000);
    expect(wav.length).toBe(44 + pcm.length * 2);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    const back = decodeWav(wav);
    expect(back.sampleRate).toBe(16000);
    expect(Array.from(back.pcm)).toEqual(Array.from(pcm));
  });

  it('skips unknown chunks and mixes stereo down to mono', () => {
    const frames = [
      [1000, 3000],
      [-2000, -4000],
      [32767, 32767],
    ];
    const list = Buffer.concat([Buffer.from('LIST', 'ascii'), u32(3), Buffer.from('abc\0', 'binary')]); // odd size, padded
    const fmt = Buffer.alloc(24);
    fmt.write('fmt ', 0, 'ascii');
    fmt.writeUInt32LE(16, 4);
    fmt.writeUInt16LE(1, 8);
    fmt.writeUInt16LE(2, 10);
    fmt.writeUInt32LE(22050, 12);
    fmt.writeUInt32LE(22050 * 4, 16);
    fmt.writeUInt16LE(4, 20);
    fmt.writeUInt16LE(16, 22);
    const samples = pcmToBuffer(Int16Array.from(frames.flat()));
    const data = Buffer.concat([Buffer.from('data', 'ascii'), u32(samples.length), samples]);
    const body = Buffer.concat([Buffer.from('WAVE', 'ascii'), list, fmt, data]);
    const wav = Buffer.concat([Buffer.from('RIFF', 'ascii'), u32(body.length), body]);
    const out = decodeWav(wav);
    expect(out.sampleRate).toBe(22050);
    expect(Array.from(out.pcm)).toEqual([2000, -3000, 32767]);
  });

  it('rejects non-PCM16 files with a clear error', () => {
    const wav = encodeWav(new Int16Array(10), 8000);
    const float = Buffer.from(wav);
    float.writeUInt16LE(3, 20); // IEEE float
    expect(() => decodeWav(float)).toThrow(/only 16-bit PCM/);
    const eightBit = Buffer.from(wav);
    eightBit.writeUInt16LE(8, 34);
    expect(() => decodeWav(eightBit)).toThrow(/only 16-bit PCM/);
    expect(() => decodeWav(Buffer.from('not a wav file'))).toThrow(/RIFF/);
  });
});

describe('levels and helpers', () => {
  it('reports -100 dBFS for silence and empty ranges', () => {
    expect(rmsDbfs(new Int16Array(160))).toBe(-100);
    expect(rmsDbfs(new Int16Array(0))).toBe(-100);
    expect(rmsDbfs(Int16Array.from([5, 5]), 1, 1)).toBe(-100);
  });

  it('reports about 0 dBFS for a full-scale square wave', () => {
    const sq = new Int16Array(800);
    for (let i = 0; i < sq.length; i++) sq[i] = i % 2 === 0 ? 32767 : -32768;
    expect(rmsDbfs(sq)).toBeCloseTo(0, 2);
  });

  it('reports about -3 dBFS for a full-scale sine and honours the range', () => {
    expect(rmsDbfs(sine(400, 8000, 0.1, 32767))).toBeCloseTo(-3.01, 1);
    const mixed = concatPcm([new Int16Array(100), Int16Array.from({ length: 100 }, () => 16384)]);
    expect(rmsDbfs(mixed, 100)).toBeCloseTo(-6.02, 1);
  });

  it('concatenates and computes durations', () => {
    const joined = concatPcm([Int16Array.from([1, 2]), new Int16Array(0), Int16Array.from([3])]);
    expect(Array.from(joined)).toEqual([1, 2, 3]);
    expect(durationMs(800, 8000)).toBe(100);
    expect(durationMs(24000, 24000)).toBe(1000);
  });
});

function u32(v: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v, 0);
  return b;
}
