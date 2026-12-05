/**
 * Recorded replay (Req 13.4, 21.1): a capture of one real Judge_Mode run on Hedera testnet that
 * the /replay page plays back when live Judge_Mode is declined. Every value comes from the chain
 * or the Bid_Topic during the run (HF, price, sealed ciphertext, decrypted fees, HashScan links,
 * the settlement tx), and the page labels it "Recorded replay".
 *
 * The cockpit records automatically during a live run and offers the JSON for download; the file
 * is committed under public/replays/. Pure functions here, unit tested.
 */
import type { BidView } from '@/components/instruments';

export const RECORDING_VERSION = 1;

export interface RecordedFrame {
  /** ms since the recording started */
  t: number;
  hf: number;
  price: number;
  simulated: boolean;
  crash: boolean;
  phase: string;
  /** Round end time, ms since the recording started; null before the Mayday. */
  endT: number | null;
  bids: BidView[];
}

export interface Recording {
  v: typeof RECORDING_VERSION;
  recordedAt: string;
  network: 'hedera-testnet';
  loanId: string;
  roundId: string | null;
  bidTopicId: string;
  drandRound: number | null;
  frames: RecordedFrame[];
  settlement: { txHash: string; url: string; savedTusd: number } | null;
}

const MAX_FRAMES = 2000;

/** Appends a frame unless nothing visible changed since the last one. */
export function appendFrame(frames: readonly RecordedFrame[], frame: RecordedFrame): RecordedFrame[] {
  const last = frames[frames.length - 1];
  if (last && frame.t < last.t) return [...frames];
  if (
    last &&
    last.hf === frame.hf &&
    last.price === frame.price &&
    last.crash === frame.crash &&
    last.phase === frame.phase &&
    last.endT === frame.endT &&
    JSON.stringify(last.bids) === JSON.stringify(frame.bids)
  ) {
    return [...frames];
  }
  const next = [...frames, frame];
  return next.length > MAX_FRAMES ? next.slice(next.length - MAX_FRAMES) : next;
}

/** The last frame at or before `t` (the first frame before it starts). */
export function frameAt(rec: Recording, t: number): RecordedFrame | null {
  let lo = 0;
  let hi = rec.frames.length - 1;
  if (hi < 0) return null;
  if (t <= rec.frames[0]!.t) return rec.frames[0]!;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rec.frames[mid]!.t <= t) lo = mid;
    else hi = mid - 1;
  }
  return rec.frames[lo]!;
}

export function durationMs(rec: Recording): number {
  return rec.frames.length ? rec.frames[rec.frames.length - 1]!.t : 0;
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Validates an untrusted recording file. Returns null if anything is off. */
export function parseRecording(value: unknown): Recording | null {
  const r = value as Partial<Recording> | null;
  if (!r || r.v !== RECORDING_VERSION || r.network !== 'hedera-testnet' || typeof r.loanId !== 'string') return null;
  if (!Array.isArray(r.frames) || r.frames.length === 0 || r.frames.length > MAX_FRAMES) return null;
  let prev = -1;
  for (const f of r.frames) {
    if (!f || !isNum(f.t) || f.t < prev || !isNum(f.hf) || !isNum(f.price) || !Array.isArray(f.bids)) return null;
    for (const b of f.bids) {
      if (typeof b?.ciphertext !== 'string' || typeof b?.hashscanUrl !== 'string' || !/^https:\/\/hashscan\.io\/testnet\//.test(b.hashscanUrl)) return null;
    }
    prev = f.t;
  }
  if (r.settlement && !/^https:\/\/hashscan\.io\/testnet\//.test(r.settlement.url ?? '')) return null;
  return r as Recording;
}
