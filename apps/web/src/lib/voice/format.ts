/**
 * Number formatting for spoken and on-screen replies. Every number the agent
 * says comes from these helpers, so the same digits appear in the template,
 * in the facts handed to the LLM, and on screen.
 *
 * Rounding never flatters the Borrower: HF and the price drop to HF 1 round
 * down.
 */
import { MAX_UINT256, WAD } from '@soft-landing/core';

const usd = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** WAD bigint to a JS number (display only). */
export function wadToNumber(x: bigint): number {
  return Number(x) / 1e18;
}

/** Trims "2.50" to "2.5" and "4.00" to "4". */
function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** Health_Factor with two decimals, rounded down: 1.0499 WAD reads "1.04". */
export function formatHf(hfWad: bigint): string {
  if (hfWad >= MAX_UINT256) return 'infinite';
  const hundredths = hfWad / 10n ** 16n;
  const whole = hundredths / 100n;
  const frac = (hundredths % 100n).toString().padStart(2, '0');
  return `${whole}.${frac}`;
}

/** 18-decimal dollar amount to whole dollars, rounded to nearest: "$61,240". */
export function formatUsd(amountWei: bigint): string {
  const negative = amountWei < 0n;
  const abs = negative ? -amountWei : amountWei;
  const dollars = (abs + WAD / 2n) / WAD;
  return `${negative ? '-' : ''}$${usd.format(Number(dollars))}`;
}

/** A fraction in [0, 1] as a percentage with one decimal, rounded down: 0.03846 reads "3.8". */
export function formatPercentFloor(fraction: number): string {
  if (!Number.isFinite(fraction) || fraction <= 0) return '0';
  const tenths = Math.floor(fraction * 1000 + 1e-9);
  if (tenths === 0) return trimZeros((Math.floor(fraction * 10000 + 1e-9) / 100).toFixed(2));
  return trimZeros((tenths / 10).toFixed(1));
}

/** Basis points as a percentage: 210 reads "2.1", 1000 reads "10". */
export function formatBps(bps: number): string {
  return trimZeros((bps / 100).toFixed(2));
}

/** 18-decimal token amount with up to `maxDecimals` decimals, rounded down: "0.5". */
export function formatToken(wei: bigint, maxDecimals = 4): string {
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const whole = abs / WAD;
  const unit = 10n ** BigInt(18 - maxDecimals);
  const frac = ((abs % WAD) / unit).toString().padStart(maxDecimals, '0');
  return `${negative ? '-' : ''}${trimZeros(`${whole}.${frac}`)}`;
}

/** Whole seconds until `endTime` (unix seconds), rounded up, never negative. */
export function secondsLeft(endTime: number, nowMs: number): number {
  if (!Number.isFinite(endTime) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, Math.ceil(endTime - nowMs / 1000));
}

/** "1 second", "24 seconds". */
export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
