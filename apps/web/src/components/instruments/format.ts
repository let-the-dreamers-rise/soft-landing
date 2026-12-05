/**
 * Pure helpers shared by the cockpit instruments. No React, no DOM, so they are unit tested in node.
 */

/** Rescue_Threshold: below this Health_Factor a Rescue_Round may open (Requirement 4). */
export const RESCUE_LINE = 1.05;
/** Health_Factor 1: below this the loan is liquidatable. */
export const LIQUIDATION_LINE = 1;

/** The exact text the Peek_Button shows before the drand round is published (Requirement 12.5). */
export const PEEK_TOO_EARLY = 'Too early: drand round not yet published';

/** drand quicknet, the chain every Soft Landing bid is sealed to. Source: packages/core/src/seal.ts. */
export const QUICKNET_CHAIN_HASH = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
export const QUICKNET_GENESIS_SEC = 1692803367;
export const QUICKNET_PERIOD_SEC = 3;

export type HfZone = 'safe' | 'mayday' | 'critical';

/** Which band of the altimeter a Health_Factor sits in. Non-finite values (no debt) count as safe. */
export function hfZone(hf: number, rescueLine = RESCUE_LINE, liquidationLine = LIQUIDATION_LINE): HfZone {
  if (Number.isNaN(hf)) return 'safe';
  if (hf < liquidationLine) return 'critical';
  if (hf < rescueLine) return 'mayday';
  return 'safe';
}

/** Position of `value` on a linear scale from `min` (0) to `max` (1), clamped. */
export function scaleFraction(value: number, min: number, max: number): number {
  if (!(max > min) || Number.isNaN(value)) return 0;
  const t = (value - min) / (max - min);
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

/**
 * Health_Factor as shown on the readout: truncated (not rounded) to `decimals`, so the readout never
 * shows 1.050 while the loan is already below the 1.05 rescue line.
 */
export function truncateTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return value;
  const f = 10 ** decimals;
  // The epsilon absorbs binary noise such as 1.032 * 1000 = 1031.9999999999999.
  return Math.floor(value * f + 1e-7) / f;
}

export function formatHf(hf: number, decimals = 3): string {
  if (!Number.isFinite(hf)) return '∞';
  return truncateTo(hf, decimals).toFixed(decimals);
}

/** 38 → "0.38%", 125 → "1.25%", 7.5 → "0.075%". */
export function bpsToPercent(bps: number): string {
  const pct = bps / 100;
  const text = Number.isInteger(bps) ? pct.toFixed(2) : String(Number(pct.toFixed(4)));
  return `${text}%`;
}

export function formatMoney(amount: number, prefix = '$', decimals = 2): string {
  const abs = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${amount < 0 ? '−' : ''}${prefix}${abs}`;
}

const ARMOR_LINE = /^-----(BEGIN|END) AGE ENCRYPTED FILE-----$/;

/**
 * The first `length` characters of a sealed bid, as shown on a SealedBidCard. Accepts the compact
 * base64 form posted to HCS (packages/core seal.ts) or a standard armored age file, in which case the
 * armor lines and line breaks are dropped so the prefix is ciphertext, not framing.
 */
export function ciphertextPrefix(ciphertext: string, length = 48): string {
  const body = ciphertext
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !ARMOR_LINE.test(line))
    .join('');
  return body.slice(0, Math.max(0, length));
}

/** Whole seconds left until `endTimeMs`, rounded up, never negative. */
export function secondsLeft(endTimeMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((endTimeMs - nowMs) / 1000));
}

/** Share of the round still to run, from 1 at the start to 0 at the end time. */
export function remainingFraction(endTimeMs: number, nowMs: number, durationMs: number): number {
  if (!(durationMs > 0)) return 0;
  return scaleFraction(endTimeMs - nowMs, 0, durationMs);
}

/** First quicknet round published at or after `endSec`. Same formula as packages/core roundForEndTime. */
export function quicknetRoundFor(endSec: number): number {
  const elapsed = Math.max(0, Math.ceil(endSec) - QUICKNET_GENESIS_SEC);
  return Math.ceil(elapsed / QUICKNET_PERIOD_SEC) + 1;
}

/** Unix ms at which quicknet publishes `round`: genesis + (round − 1) · 3 s. Same as packages/core roundTimeSec. */
export function quicknetRoundTimeMs(round: number): number {
  return (QUICKNET_GENESIS_SEC + (round - 1) * QUICKNET_PERIOD_SEC) * 1000;
}

/** Public drand API URL for a quicknet beacon. It 404s until the round is published, then anyone can check it. */
export function drandBeaconUrl(round: number): string {
  return `https://api.drand.sh/${QUICKNET_CHAIN_HASH}/public/${round}`;
}

/**
 * Maps whatever a failed peek threw to the text on screen. Any "not yet published" error, including
 * packages/core TooEarlyError ("drand round not yet published"), becomes the exact Requirement 12.5 text.
 */
export function describePeekError(error: unknown): { locked: boolean; message: string } {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (name === 'TooEarlyError' || /not yet published/i.test(message) || message === PEEK_TOO_EARLY) {
    return { locked: true, message: PEEK_TOO_EARLY };
  }
  return { locked: false, message: message || 'Decryption failed' };
}

/** Shortens long ids for display: "0.0.12345" stays, "0xabc…def" for EVM addresses and tx hashes. */
export function shortId(id: string, head = 6, tail = 4): string {
  if (id.length <= head + tail + 1) return id;
  return `${id.slice(0, head)}…${id.slice(-tail)}`;
}

/**
 * Odometer drum positions for `value` shown with `integerDigits` and `decimals` columns, most
 * significant first. Each position is in [0, 10): an integer means the drum rests on that digit,
 * and a fraction means it is part way to the next one. Like a mechanical counter, a column only
 * turns while the column to its right passes from 9 to 0, so at any value with no more precision
 * than the display, every position is exactly that digit.
 */
export function drumPositions(value: number, integerDigits: number, decimals: number): number[] {
  const columns = integerDigits + decimals;
  const max = 10 ** columns - 1;
  let scaled = Number.isFinite(value) ? value * 10 ** decimals : value > 0 ? max : 0;
  scaled = Math.round(scaled * 1e6) / 1e6;
  scaled = scaled <= 0 ? 0 : scaled >= max ? max : scaled;

  const out = new Array<number>(columns);
  let lower = scaled % 10; // units column of the scaled integer, continuous
  out[columns - 1] = lower;
  for (let p = 1; p < columns; p += 1) {
    const carry = lower > 9 ? lower - 9 : 0;
    const position = (Math.floor(scaled / 10 ** p) % 10) + carry;
    out[columns - 1 - p] = position;
    lower = position;
  }
  return out;
}
