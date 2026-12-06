/**
 * The landing-page hero sequence as a pure function of time. The canvas scene and the DOM
 * console both read `heroFrame(t)`, so they can never disagree, and the sequence is testable.
 *
 * Illustration on demo numbers: the demo loan of /lab/instruments (0.42 tBTC collateral,
 * 24,800 tUSD debt, LT 0.75, 7.5% fixed bonus), with the same formulas as packages/core
 * hfMath.ts. The UI labels it "Illustration Â· demo numbers".
 */

export interface DemoBid {
  agent: string;
  ens: string;
  feeBps: number;
}

export const HERO_BIDS: readonly DemoBid[] = [
  { agent: 'kestrel', ens: 'kestrel.rescuers.softlanding.eth', feeBps: 52 },
  { agent: 'osprey', ens: 'osprey.rescuers.softlanding.eth', feeBps: 38 },
  { agent: 'harrier', ens: 'harrier.rescuers.softlanding.eth', feeBps: 45 },
];

const COLLATERAL = 0.42;
const DEBT = 24_800;
const LT = 0.75;
const MAX_BONUS_BPS = 750;
export const HF_START = 1.24;
export const HF_MAYDAY = 1.031;
export const HF_TARGET = 1.25;

export const WINNER_INDEX = HERO_BIDS.reduce((best, b, i, all) => (b.feeBps < all[best]!.feeBps ? i : best), 0);
const WIN_FEE = HERO_BIDS[WINNER_INDEX]!.feeBps / 10_000;
const PRICE_CRASH = (HF_MAYDAY * DEBT) / (COLLATERAL * LT);
/** Repay that lands the loan at HF_TARGET when the rescuer takes rÂ·(1+f) of collateral. */
export const HERO_REPAY = (HF_TARGET * DEBT - COLLATERAL * PRICE_CRASH * LT) / (HF_TARGET - (1 + WIN_FEE) * LT);
/** The fixed bonus a standard liquidation would take, minus the rescue fee paid. */
export const HERO_SAVED = Math.round((DEBT * MAX_BONUS_BPS) / 10_000 - HERO_REPAY * WIN_FEE);

/** Cue times in seconds. */
export const CUES = {
  mayday: 2.4,
  bids: [2.9, 3.4, 3.9] as const,
  peek: 4.8,
  peekEnd: 6.4,
  roundStart: 3.0,
  zero: 8.4,
  charStep: 0.028,
  rowStagger: 0.18,
  winner: 9.5,
  landIt: 10.0,
  confirm: 10.7,
  saved: 11.1,
  loop: 18,
} as const;

/** Length of the ciphertext shown per bid, and the plaintext it decrypts to (same length). */
export const CIPHER_LEN = 18;
export function plaintextFor(b: DemoBid): string {
  return `{"fee_bps":${b.feeBps}}`.padEnd(CIPHER_LEN, ' ');
}

export type HeroPhase = 'falling' | 'mayday' | 'sealed' | 'reveal' | 'winner' | 'landing' | 'landed';

export interface BidFrame {
  visible: boolean;
  /** How many characters of the plaintext are decrypted (0 to CIPHER_LEN). */
  revealed: number;
  winner: boolean;
}

export interface HeroFrame {
  t: number;
  phase: HeroPhase;
  hf: number;
  /** Whole seconds left in the sealed round, or null when no round is open. */
  countdown: number | null;
  bids: BidFrame[];
  /** "Peek" attempt shown as failed. */
  peekFailed: boolean;
  /** 0 nothing said, 1 borrower said "land it", 2 confirmed. */
  voice: 0 | 1 | 2;
  /** True once the Saved counter should show its final value. */
  saved: boolean;
  /** Canvas: canopy formation 0..1 (sealed bids weave it). */
  form: number;
  /** Canvas: canopy opened and the loan caught, 0..1. */
  open: number;
  /** Canvas: decrypt wave across the canopy, 0..1 (0 before zero). */
  wave: number;
  /** Canvas: descent speed, 1 = free fall. */
  fall: number;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOut = (x: number) => 1 - (1 - x) ** 3;
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));

/** The state of the sequence at `t` seconds. Loops every CUES.loop seconds. */
export function heroFrame(tRaw: number): HeroFrame {
  const m = tRaw % CUES.loop;
  const t = m < 0 ? m + CUES.loop : m;
  const c = CUES;

  let hf: number;
  if (t < c.mayday) hf = HF_START - (HF_START - HF_MAYDAY) * easeInOut(span(t, 0, c.mayday));
  else if (t < c.confirm) hf = HF_MAYDAY + 0.004 * Math.sin(t * 3.1);
  else hf = HF_MAYDAY + (HF_TARGET - HF_MAYDAY) * easeOut(span(t, c.confirm, c.confirm + 1.4));

  const bids: BidFrame[] = HERO_BIDS.map((_, i) => {
    const startReveal = c.zero + i * c.rowStagger;
    return {
      visible: t >= c.bids[i]!,
      revealed: Math.floor(clamp01((t - startReveal) / (c.charStep * CIPHER_LEN)) * CIPHER_LEN),
      winner: t >= c.winner && i === WINNER_INDEX,
    };
  });

  const phase: HeroPhase =
    t < c.mayday
      ? 'falling'
      : t < c.bids[0]
        ? 'mayday'
        : t < c.zero
          ? 'sealed'
          : t < c.winner
            ? 'reveal'
            : t < c.landIt
              ? 'winner'
              : t < c.saved
                ? 'landing'
                : 'landed';

  const countdown = t >= c.roundStart && t < c.zero ? Math.ceil(c.zero - t) : t >= c.zero && t < c.winner ? 0 : null;

  return {
    t,
    phase,
    hf,
    countdown,
    bids,
    peekFailed: t >= c.peek && t < c.peekEnd,
    voice: t >= c.confirm ? 2 : t >= c.landIt ? 1 : 0,
    saved: t >= c.saved,
    form: easeInOut(span(t, c.bids[0], c.zero - 0.6)),
    open: easeOut(span(t, c.landIt, c.landIt + 1.6)),
    wave: t >= c.zero ? span(t, c.zero, c.zero + 1.1) : 0,
    fall: 1 - 0.82 * easeOut(span(t, c.confirm, c.confirm + 1.8)),
  };
}

/** The settled end state, shown as a still when the visitor prefers reduced motion. */
export function finalHeroFrame(): HeroFrame {
  return heroFrame(CUES.loop - 0.5);
}

const CIPHER_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Deterministic ciphertext character for bid `row`, column `col`, at scramble tick `tick`. */
export function cipherChar(row: number, col: number, tick: number): string {
  let s = (row * 7919 + col * 104729 + tick * 1299709) >>> 0;
  s = Math.imul(s ^ (s >>> 16), 0x45d9f3b) >>> 0;
  s = Math.imul(s ^ (s >>> 16), 0x45d9f3b) >>> 0;
  s = (s ^ (s >>> 16)) >>> 0;
  return CIPHER_CHARS[s % CIPHER_CHARS.length]!;
}

/** What a bid row shows at `tick`: decrypted prefix, ciphertext for the rest. */
export function bidText(row: number, revealed: number, tick: number): string {
  const plain = plaintextFor(HERO_BIDS[row]!);
  let out = '';
  for (let k = 0; k < CIPHER_LEN; k += 1) out += k < revealed ? plain[k] : cipherChar(row, k, tick);
  return out;
}
