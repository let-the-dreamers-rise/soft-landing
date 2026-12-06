/**
 * PCM16 audio primitives for the phone voice agent.
 *
 * Exotel AgentStream sends and expects raw PCM: 16-bit signed, little-endian, mono, base64 in
 * JSON (8000 Hz by default, 16000 and 24000 supported). Everything here works on `Int16Array`
 * sample buffers and has no dependencies beyond Node's `Buffer`.
 */

const INT16_MIN = -32768;
const INT16_MAX = 32767;

/** Silence floor reported by {@link rmsDbfs}. */
export const SILENCE_DBFS = -100;

/** Round and clamp a float sample to int16. */
function toInt16(v: number): number {
  const r = Math.round(v);
  return r < INT16_MIN ? INT16_MIN : r > INT16_MAX ? INT16_MAX : r;
}

/**
 * Decode little-endian PCM16 bytes into samples. The bytes are copied, so any Buffer alignment
 * (pooled Buffers often start at odd offsets) is safe. An odd trailing byte is ignored.
 */
export function pcmFromBuffer(buf: Buffer): Int16Array {
  const n = buf.length >> 1;
  const out = new Int16Array(n);
  for (let i = 0, b = 0; i < n; i++, b += 2) {
    const v = buf[b]! | (buf[b + 1]! << 8);
    out[i] = (v << 16) >> 16; // sign-extend
  }
  return out;
}

/** Encode samples as little-endian PCM16 bytes (independent of host endianness). */
export function pcmToBuffer(pcm: Int16Array): Buffer {
  const out = Buffer.allocUnsafe(pcm.length * 2);
  for (let i = 0, b = 0; i < pcm.length; i++, b += 2) {
    const v = pcm[i]!;
    out[b] = v & 0xff;
    out[b + 1] = (v >> 8) & 0xff;
  }
  return out;
}

/** Decode a base64 PCM16LE payload (an AgentStream `media.payload`) into samples. */
export function pcmFromBase64(b64: string): Int16Array {
  return pcmFromBuffer(Buffer.from(b64, 'base64'));
}

/** Encode samples as a base64 PCM16LE payload for AgentStream. */
export function pcmToBase64(pcm: Int16Array): string {
  return pcmToBuffer(pcm).toString('base64');
}

// ---------------------------------------------------------------------------------------------
// Resampling
// ---------------------------------------------------------------------------------------------

/**
 * Zero crossings of the low-pass sinc kept on each side of the kernel centre. 20 gives a
 * Blackman-windowed FIR whose transition band spans roughly 0.45 * toRate +- 0.06 * toRate,
 * with about 74 dB of stopband rejection.
 */
const SINC_ZERO_CROSSINGS = 20;
/** Low-pass cutoff as a fraction of the output rate (Nyquist is 0.5). */
const CUTOFF_FRACTION = 0.45;
/** Fractional-delay phases per input sample in the polyphase table (timing error <= 1/1024 sample). */
const PHASES = 512;

/** Polyphase anti-alias filter: `PHASES + 1` rows of `taps` coefficients each. */
interface Polyphase {
  readonly taps: number;
  /** Offset of the first tap relative to floor(position): taps cover j - half + 1 .. j + half. */
  readonly half: number;
  readonly table: Float32Array;
}

const polyphaseCache = new Map<string, Polyphase>();

/**
 * Blackman-windowed sinc low-pass at the input rate with cutoff 0.45 * toRate, sampled at
 * PHASES + 1 fractional delays so each output sample costs one short dot product. Each row is
 * normalised to unit DC gain.
 */
function polyphase(fromRate: number, toRate: number): Polyphase {
  const key = `${fromRate}:${toRate}`;
  const cached = polyphaseCache.get(key);
  if (cached) return cached;
  const fc = (CUTOFF_FRACTION * toRate) / fromRate; // cycles per input sample
  const half = Math.ceil(SINC_ZERO_CROSSINGS / (2 * fc));
  const taps = 2 * half;
  const table = new Float32Array((PHASES + 1) * taps);
  for (let p = 0; p <= PHASES; p++) {
    const frac = p / PHASES;
    const row = p * taps;
    let sum = 0;
    for (let k = 0; k < taps; k++) {
      const t = k - half + 1 - frac; // distance from the output position, in input samples
      const x = 2 * fc * t;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.42 + 0.5 * Math.cos((Math.PI * t) / half) + 0.08 * Math.cos((2 * Math.PI * t) / half);
      const v = Math.abs(t) >= half ? 0 : sinc * w;
      table[row + k] = v;
      sum += v;
    }
    for (let k = 0; k < taps; k++) table[row + k] = table[row + k]! / sum;
  }
  const result: Polyphase = { taps, half, table };
  polyphaseCache.set(key, result);
  return result;
}

/**
 * Resample mono PCM16 from `fromRate` to `toRate`.
 *
 * - Equal rates return a copy.
 * - Downsampling evaluates a Blackman-windowed sinc anti-alias low-pass (cutoff 0.45 * toRate)
 *   directly at each output position through a polyphase table: one FIR dot product per
 *   output sample, no intermediate buffer.
 * - Upsampling interpolates linearly.
 *
 * Output length is `round(pcm.length * toRate / fromRate)`; samples are rounded and clamped to
 * int16. Edges replicate the first and last sample, so a DC level is preserved everywhere.
 */
