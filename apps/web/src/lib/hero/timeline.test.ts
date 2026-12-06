import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CIPHER_LEN,
  CUES,
  HERO_BIDS,
  HERO_SAVED,
  HF_MAYDAY,
  HF_TARGET,
  WINNER_INDEX,
  bidText,
  finalHeroFrame,
  heroFrame,
  plaintextFor,
} from './timeline';

describe('hero timeline', () => {
  it('uses the same demo loan as /lab/instruments: osprey wins at 0.38% and saves about $1,818', () => {
    expect(HERO_BIDS[WINNER_INDEX]!.agent).toBe('osprey');
    expect(HERO_SAVED).toBe(1818);
  });

  it('runs falling, sealed, reveal, landed in order', () => {
    const order = ['falling', 'mayday', 'sealed', 'reveal', 'winner', 'landing', 'landed'];
    let last = 0;
    for (let t = 0; t < CUES.loop; t += 0.05) {
      const i = order.indexOf(heroFrame(t).phase);
      expect(i).toBeGreaterThanOrEqual(last);
      last = i;
    }
    expect(last).toBe(order.length - 1);
  });

  it('never shows plaintext before zero, and shows all of it soon after', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: CUES.zero - 1e-6, noNaN: true }), (t) => {
        expect(heroFrame(t).bids.every((b) => b.revealed === 0)).toBe(true);
      }),
    );
    expect(heroFrame(CUES.winner).bids.every((b) => b.revealed === CIPHER_LEN)).toBe(true);
  });

  it('keeps every bid row the same width while it decrypts', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: CIPHER_LEN }), fc.nat(10_000), (row, rev, tick) => {
        expect(bidText(row, rev, tick)).toHaveLength(CIPHER_LEN);
        expect(bidText(row, CIPHER_LEN, tick)).toBe(plaintextFor(HERO_BIDS[row]!));
      }),
    );
  });

  it('counts the round down to zero and holds the loan above liquidation until the rescue lands it', () => {
    expect(heroFrame(CUES.roundStart + 0.01).countdown).toBe(Math.ceil(CUES.zero - CUES.roundStart - 0.01));
    expect(heroFrame(CUES.zero).countdown).toBe(0);
    for (let t = CUES.mayday; t < CUES.confirm; t += 0.1) expect(heroFrame(t).hf).toBeGreaterThan(1);
    expect(finalHeroFrame().hf).toBeCloseTo(HF_TARGET, 3);
    expect(heroFrame(CUES.mayday + 0.1).hf).toBeCloseTo(HF_MAYDAY, 1);
  });

  it('ends settled: canopy open, saved shown, voice confirmed', () => {
    const f = finalHeroFrame();
    expect(f.phase).toBe('landed');
    expect(f.saved).toBe(true);
    expect(f.voice).toBe(2);
    expect(f.open).toBe(1);
    expect(f.bids[WINNER_INDEX]!.winner).toBe(true);
  });
});
