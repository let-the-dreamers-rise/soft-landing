/**
 * Tests for the Intent_Parser and Intent_Printer (tasks 6.7 and 6.8).
 *
 * Requirements 11.1, 11.2, 11.3, 11.4 and 11.10.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_UTTERANCE_LENGTH,
  UNKNOWN_READBACK,
  formatAmount,
  isFundMoving,
  parseIntent,
  printIntent,
  type Intent,
} from '../src/intent.js';

const INTENT_TYPES = [
  'ask_risk',
  'ask_do_nothing',
  'ask_bids',
  'add_collateral',
  'land_it',
  'confirm',
  'cancel',
  'unknown',
] as const;

const FILLER_WORDS = ['um', 'uh', 'umm', 'uhh', 'er', 'erm', 'ah', 'hmm', 'mm'] as const;

const add = (amount: number): Intent => ({ type: 'add_collateral', amount, asset: 'tBTC' });

/** A positive decimal with up to 6 fractional digits, built from integers so the expected value is exact. */
const decimalAmountArb = fc
  .tuple(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 0, max: 999_999 }), fc.integer({ min: 0, max: 6 }))
  .map(([whole, micro, places]) => {
    const fraction = String(micro).padStart(6, '0').slice(0, places);
    return Number(places === 0 ? String(whole) : `${whole}.${fraction}`);
  })
  .filter((n) => n > 0);

/** Every valid (non-unknown) Intent. */
const validIntentArb: fc.Arbitrary<Intent> = fc.oneof(
  fc.constantFrom<Intent>(
    { type: 'ask_risk' },
    { type: 'ask_do_nothing' },
    { type: 'ask_bids' },
    { type: 'land_it' },
    { type: 'confirm' },
    { type: 'cancel' },
  ),
  decimalAmountArb.map(add),
);

/** Inserts filler words, with optional commas, between the words of `utterance`. */
function withFillers(utterance: string, picks: readonly (string | null)[]): string {
  const words = utterance.split(' ');
  const out: string[] = [];
  words.forEach((word, i) => {
    const filler = picks[i % Math.max(picks.length, 1)];
    if (filler) out.push(filler);
    out.push(word);
  });
  const last = picks[words.length % Math.max(picks.length, 1)];
  if (last) out.push(last);
  return out.join(' ');
}

const fillerPicksArb = fc.array(
  fc.option(
    fc.tuple(fc.constantFrom(...FILLER_WORDS), fc.constantFrom('', ',', '...')).map(([f, p]) => f + p),
    { nil: null },
  ),
  { minLength: 1, maxLength: 8 },
);

describe('parseIntent grammar (Requirement 11.1)', () => {
  const cases: [string, Intent][] = [
    ['Why is my loan in danger?', { type: 'ask_risk' }],
    ["What's the risk?", { type: 'ask_risk' }],
    ['How bad is it', { type: 'ask_risk' }],
    ['What happens if I do nothing?', { type: 'ask_do_nothing' }],
    ['What are the bids?', { type: 'ask_bids' }],
    ['Who bid?', { type: 'ask_bids' }],
    ['add 0.5 tBTC', add(0.5)],
    ['Add half a tBTC', add(0.5)],
    ['top up 0.25', add(0.25)],
    ['Top-up 0.25 tBTC', add(0.25)],
    ['add point five tBTC', add(0.5)],
    ['add one point two five', add(1.25)],
    ['add a quarter of a tBTC', add(0.25)],
    ['add three quarters tbtc', add(0.75)],
    ['add one and a half tBTC', add(1.5)],
    ['add twenty tBTC', add(20)],
    ['add 2 t BTC to my loan please', add(2)],
    ['add .5tBTC', add(0.5)],
    ['ADD 0.50 TBTC!!!', add(0.5)],
    ['land it', { type: 'land_it' }],
    ['Yes, land it now.', { type: 'land_it' }],
    ['Accept the rescue', { type: 'land_it' }],
    ['confirm', { type: 'confirm' }],
    ['Yes confirm', { type: 'confirm' }],
    ['do it', { type: 'confirm' }],
    ['cancel', { type: 'cancel' }],
    ['No.', { type: 'cancel' }],
    ['stop', { type: 'cancel' }],
  ];

  it.each(cases)('%s', (utterance, expected) => {
    expect(parseIntent(utterance)).toEqual(expected);
  });

  it('ignores speech-recognition noise', () => {
    expect(parseIntent('um, uh, add, um, half a tBTC')).toEqual(add(0.5));
    expect(parseIntent('uh land it')).toEqual({ type: 'land_it' });
    expect(parseIntent('hmm... confirm')).toEqual({ type: 'confirm' });
  });
});

