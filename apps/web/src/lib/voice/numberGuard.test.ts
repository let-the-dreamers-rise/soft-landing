import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkPhrasing, numbersIn } from './numberGuard';

const FACTS = [
  'Test BTC is at $61,100.',
  'Your health factor is 1.04, and liquidation starts at 1.',
  'A 3.8 percent price drop from here would liquidate you.',
];

describe('checkPhrasing (Req 10.7, 11.10)', () => {
  it('accepts a rewording that keeps the same numbers', () => {
    const r = checkPhrasing('Bitcoin sits at $61,100 and your health factor is 1.04. Liquidation starts at 1, so a 3.8% drop would do it.', FACTS);
    expect(r.ok).toBe(true);
  });

  it('treats 61100 and 61,100 as the same number', () => {
    expect(numbersIn('$61100 or $61,100.')).toEqual(['61100', '61100']);
    expect(checkPhrasing('Price is 61100, HF 1.04, drop 3.8 to reach 1.', FACTS).ok).toBe(true);
  });

  it('rejects an invented digit', () => {
    const r = checkPhrasing('Your health factor is 1.04; you have about 5 minutes.', FACTS);
    expect(r).toEqual({ ok: false, reason: 'invented_number', invented: ['5'] });
  });

  it('rejects a changed or rounded number', () => {
    expect(checkPhrasing('Your health factor is about 1.0, and a 4 percent drop liquidates you.', FACTS).ok).toBe(false);
  });

  it('rejects spelled-out numbers the facts do not contain', () => {
    const r = checkPhrasing('You have twenty seconds and your health factor is 1.04.', FACTS);
    expect(r.ok).toBe(false);
  });

  it('rejects a command the facts do not invite', () => {
    expect(checkPhrasing('Your health factor is 1.04. Say land it now.', FACTS)).toEqual({ ok: false, reason: 'invented_command' });
    expect(checkPhrasing('Say land it to accept.', ['Say land it to accept.']).ok).toBe(true);
  });

  it('rejects empty and overlong output', () => {
    expect(checkPhrasing('   ', FACTS).ok).toBe(false);
    expect(checkPhrasing('word '.repeat(200), FACTS).ok).toBe(false);
  });

  it('property: any number not in the facts is rejected', () => {
    const known = new Set(numbersIn(FACTS.join(' ')));
    fc.assert(
      fc.property(
        fc.oneof(fc.integer({ min: 0, max: 10_000_000 }).map(String), fc.double({ min: 0, max: 1000, noNaN: true }).map((d) => d.toFixed(2))),
        fc.constantFrom('Heads up: ', 'Your health factor is 1.04 and ', ''),
        (n, prefix) => {
          fc.pre(!numbersIn(n).every((x) => known.has(x)));
          const r = checkPhrasing(`${prefix}it could cost ${n} dollars.`, FACTS);
          expect(r.ok).toBe(false);
        },
      ),
      { numRuns: 300 },
    );
  });
});
