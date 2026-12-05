import { describe, expect, it } from 'vitest';
import {
  PEEK_TOO_EARLY,
  bpsToPercent,
  ciphertextPrefix,
  describePeekError,
  drumPositions,
  formatHf,
  formatMoney,
  hfZone,
  quicknetRoundFor,
  quicknetRoundTimeMs,
  remainingFraction,
  scaleFraction,
  secondsLeft,
} from './format';

describe('hfZone', () => {
  it('splits at the 1.05 rescue line and at 1.00', () => {
    expect(hfZone(1.2)).toBe('safe');
    expect(hfZone(1.05)).toBe('safe');
    expect(hfZone(1.0499)).toBe('mayday');
    expect(hfZone(1)).toBe('mayday');
    expect(hfZone(0.9999)).toBe('critical');
    expect(hfZone(Infinity)).toBe('safe');
  });
});

describe('formatHf', () => {
  it('truncates so the readout never shows the rescue line while below it', () => {
    expect(formatHf(1.0499)).toBe('1.049');
    expect(formatHf(1.032)).toBe('1.032');
    expect(formatHf(1.05)).toBe('1.050');
  });
});

describe('drumPositions', () => {
  it('rests every drum on its digit at display precision', () => {
    expect(drumPositions(1284.5, 4, 2)).toEqual([1, 2, 8, 4, 5, 0]);
    expect(drumPositions(1.032, 1, 3)).toEqual([1, 0, 3, 2]);
    expect(drumPositions(0, 2, 2)).toEqual([0, 0, 0, 0]);
  });

  it('turns a column only while the column to its right passes 9 to 0', () => {
    const [tens, units] = drumPositions(19.5, 2, 0);
    expect(units).toBeCloseTo(9.5);
    expect(tens).toBeCloseTo(1.5);
    const mid = drumPositions(14.5, 2, 0);
    expect(mid[0]).toBe(1);
  });

  it('clamps below zero and above the widest value', () => {
    expect(drumPositions(-5, 2, 0)).toEqual([0, 0]);
    expect(drumPositions(1e9, 2, 0)).toEqual([9, 9]);
  });
});

describe('ciphertextPrefix', () => {
  it('takes the first characters of the compact form', () => {
    const ct = 'AQAAB3tGh'.repeat(10);
    expect(ciphertextPrefix(ct)).toBe(ct.slice(0, 48));
  });

  it('drops age armor lines and line breaks', () => {
    const armored = '-----BEGIN AGE ENCRYPTED FILE-----\nYWdlLWVu\nY3J5cHRp\n-----END AGE ENCRYPTED FILE-----\n';
    expect(ciphertextPrefix(armored, 12)).toBe('YWdlLWVuY3J5');
  });
});

describe('countdown math', () => {
  it('rounds seconds up and never goes negative', () => {
    expect(secondsLeft(10_000, 0)).toBe(10);
    expect(secondsLeft(10_000, 9_001)).toBe(1);
    expect(secondsLeft(10_000, 10_000)).toBe(0);
    expect(secondsLeft(10_000, 12_000)).toBe(0);
  });

  it('maps remaining time to a 1-to-0 fraction', () => {
    expect(remainingFraction(30_000, 0, 30_000)).toBe(1);
    expect(remainingFraction(30_000, 15_000, 30_000)).toBe(0.5);
    expect(remainingFraction(30_000, 40_000, 30_000)).toBe(0);
    expect(scaleFraction(1.05, 0.9, 1.4)).toBeCloseTo(0.3);
  });

  it('matches the quicknet round formula in packages/core', () => {
    // genesis 1692803367, period 3: round = ceil((end - genesis) / 3) + 1
    expect(quicknetRoundFor(1692803367)).toBe(1);
    expect(quicknetRoundFor(1692803370)).toBe(2);
    expect(quicknetRoundFor(1692803371)).toBe(3);
  });

  it('publishes each round at or after the end time it was picked for', () => {
    for (const end of [1692803367, 1692803368, 1764761234, 1764761236.4]) {
      const round = quicknetRoundFor(end);
      expect(quicknetRoundTimeMs(round)).toBeGreaterThanOrEqual(end * 1000);
      expect(quicknetRoundTimeMs(round) - end * 1000).toBeLessThan(4000);
    }
  });
});

describe('describePeekError', () => {
  it('maps any not-yet-published error to the exact Requirement 12.5 text', () => {
    expect(describePeekError(new Error(PEEK_TOO_EARLY))).toEqual({ locked: true, message: PEEK_TOO_EARLY });
    const core = Object.assign(new Error('drand round not yet published'), { name: 'TooEarlyError' });
    expect(describePeekError(core)).toEqual({ locked: true, message: PEEK_TOO_EARLY });
  });

  it('passes other failures through unlocked', () => {
    expect(describePeekError(new Error('network down'))).toEqual({ locked: false, message: 'network down' });
    expect(describePeekError(undefined)).toEqual({ locked: false, message: 'Decryption failed' });
  });
});

describe('display formats', () => {
  it('formats fees and money', () => {
    expect(bpsToPercent(38)).toBe('0.38%');
    expect(bpsToPercent(125)).toBe('1.25%');
    expect(formatMoney(1824.47)).toBe('$1,824.47');
  });
});