describe('parseIntent returns unknown when unsure (Requirement 11.4)', () => {
  const unknowns = [
    '',
    '   ',
    'um uh',
    'hello there',
    'land it and confirm',
    'add 1 tBTC and land it',
    'no, confirm',
    'what is the risk, land it',
    'add tBTC',
    'add some tBTC',
    'add more collateral',
    'add 0 tBTC',
    'add zero tBTC',
    'add 0.000 tBTC',
    'add -0.5 tBTC',
    'add - um 0.5 tBTC',
    'add minus one tBTC',
    'add negative two',
    'add 1 2 tBTC',
    'add twenty one tBTC',
    'add five hundred tBTC',
    'add 1,000 tBTC',
    'add 0,5 tBTC',
    'add 1.2.3 tBTC',
    'add 5 HBAR',
    'add 5 percent',
    'add 99999999999999999999 tBTC',
    "don't land it",
    'never confirm',
    'do not do it',
    'should I land it',
    'can you confirm the bids',
    'say confirm to proceed',
    'addé 5',
  ];

  it.each(unknowns)('%j', (utterance) => {
    expect(parseIntent(utterance).type).toBe('unknown');
  });

  it('rejects over-long input and non-strings', () => {
    expect(parseIntent(`land it ${'a '.repeat(MAX_UTTERANCE_LENGTH)}`).type).toBe('unknown');
    expect(parseIntent(undefined as unknown as string).type).toBe('unknown');
    expect(parseIntent(42 as unknown as string).type).toBe('unknown');
  });
});

describe('printIntent (Requirement 11.2)', () => {
  it('prints the canonical read-back', () => {
    expect(printIntent(add(0.5))).toBe('Add 0.5 tBTC of collateral. Say confirm to proceed.');
    expect(printIntent({ type: 'land_it' })).toBe('Land it and accept the rescue. Say confirm to proceed.');
    expect(printIntent({ type: 'unknown', reason: 'no_match' })).toBe(UNKNOWN_READBACK);
  });

  it('never prints a confirmable sentence for an invalid amount', () => {
    for (const amount of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(printIntent(add(amount))).toBe(UNKNOWN_READBACK);
    }
  });

  it('formats amounts without exponents', () => {
    expect(formatAmount(1e-7)).toBe('0.0000001');
    expect(formatAmount(1.5e-7)).toBe('0.00000015');
    expect(formatAmount(1e21)).toBe('1000000000000000000000');
    expect(formatAmount(0.1 + 0.2)).toBe('0.30000000000000004');
  });

  it('isFundMoving is true only for add_collateral and land_it', () => {
    expect(isFundMoving(add(1))).toBe(true);
    expect(isFundMoving({ type: 'land_it' })).toBe(true);
    for (const type of ['ask_risk', 'ask_do_nothing', 'ask_bids', 'confirm', 'cancel'] as const) {
      expect(isFundMoving({ type })).toBe(false);
    }
    expect(isFundMoving({ type: 'unknown', reason: 'x' })).toBe(false);
  });
});