export function resample(pcm: Int16Array, fromRate: number, toRate: number): Int16Array {
  if (!(fromRate > 0) || !(toRate > 0) || !Number.isFinite(fromRate) || !Number.isFinite(toRate)) {
    throw new Error(`resample: invalid rates ${fromRate} -> ${toRate}`);
  }
  if (fromRate === toRate) return pcm.slice();
  const n = pcm.length;
  const outLen = Math.round((n * toRate) / fromRate);
  const out = new Int16Array(outLen);
  if (n === 0 || outLen === 0) return out;
  const step = fromRate / toRate; // input samples per output sample
  const last = n - 1;

  if (toRate > fromRate) {
    for (let i = 0; i < outLen; i++) {
      const pos = Math.min(i * step, last);
      const j = Math.floor(pos);
      const frac = pos - j;
      const a = pcm[j]!;
      const b = pcm[j + 1 < n ? j + 1 : last]!;
      out[i] = toInt16(a + (b - a) * frac);
    }
    return out;
  }

  const { taps, half, table } = polyphase(fromRate, toRate);
  for (let i = 0; i < outLen; i++) {
    const pos = Math.min(i * step, last);
    const j = Math.floor(pos);
    const row = Math.round((pos - j) * PHASES) * taps;
    const lo = j - half + 1;
    let acc = 0;
    if (lo >= 0 && lo + taps <= n) {
      for (let k = 0; k < taps; k++) acc += table[row + k]! * pcm[lo + k]!;
    } else {
      for (let k = 0; k < taps; k++) {
        const idx = lo + k;
        acc += table[row + k]! * pcm[idx < 0 ? 0 : idx > last ? last : idx]!;
      }
    }
    out[i] = toInt16(acc);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// WAV
// ---------------------------------------------------------------------------------------------

const WAV_HEADER_BYTES = 44;
const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

/** Encode mono PCM16 as a canonical RIFF/WAVE file with a 44-byte header. */
export function encodeWav(pcm: Int16Array, sampleRate: number): Buffer {
  const dataBytes = pcm.length * 2;
  const buf = Buffer.alloc(WAV_HEADER_BYTES + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // fmt chunk size
  buf.writeUInt16LE(WAVE_FORMAT_PCM, 20);
  buf.writeUInt16LE(1, 22); // channels
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  pcmToBuffer(pcm).copy(buf, WAV_HEADER_BYTES);
  return buf;
}

/**
 * Decode a RIFF/WAVE file holding 16-bit integer PCM (format 1, or WAVE_FORMAT_EXTENSIBLE with
 * 16-bit samples). Unknown chunks (LIST, fact, ...) are skipped; multi-channel audio is averaged
 * down to mono. Throws a descriptive Error for anything else.
 */
export function decodeWav(buf: Buffer): { pcm: Int16Array; sampleRate: number } {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('decodeWav: not a RIFF/WAVE file');
  }
  let fmt: { format: number; channels: number; sampleRate: number; bits: number } | undefined;
  let data: Buffer | undefined;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    const end = Math.min(body + size, buf.length); // tolerate truncated or streaming sizes
    if (id === 'fmt ') {
      if (end - body < 16) throw new Error('decodeWav: fmt chunk too short');
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      data = buf.subarray(body, end);
      break;
    }
    off = body + size + (size & 1); // chunks are padded to even sizes
  }
  if (!fmt) throw new Error('decodeWav: missing fmt chunk');
  if (!data) throw new Error('decodeWav: missing data chunk');
  if ((fmt.format !== WAVE_FORMAT_PCM && fmt.format !== WAVE_FORMAT_EXTENSIBLE) || fmt.bits !== 16) {
    throw new Error(`decodeWav: only 16-bit PCM is supported (format ${fmt.format}, ${fmt.bits} bits)`);
  }
  if (fmt.channels < 1) throw new Error('decodeWav: invalid channel count 0');
  const interleaved = pcmFromBuffer(data);
  if (fmt.channels === 1) return { pcm: interleaved, sampleRate: fmt.sampleRate };
  const ch = fmt.channels;
  const frames = Math.floor(interleaved.length / ch);
  const mono = new Int16Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let c = 0; c < ch; c++) sum += interleaved[f * ch + c]!;
    mono[f] = toInt16(sum / ch);
  }
  return { pcm: mono, sampleRate: fmt.sampleRate };
}

// ---------------------------------------------------------------------------------------------
// Levels and helpers
// ---------------------------------------------------------------------------------------------

/**
 * RMS level of `pcm[start, end)` in dBFS (0 dBFS = full-scale square wave). Returns -100 for
 * silence or an empty range, and never less than -100.
 */
export function rmsDbfs(pcm: Int16Array, start = 0, end = pcm.length): number {
  const s = Math.max(0, start);
  const e = Math.min(pcm.length, end);
  if (e <= s) return SILENCE_DBFS;
  let sumSq = 0;
  for (let i = s; i < e; i++) {
    const v = pcm[i]!;
    sumSq += v * v;
  }
  if (sumSq === 0) return SILENCE_DBFS;
  const db = 20 * Math.log10(Math.sqrt(sumSq / (e - s)) / 32768);
  return db < SILENCE_DBFS ? SILENCE_DBFS : db;
}

/** Join sample buffers into one new buffer. */
export function concatPcm(parts: readonly Int16Array[]): Int16Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Int16Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Duration in milliseconds of `samples` samples at `sampleRate`. */
export function durationMs(samples: number, sampleRate: number): number {
  return (samples * 1000) / sampleRate;
}
