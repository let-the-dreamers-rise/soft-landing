/**
 * G.711 mu-law and A-law against the reference algorithm's known values, exhaustive round-trip
 * error bounds over every int16 sample, and decode-table symmetry.
 */
import { describe, expect, it } from 'vitest';
import { aLawDecode, aLawEncode, aLawTable, muLawDecode, muLawEncode, muLawTable } from '../../../src/phone/audio/g711.js';

const allSamples = () => {
  const a = new Int16Array(65536);
  for (let i = 0; i < 65536; i++) a[i] = i - 32768;
  return a;
};

describe('mu-law (PCMU)', () => {
  it('decodes the reference values', () => {
    const d = muLawDecode(Buffer.from([0x00, 0x80, 0xff, 0x7f, 0x01, 0x81, 0x7e, 0xfe, 0x0f, 0x8f]));
    expect(Array.from(d)).toEqual([-32124, 32124, 0, 0, -31100, 31100, -8, 8, -16764, 16764]);
  });

  it('encodes the reference values', () => {
    const e = muLawEncode(Int16Array.from([0, 1, -1, 32767, -32768, 32124, -32124, 8, -8, 100, -100]));
    expect(Array.from(e)).toEqual([0xff, 0xff, 0x7f, 0x80, 0x00, 0x80, 0x00, 0xfe, 0x7e, 0xf2, 0x72]);
  });

  it('every byte survives decode then encode (except negative zero 0x7F, which becomes 0xFF)', () => {
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const back = muLawEncode(muLawDecode(bytes));
    for (let b = 0; b < 256; b++) expect(back[b]).toBe(b === 0x7f ? 0xff : b);
  });

  it('round-trip error is within half a quantisation step for every int16 sample', () => {
    const x = allSamples();
    const y = muLawDecode(muLawEncode(x));
    let worst = 0;
    const bad: number[] = [];
    for (let i = 0; i < x.length; i++) {
      const err = Math.abs(y[i]! - x[i]!);
      // Step at segment e is 2^(e+3) and the biased value is >= 128 * 2^e, so error <= (|x| + 132) / 32.
      if (err > (Math.abs(x[i]!) + 132) / 32) bad.push(x[i]!);
      if (Math.abs(x[i]!) <= 32635) worst = Math.max(worst, err / (Math.abs(x[i]!) + 132));
    }
    expect(bad).toEqual([]);
    expect(worst).toBeLessThanOrEqual(1 / 32);
    // Small signals are near-exact.
    for (let s = -30; s <= 30; s++) expect(Math.abs(y[s + 32768]! - s)).toBeLessThanOrEqual(4);
  });

  it('decode table is odd-symmetric and monotonic', () => {
    const t = muLawTable();
    expect(t.length).toBe(256);
    for (let b = 0; b < 256; b++) expect(t[b]).toBe(-t[b ^ 0x80]! || 0);
    // Bytes 0xFF down to 0x80 are increasing positive magnitudes.
    for (let b = 0xfe; b >= 0x80; b--) expect(t[b]!).toBeGreaterThan(t[b + 1]!);
    expect(new Set(Array.from(t)).size).toBe(255); // 0x7F and 0xFF both mean 0
  });

  it('handles empty input and odd Buffer offsets', () => {
    expect(muLawEncode(new Int16Array(0)).length).toBe(0);
    expect(muLawDecode(Buffer.alloc(0)).length).toBe(0);
    const pooled = Buffer.from([0x11, 0xff, 0x80]).subarray(1);
    expect(Array.from(muLawDecode(pooled))).toEqual([0, 32124]);
  });
});

describe('A-law (PCMA)', () => {
  it('decodes the reference values', () => {
    const d = aLawDecode(Buffer.from([0xd5, 0x55, 0xaa, 0x2a, 0xd4, 0x54, 0x80, 0x00]));
    expect(Array.from(d)).toEqual([8, -8, 32256, -32256, 24, -24, 5504, -5504]);
  });

  it('encodes the reference values', () => {
    const e = aLawEncode(Int16Array.from([0, -1, 32767, -32768, 8, 24, -24]));
    expect(Array.from(e)).toEqual([0xd5, 0x55, 0xaa, 0x2a, 0xd5, 0xd4, 0x54]);
  });

  it('every byte survives decode then encode', () => {
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    expect(Array.from(aLawEncode(aLawDecode(bytes)))).toEqual(Array.from(bytes));
  });

  it('round-trip error is bounded for every int16 sample', () => {
    const x = allSamples();
    const y = aLawDecode(aLawEncode(x));
    const bad: number[] = [];
    let maxSmall = 0;
    for (let i = 0; i < x.length; i++) {
      const ax = Math.abs(x[i]!);
      const err = Math.abs(y[i]! - x[i]!);
      // Segments 0-1: step 16, so <= 8 off the centre plus the >>3 floor (<= 8). Above: <= |x| / 32 + 8.
      // Beyond the largest code (32256) the error is the clipping distance.
      if (err > Math.max(16, ax / 32 + 8) + (ax > 32256 ? ax - 32256 : 0)) bad.push(x[i]!);
      if (ax < 512) maxSmall = Math.max(maxSmall, err);
    }
    expect(bad).toEqual([]);
    expect(maxSmall).toBeLessThanOrEqual(16);
  });

  it('decode table is odd-symmetric, has no zero and is monotonic within each sign', () => {
    const t = aLawTable();
    for (let b = 0; b < 256; b++) {
      expect(t[b]).toBe(-t[b ^ 0x80]!);
      expect(t[b]).not.toBe(0);
    }
    const positives = Array.from(t).filter((v) => v > 0).sort((p, q) => p - q);
    expect(positives.length).toBe(128);
    expect(new Set(positives).size).toBe(128);
    expect(positives[0]).toBe(8);
    expect(positives[127]).toBe(32256);
  });
});
