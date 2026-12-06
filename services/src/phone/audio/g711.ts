/**
 * ITU-T G.711 companding: mu-law (PCMU, North America and Japan) and A-law (PCMA, rest of world).
 *
 * Telephony carriers stream 8 kHz G.711 bytes (Telnyx media streaming defaults to PCMU). These
 * helpers turn one byte per sample into 16-bit linear PCM and back, using the classic reference
 * algorithm (Sun Microsystems g711.c, the code most stacks derive from):
 *
 * - mu-law: bias 0x84 (132), clip at 32635, 8 segments of 16 steps, all bits inverted on the wire.
 *   Decoded values span -32124..32124; byte 0xFF (and 0x7F, "negative zero") decode to 0.
 * - A-law: works on the top 13 bits, 8 segments, even bits inverted (XOR 0x55) on the wire.
 *   Decoded values span -32256..32256; 0 encodes to 0xD5.
 *
 * Reference: ITU-T Recommendation G.711 (11/1988), https://www.itu.int/rec/T-REC-G.711
 *
 * Decode goes through a 256-entry table and encode through a 65,536-entry table, both built once
 * on first use, so a 200 ms frame costs a few thousand array reads.
 */

const MU_BIAS = 0x84;
const MU_CLIP = 32635;

function muLawEncodeSample(sample: number): number {
  let s = sample;
  const sign = s < 0 ? 0x80 : 0;
  if (sign) s = -s;
  if (s > MU_CLIP) s = MU_CLIP;
  s += MU_BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

function muLawDecodeByte(byte: number): number {
  const u = ~byte & 0xff;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  const magnitude = (((mantissa << 3) + MU_BIAS) << exponent) - MU_BIAS;
  return u & 0x80 ? -magnitude : magnitude;
}

/** Upper bound of each A-law segment, in 13-bit units. */
const A_SEG_END = [0x1f, 0x3f, 0x7f, 0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff] as const;

function aLawEncodeSample(sample: number): number {
  let v = sample >> 3; // 13-bit
  let mask: number;
  if (v >= 0) {
    mask = 0xd5;
  } else {
    mask = 0x55;
    v = -v - 1;
  }
  let seg = 0;
  while (seg < 8 && v > A_SEG_END[seg]!) seg++;
  if (seg >= 8) return 0x7f ^ mask; // unreachable for int16 input; kept from the reference
  const aval = (seg << 4) | ((seg < 2 ? v >> 1 : v >> seg) & 0x0f);
  return aval ^ mask;
}

function aLawDecodeByte(byte: number): number {
  const a = byte ^ 0x55;
  let t = (a & 0x0f) << 4;
  const seg = (a & 0x70) >> 4;
  if (seg === 0) t += 8;
  else if (seg === 1) t += 0x108;
  else t = (t + 0x108) << (seg - 1);
  return a & 0x80 ? t : -t;
}

let muDecodeTable: Int16Array | null = null;
let aDecodeTable: Int16Array | null = null;
let muEncodeTable: Uint8Array | null = null;
let aEncodeTable: Uint8Array | null = null;

function decodeTable(fn: (b: number) => number): Int16Array {
  const t = new Int16Array(256);
  for (let b = 0; b < 256; b++) t[b] = fn(b);
  return t;
}

/** Indexed by (sample + 32768). */
function encodeTable(fn: (s: number) => number): Uint8Array {
  const t = new Uint8Array(65536);
  for (let i = 0; i < 65536; i++) t[i] = fn(i - 32768);
  return t;
}

/** The 256 linear values the mu-law bytes decode to (index = byte). Shared, do not mutate. */
export function muLawTable(): Int16Array {
  return (muDecodeTable ??= decodeTable(muLawDecodeByte));
}

/** The 256 linear values the A-law bytes decode to (index = byte). Shared, do not mutate. */
export function aLawTable(): Int16Array {
  return (aDecodeTable ??= decodeTable(aLawDecodeByte));
}

/** PCM16 samples to G.711 mu-law bytes, one byte per sample. */
export function muLawEncode(pcm: Int16Array): Buffer {
  const t = (muEncodeTable ??= encodeTable(muLawEncodeSample));
  const out = Buffer.allocUnsafe(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = t[pcm[i]! + 32768]!;
  return out;
}

/** G.711 mu-law bytes to PCM16 samples. */
export function muLawDecode(buf: Buffer | Uint8Array): Int16Array {
  const t = muLawTable();
  const out = new Int16Array(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = t[buf[i]!]!;
  return out;
}

/** PCM16 samples to G.711 A-law bytes, one byte per sample. */
export function aLawEncode(pcm: Int16Array): Buffer {
  const t = (aEncodeTable ??= encodeTable(aLawEncodeSample));
  const out = Buffer.allocUnsafe(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = t[pcm[i]! + 32768]!;
  return out;
}

/** G.711 A-law bytes to PCM16 samples. */
export function aLawDecode(buf: Buffer | Uint8Array): Int16Array {
  const t = aLawTable();
  const out = new Int16Array(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = t[buf[i]!]!;
  return out;
}