describe('properties', () => {
  /**
   * Property: print-then-parse round-trip for every valid Intent.
   * **Validates: Requirements 11.2, 11.3**
   */
  it('parseIntent(printIntent(i)) equals i for all valid Intents (decimals up to 6 places)', () => {
    fc.assert(
      fc.property(validIntentArb, (intent) => {
        expect(parseIntent(printIntent(intent))).toEqual(intent);
      }),
      { numRuns: 2000 },
    );
  });

  /**
   * Property: the round-trip also holds for every positive finite double.
   * **Validates: Requirements 11.3**
   */
  it('round-trips add_collateral for any positive finite amount', () => {
    fc.assert(
      fc.property(fc.double({ min: Number.MIN_VALUE, max: Number.MAX_VALUE, noNaN: true }), (amount) => {
        expect(parseIntent(printIntent(add(amount)))).toEqual(add(amount));
      }),
      { numRuns: 2000 },
    );
  });

  /**
   * Property: a fund-moving phrase without a valid amount gives unknown.
   * **Validates: Requirements 11.4**
   */
  it('top-ups with a missing, non-numeric, zero or negative amount give unknown', () => {
    const verbArb = fc.constantFrom('add', 'Add', 'top up', 'top-up', 'topup', 'please add');
    const badAmountArb = fc.oneof(
      fc.constant(''),
      fc.constantFrom('some', 'more', 'a lot of', 'lots of', 'enough', 'all my', 'it', 'x', 'five hundred', 'a couple'),
      fc.constantFrom('0', '0.0', '00', '.0', 'zero', 'zero point zero', 'point zero zero'),
      decimalAmountArb.chain((n) =>
        fc.constantFrom(`-${formatAmount(n)}`, `minus ${formatAmount(n)}`, `negative ${formatAmount(n)}`, `\u2212${formatAmount(n)}`),
      ),
    );
    const assetArb = fc.constantFrom('', 'tBTC', 't BTC', 'of tBTC', 'collateral');
    fc.assert(
      fc.property(verbArb, badAmountArb, assetArb, fillerPicksArb, (verb, amount, asset, fillers) => {
        const utterance = [verb, amount, asset].filter(Boolean).join(' ');
        expect(parseIntent(utterance).type).toBe('unknown');
        expect(parseIntent(withFillers(utterance, fillers)).type).toBe('unknown');
      }),
      { numRuns: 1000 },
    );
  });

  /**
   * Property: filler words never change the parse.
   * **Validates: Requirements 11.1, 11.4**
   */
  it('inserting fillers never changes the result', () => {
    const utteranceArb = fc.oneof(
      validIntentArb.map(printIntent),
      fc.constantFrom(
        'why is my loan in danger',
        "what's the risk",
        'what happens if I do nothing',
        'who bid',
        'add half a tBTC',
        'add -0.5 tBTC',
        'add 1 2 tBTC',
        'top up 0.25',
        'yes confirm',
        "don't land it",
        'land it and confirm',
        'no',
      ),
    );
    fc.assert(
      fc.property(utteranceArb, fillerPicksArb, (utterance, fillers) => {
        expect(parseIntent(withFillers(utterance, fillers))).toEqual(parseIntent(utterance));
      }),
      { numRuns: 2000 },
    );
  });

  /**
   * Property: random input never throws and always yields one well-formed Intent.
   * **Validates: Requirements 11.1, 11.4**
   */
  it('random strings never throw and always give one well-formed Intent', () => {
    const vocabulary = [
      'add', 'top', 'up', 'land', 'it', 'accept', 'the', 'rescue', 'confirm', 'do', 'cancel',
      'no', 'stop', 'half', 'a', 'quarter', 'point', 'five', 'zero', 'twenty', 'and', 'tBTC',
      't', 'btc', 'minus', '-', '0.5', '.25', '3', 'um', 'uh', "don't", 'say', 'to', 'proceed',
      'what', 'is', 'risk', 'who', 'bid', ',', '.', '?', '!',
    ];
    const soupArb = fc.array(fc.constantFrom(...vocabulary), { maxLength: 12 }).map((w) => w.join(' '));
    const anyStringArb = fc.oneof(
      fc.string({ maxLength: 200 }),
      fc.string({ unit: 'binary', maxLength: 200 }),
      fc.string({ unit: 'grapheme', maxLength: 100 }),
      soupArb,
    );
    fc.assert(
      fc.property(anyStringArb, (utterance) => {
        let intent: Intent | undefined;
        expect(() => {
          intent = parseIntent(utterance);
        }).not.toThrow();
        expect(INTENT_TYPES).toContain(intent!.type);
        if (intent!.type === 'add_collateral') {
          expect(Number.isFinite(intent!.amount) && intent!.amount > 0).toBe(true);
          expect(intent!.asset).toBe('tBTC');
        }
        if (intent!.type === 'unknown') expect(typeof intent!.reason).toBe('string');
        expect(() => printIntent(intent!)).not.toThrow();
      }),
      { numRuns: 3000 },
    );
  });
});

describe('phone-call phrasings (task 19.1, Requirement 27.5 and 27.10)', () => {
  it.each([
    ['How is my loan?', 'ask_risk'],
    ['How is my loan doing', 'ask_risk'],
    ["What's my health factor?", 'ask_risk'],
    ['Accept the best rescue.', 'land_it'],
    ['Yes, accept the best bid now', 'land_it'],
    ['Land it.', 'land_it'],
    ['Confirm.', 'confirm'],
    ['Cancel.', 'cancel'],
  ])('%s parses as %s (speech-to-text punctuation included)', (text, type) => {
    expect(parseIntent(text).type).toBe(type);
  });

  it.each(["Don't accept the best rescue", 'Accept the best rescue but not now', 'accept the worst rescue'])(
    '%s never parses as land_it',
    (text) => {
      expect(parseIntent(text).type).toBe('unknown');
    },
  );

  it('top up without an amount stays unknown with reason missing_amount', () => {
    expect(parseIntent('Top up')).toEqual({ type: 'unknown', reason: 'missing_amount' });
  });
});
