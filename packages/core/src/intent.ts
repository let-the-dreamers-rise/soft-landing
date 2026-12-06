/**
 * Intent_Parser and Intent_Printer for the Soft Landing Voice_Agent.
 *
 * The parser turns one Borrower utterance (a speech-recognition transcript or
 * typed text) into exactly one {@link Intent}. It is pure and deterministic:
 * no LLM, no network, no clock, no randomness. Requirement 11.10 makes this
 * parser the only input that decides a Fund_Moving_Intent's type and amount.
 *
 * Safety rules, in order of priority:
 *
 * 1. Never throw. Any input, including non-strings, gives an Intent.
 * 2. When in doubt, return `unknown`. The Voice_Agent then asks the Borrower to
 *    repeat (Requirement 11.4), and an `unknown` reply to a read-back cancels
 *    the pending command (Requirement 11.6). A false `unknown` costs one
 *    repeat; a false `confirm` or a wrong amount could move money.
 * 3. Commands that move money or approve a pending command (`add_collateral`,
 *    `land_it`, `confirm`) are parsed strictly: every word must be part of the
 *    command or on a short list of harmless words, negations are rejected, and
 *    the amount must be exactly one unambiguous number.
 * 4. Filler sounds from speech recognition ("um", "uh", ...) are removed
 *    before matching, so they never change the result.
 *
 * Requirements 11.1, 11.2, 11.3, 11.4 and 11.10.
 *
 * @module intent
 */

/** The only collateral asset the Voice_Agent can top up. */
export type CollateralAsset = 'tBTC';

/** A structured command derived from one Borrower utterance. */
export type Intent =
  | { type: 'ask_risk' }
  | { type: 'ask_do_nothing' }
  | { type: 'ask_bids' }
  | { type: 'add_collateral'; amount: number; asset: CollateralAsset }
  | { type: 'land_it' }
  | { type: 'confirm' }
  | { type: 'cancel' }
  | { type: 'unknown'; reason: string };

/** Every Intent type. */
export type IntentType = Intent['type'];

/** An Intent of type add_collateral or land_it (glossary: Fund_Moving_Intent). */
export type FundMovingIntent = Extract<Intent, { type: 'add_collateral' | 'land_it' }>;

/**
 * Machine-readable reasons the parser returns inside an `unknown` Intent.
 * The Voice_Agent never needs to speak these; it asks the Borrower to repeat.
 */
export const UNKNOWN_REASONS = Object.freeze({
  notAString: 'not_a_string',
  tooLong: 'too_long',
  empty: 'empty',
  noMatch: 'no_match',
  ambiguous: 'ambiguous',
  negated: 'negated',
  unrecognisedWords: 'unrecognised_words',
  missingAmount: 'missing_amount',
  multipleAmounts: 'multiple_amounts',
  invalidAmount: 'invalid_amount',
  negativeAmount: 'negative_amount',
  unsupportedNumber: 'unsupported_number',
  nonPositiveAmount: 'non_positive_amount',
  impreciseAmount: 'imprecise_amount',
  internalError: 'internal_error',
} as const);

/** Utterances longer than this are rejected as `unknown` without parsing. */
export const MAX_UTTERANCE_LENGTH = 500;

/** Read-back sentence for an `unknown` Intent (and for any Intent that cannot be printed). */
export const UNKNOWN_READBACK = "Sorry, I didn't catch that. Please say the command again.";

/**
 * Instruction appended to every Fund_Moving_Intent read-back. The parser
 * strips it before matching, so a read-back parses back to its own Intent
 * instead of to an ambiguous `confirm`. Stripping can only remove words, and
 * a barrier is left in its place so the words around it never join into a
 * new phrase.
 */
const CONFIRM_SUFFIX = 'Say confirm to proceed.';
const CONFIRM_SUFFIX_TOKENS = ['say', 'confirm', 'to', 'proceed'] as const;

/** Placeholder token that no phrase contains, so phrase matches never cross it. */
const BARRIER = '|';

/** Speech-recognition noise. Removed before matching. "oh" is deliberately absent: it can mean zero. */
const FILLERS: ReadonlySet<string> = new Set([
  'um', 'umm', 'ummm', 'uh', 'uhh', 'uhhh', 'uhm', 'uhmm', 'er', 'erm', 'err',
  'ah', 'ahh', 'hm', 'hmm', 'hmmm', 'mm', 'mmm', 'mhm',
]);

/**
 * Matches a filler that is not part of a longer word ("um" but not "umbrella",
 * "ah" but not "yeah"). Applied to the text before the minus-sign rule, so a
 * filler between "-" and a number ("- um 5") can never turn a negative amount
 * into a positive one.
 */
const FILLER_TEXT = new RegExp(
  `(?<![\\p{L}\\p{M}])(?:${[...FILLERS].sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{M}])`,
  'gu',
);

/** Contractions written without the apostrophe (the normaliser removes apostrophes). */
const CONTRACTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ['whats', ['what', 'is']],
  ['whos', ['who', 'is']],
  ['hows', ['how', 'is']],
]);

type Phrase = readonly string[];
const phrases = (...texts: string[]): readonly Phrase[] => texts.map((t) => t.split(' '));

/** Grammar for every Intent type except `unknown`. Matched on whole tokens. */
const GRAMMAR: Readonly<Record<Exclude<IntentType, 'unknown'>, readonly Phrase[]>> = {
  ask_risk: phrases(
    'why is my loan in danger',
    'why is my position in danger',
    'is my loan in danger',
    'what is the risk',
    'what is my risk',
    'how bad is it',
    'how is my loan',
    'how is my loan doing',
    'how is my position',
    'what is my health factor',
  ),
  ask_do_nothing: phrases(
    'what happens if i do nothing',
    'what will happen if i do nothing',
    'what if i do nothing',
  ),
  ask_bids: phrases(
    'what are the bids',
    'who bid',
    'who has bid',
    'who have bid',
    'who is bidding',
    'show me the bids',
  ),
  add_collateral: phrases('add', 'top up', 'topup'),
  land_it: phrases('land it', 'accept the rescue', 'accept the best rescue', 'accept the best bid'),
  confirm: phrases('confirm', 'confirmed', 'do it'),
  cancel: phrases('cancel', 'no', 'nope', 'stop', 'abort'),
};

/** Types parsed strictly: they move money or approve a pending fund-moving command. */
const STRICT_TYPES: ReadonlySet<IntentType> = new Set(['add_collateral', 'land_it', 'confirm']);

/** Words that flip or hedge the meaning of a command. A strict Intent containing one is `unknown`. */
const NEGATIONS: ReadonlySet<string> = new Set([
  'not', 'dont', 'never', 'cant', 'cannot', 'wont', 'shouldnt', 'didnt', 'doesnt',
  'wouldnt', 'couldnt', 'nor', 'without', 'except', 'instead', 'unless', 'but',
]);

/**
 * Harmless words allowed around a strict Intent's own phrase, for example
 * "yes please land it now" or "add half a tBTC to my loan". Anything else
 * (another asset, a number, "how", "if") makes a strict Intent `unknown`.
 */
const STRICT_ALLOWED_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'my', 'me', 'to', 'of', 'for', 'and', 'on', 'in', 'into', 'it',
  'please', 'now', 'more', 'some', 'extra', 'another', 'collateral', 'loan', 'position',
  'tbtc', 'btc', 'bitcoin', 'bitcoins', 'test',
  'yes', 'yeah', 'yep', 'ok', 'okay', 'sure', 'go', 'ahead', 'just', 'so', 'then',
  'right', 'away', 'quickly', 'i', 'id', 'want', 'would', 'like', 'lets', 'let', 'us',
  'can', 'you', 'could', 'agent', 'hey', 'hi',
]);

/** Whole numbers the parser accepts as words. */
const INT_WORDS: ReadonlyMap<string, number> = new Map(
  [
    'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
    'eighteen', 'nineteen', 'twenty',
  ].map((word, value) => [word, value]),
);

/** Digits accepted after "point", one word per digit ("point two five" is 0.25). */
const DIGIT_WORDS: ReadonlyMap<string, string> = new Map(
  ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'].map(
    (word, value) => [word, String(value)],
  ),
);

/** Number words outside the grammar. Seeing one in a top-up makes it `unknown`, never a partial number. */
const UNSUPPORTED_NUMBER_WORDS: ReadonlySet<string> = new Set([
  'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred',
  'thousand', 'million', 'billion', 'trillion', 'dozen', 'couple', 'few', 'several',
  'dot', 'percent',
]);

const NEGATIVE_WORDS: ReadonlySet<string> = new Set(['minus', 'negative']);
const FRACTION_WORDS: ReadonlySet<string> = new Set(['half', 'halves', 'quarter', 'quarters']);

const INT_TOKEN = /^\d+$/;
const DECIMAL_TOKEN = /^\d*\.\d+$/;
const HAS_DIGIT = /\d/;

/** Builds an `unknown` Intent. */
function unknown(reason: string): Intent {
  return { type: 'unknown', reason };
}

// ---------------------------------------------------------------------------
// Decimal strings
// ---------------------------------------------------------------------------

/**
 * Canonical form of a plain decimal string: no leading zeros in the whole
 * part, no trailing zeros in the fraction, no trailing point. Returns null if
 * `s` is not digits with an optional single fractional part.
 */
function canonicalDecimal(s: string): string | null {
  const m = /^(\d*)(?:\.(\d+))?$/.exec(s);
  if (!m || (m[1] === '' && m[2] === undefined)) return null;
  const whole = (m[1] ?? '').replace(/^0+/, '') || '0';
  const fraction = (m[2] ?? '').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

/**
 * Formats a finite number as a plain decimal string with no exponent, using
 * the shortest digits that round-trip through `Number()` (the same digits as
 * `String(n)`). For example 0.5 gives "0.5", 1e-7 gives "0.0000001" and 1e21
 * gives "1000000000000000000000".
 *
 * The Intent_Printer uses this for read-backs and the Mandate_Guard uses it
 * to convert amounts to wei without float arithmetic.
 *
 * @throws RangeError if `amount` is NaN or infinite.
 */
export function formatAmount(amount: number): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new RangeError(`Amount must be a finite number, got ${String(amount)}`);
  }
  const sign = amount < 0 ? '-' : '';
  const s = String(Math.abs(amount));
  const m = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return sign + s;
  const whole = m[1] ?? '';
  const digits = whole + (m[2] ?? '');
  const point = whole.length + Number(m[3]);
  let plain: string;
  if (point <= 0) plain = `0.${'0'.repeat(-point)}${digits}`;
  else if (point >= digits.length) plain = digits + '0'.repeat(point - digits.length);
  else plain = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return sign + (canonicalDecimal(plain) ?? plain);
}

/** Multiplies a whole-number string by `numerator / denominator` exactly, returning a decimal string. */
function scaleWhole(whole: string, numerator: bigint, denominatorDigits: number): string {
  const scaled = BigInt(whole) * numerator;
  const unit = 10n ** BigInt(denominatorDigits);
  const fraction = (scaled % unit).toString().padStart(denominatorDigits, '0');
  return canonicalDecimal(`${scaled / unit}.${fraction}`) ?? '0';
}

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

/**
 * Normalises an utterance into lowercase word and number tokens:
 * Unicode NFKC, apostrophes removed ("what's" becomes "what is", "don't"
 * becomes "dont"), fillers dropped, a minus sign before a number becomes the
 * word "minus", a decimal point is kept only when a digit follows it, all
 * other punctuation becomes a space, digits and letters are split ("0.5tBTC"
 * becomes "0.5 tbtc"), "t btc" becomes "tbtc", and the read-back instruction
 * "say confirm to proceed" becomes a {@link BARRIER}.
 *
 * Non-ASCII letters stay inside their word ("addé" is one token), so a
 * stray accented or look-alike letter makes a word unrecognised instead of
 * splitting it into a command word.
 */
function tokenize(utterance: string): string[] {
  let s = utterance.normalize('NFKC').toLowerCase();
  s = s.replace(/['\u2018\u2019\u02bc`\u00b4]/g, '');
  s = s.replace(FILLER_TEXT, ' ');
  s = s.replace(/[-\u2010-\u2015\u2212]\s*(?=\.?\d)/g, ' minus ');
  s = s.replace(/\.(?!\d)/g, ' ');
  s = s.replace(/[^\p{L}\p{M}\p{N}.]+/gu, ' ');
  s = s.replace(/([\p{L}\p{M}])(?=[\d.])/gu, '$1 ').replace(/(\d)(?=[\p{L}\p{M}])/gu, '$1 ');

  const raw = s.split(' ').filter((t) => t !== '' && !FILLERS.has(t));

  const expanded: string[] = [];
  for (const t of raw) expanded.push(...(CONTRACTIONS.get(t) ?? [t]));

  const merged: string[] = [];
  for (let i = 0; i < expanded.length; i++) {
    if (startsWith(expanded, i, ['t', 'b', 't', 'c'])) {
      merged.push('tbtc');
      i += 3;
    } else if (startsWith(expanded, i, ['t', 'btc'])) {
      merged.push('tbtc');
      i += 1;
    } else {
      merged.push(expanded[i]!);
    }
  }

  const out: string[] = [];
  for (let i = 0; i < merged.length; i++) {
    if (startsWith(merged, i, CONFIRM_SUFFIX_TOKENS)) {
      out.push(BARRIER);
      i += CONFIRM_SUFFIX_TOKENS.length - 1;
    } else {
      out.push(merged[i]!);
    }
  }
  return out;
}

/** True if `tokens[start..]` begins with `phrase`. */
function startsWith(tokens: readonly string[], start: number, phrase: readonly string[]): boolean {
  if (start + phrase.length > tokens.length) return false;
  for (let k = 0; k < phrase.length; k++) {
    if (tokens[start + k] !== phrase[k]) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------

type AmountParse = { ok: true; value: string; end: number } | { ok: false; reason: string };

/** True if a number expression could start at `tokens[i]`. */
function startsNumber(tokens: readonly string[], i: number): boolean {
  const t = tokens[i]!;
  if (HAS_DIGIT.test(t) || INT_WORDS.has(t) || FRACTION_WORDS.has(t) || t === 'point') return true;
  if (NEGATIVE_WORDS.has(t) || UNSUPPORTED_NUMBER_WORDS.has(t)) return true;
  const next = tokens[i + 1];
  return (t === 'a' || t === 'an') && (next === 'half' || next === 'quarter');
}

/** Reads the digits after "point": digit words or digit tokens. */
function readFraction(tokens: readonly string[], start: number): { digits: string; end: number } {
  let digits = '';
  let j = start;
  while (j < tokens.length) {
    const t = tokens[j]!;
    const word = DIGIT_WORDS.get(t);
    if (word !== undefined) digits += word;
    else if (INT_TOKEN.test(t)) digits += t;
    else break;
    j++;
  }
  return { digits, end: j };
}

/**
 * Parses one number expression starting at `tokens[i]` (where
 * {@link startsNumber} is true). Grammar, with WHOLE being a digit token or
 * zero to twenty in words:
 *
 * ```
 * DECIMAL_TOKEN                       "0.5", ".25"
 * WHOLE                               "2", "three"
 * WHOLE "point" DIGITS                "one point five"
 * "point" DIGITS                      "point two five"
 * WHOLE "and" "a" ("half"|"quarter")  "one and a half"
 * WHOLE ("half"|"halves"|"quarter"|"quarters")  "three quarters"
 * ["a"|"an"] ("half"|"quarter")       "half", "a quarter"
 * ```
 */
function parseAmountAt(tokens: readonly string[], i: number): AmountParse {
  const t = tokens[i]!;
  const next = tokens[i + 1];

  if (t === 'a' || t === 'an') {
    return { ok: true, value: next === 'half' ? '0.5' : '0.25', end: i + 2 };
  }
  if (t === 'half') return { ok: true, value: '0.5', end: i + 1 };
  if (t === 'quarter') return { ok: true, value: '0.25', end: i + 1 };
  if (t === 'point') {
    const fraction = readFraction(tokens, i + 1);
    if (fraction.digits === '') return { ok: false, reason: UNKNOWN_REASONS.invalidAmount };
    return { ok: true, value: `0.${fraction.digits}`, end: fraction.end };
  }
  if (DECIMAL_TOKEN.test(t)) return { ok: true, value: t, end: i + 1 };

  const wordValue = INT_WORDS.get(t);
  if (wordValue !== undefined || INT_TOKEN.test(t)) {
    const whole = wordValue !== undefined ? String(wordValue) : t;
    if (next === 'point') {
      const fraction = readFraction(tokens, i + 2);
      if (fraction.digits === '') return { ok: false, reason: UNKNOWN_REASONS.invalidAmount };
      return { ok: true, value: `${whole}.${fraction.digits}`, end: fraction.end };
    }
    if (next === 'and' && tokens[i + 2] === 'a') {
      const part = tokens[i + 3];
      if (part === 'half') return { ok: true, value: `${BigInt(whole)}.5`, end: i + 4 };
      if (part === 'quarter') return { ok: true, value: `${BigInt(whole)}.25`, end: i + 4 };
    }
    if (next === 'half' || next === 'halves') {
      return { ok: true, value: scaleWhole(whole, 5n, 1), end: i + 2 };
    }
    if (next === 'quarter' || next === 'quarters') {
      return { ok: true, value: scaleWhole(whole, 25n, 2), end: i + 2 };
    }
    return { ok: true, value: whole, end: i + 1 };
  }

  if (NEGATIVE_WORDS.has(t)) return { ok: false, reason: UNKNOWN_REASONS.negativeAmount };
  if (UNSUPPORTED_NUMBER_WORDS.has(t)) return { ok: false, reason: UNKNOWN_REASONS.unsupportedNumber };
  return { ok: false, reason: UNKNOWN_REASONS.invalidAmount };
}

type AmountScan =
  | { ok: true; amount: number; start: number; end: number }
  | { ok: false; reason: string };

/**
 * Finds the single amount in a top-up command. Fails if there is no number,
 * more than one number expression, a malformed or negative number, a value
 * at or below zero, or a value that a JavaScript number cannot hold exactly
 * as spoken (so the read-back always repeats the Borrower's exact digits).
 */
function scanAmount(tokens: readonly string[]): AmountScan {
  let found: { value: string; start: number; end: number } | undefined;
  let i = 0;
  while (i < tokens.length) {
    if (!startsNumber(tokens, i)) {
      i++;
      continue;
    }
    const parsed = parseAmountAt(tokens, i);
    if (!parsed.ok) return parsed;
    if (found) return { ok: false, reason: UNKNOWN_REASONS.multipleAmounts };
    found = { value: parsed.value, start: i, end: parsed.end };
    i = parsed.end;
  }
  if (!found) return { ok: false, reason: UNKNOWN_REASONS.missingAmount };

  const canonical = canonicalDecimal(found.value);
  if (canonical === null) return { ok: false, reason: UNKNOWN_REASONS.invalidAmount };
  const amount = Number(canonical);
  if (!Number.isFinite(amount)) return { ok: false, reason: UNKNOWN_REASONS.invalidAmount };
  if (amount <= 0) return { ok: false, reason: UNKNOWN_REASONS.nonPositiveAmount };
  if (formatAmount(amount) !== canonical) return { ok: false, reason: UNKNOWN_REASONS.impreciseAmount };
  return { ok: true, amount, start: found.start, end: found.end };
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

function parseTokens(tokens: readonly string[]): Intent {
  if (tokens.every((t) => t === BARRIER)) return unknown(UNKNOWN_REASONS.empty);

  const consumedByType = new Map<IntentType, Set<number>>();
  for (const [type, typePhrases] of Object.entries(GRAMMAR) as [IntentType, readonly Phrase[]][]) {
    for (const phrase of typePhrases) {
      for (let start = 0; start < tokens.length; start++) {
        if (!startsWith(tokens, start, phrase)) continue;
        let consumed = consumedByType.get(type);
        if (!consumed) consumedByType.set(type, (consumed = new Set()));
        for (let k = 0; k < phrase.length; k++) consumed.add(start + k);
      }
    }
  }

  if (consumedByType.size === 0) return unknown(UNKNOWN_REASONS.noMatch);
  if (consumedByType.size > 1) return unknown(UNKNOWN_REASONS.ambiguous);
  const [type, consumed] = [...consumedByType][0]!;

  if (!STRICT_TYPES.has(type)) return { type } as Intent;

  if (tokens.some((t) => NEGATIONS.has(t))) return unknown(UNKNOWN_REASONS.negated);

  let amount: number | undefined;
  if (type === 'add_collateral') {
    const scan = scanAmount(tokens);
    if (!scan.ok) return unknown(scan.reason);
    for (let k = scan.start; k < scan.end; k++) consumed.add(k);
    amount = scan.amount;
  }

  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (!consumed.has(k) && t !== BARRIER && !STRICT_ALLOWED_WORDS.has(t)) {
      return unknown(UNKNOWN_REASONS.unrecognisedWords);
    }
  }

  if (type === 'add_collateral') return { type, amount: amount!, asset: 'tBTC' };
  return { type } as Intent;
}

/**
 * Intent_Parser: turns one Borrower utterance into exactly one Intent.
 *
 * Returns `unknown` (with a reason from {@link UNKNOWN_REASONS}) when no
 * grammar phrase matches, when phrases of two or more Intent types match,
 * when a strict command contains a negation or a word outside its grammar,
 * or when a top-up has a missing, malformed, multiple, zero, negative or
 * imprecise amount. Never throws.
 *
 * @example parseIntent('Um, add half a tBTC') // { type: 'add_collateral', amount: 0.5, asset: 'tBTC' }
 * @example parseIntent("don't land it")       // { type: 'unknown', reason: 'negated' }
 */
export function parseIntent(utterance: string): Intent {
  try {
    if (typeof utterance !== 'string') return unknown(UNKNOWN_REASONS.notAString);
    if (utterance.length > MAX_UTTERANCE_LENGTH) return unknown(UNKNOWN_REASONS.tooLong);
    return parseTokens(tokenize(utterance));
  } catch {
    return unknown(UNKNOWN_REASONS.internalError);
  }
}

// ---------------------------------------------------------------------------
// Printer
// ---------------------------------------------------------------------------

/** True if `amount` is a number a top-up can carry: finite and above zero. */
function isValidAmount(amount: unknown): amount is number {
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0;
}

/**
 * Intent_Printer: the canonical read-back sentence for an Intent. For every
 * valid Intent, `parseIntent(printIntent(intent))` equals `intent`
 * (Requirement 11.3). Fund_Moving_Intents end with "Say confirm to proceed."
 * An add_collateral Intent without a finite positive amount, or any value that
 * is not a valid Intent, prints the `unknown` sentence so it can never be
 * confirmed. Never throws.
 *
 * @example printIntent({ type: 'add_collateral', amount: 0.5, asset: 'tBTC' })
 *   // 'Add 0.5 tBTC of collateral. Say confirm to proceed.'
 */
export function printIntent(intent: Intent): string {
  switch (intent?.type) {
    case 'ask_risk':
      return 'Why is my loan in danger?';
    case 'ask_do_nothing':
      return 'What happens if I do nothing?';
    case 'ask_bids':
      return 'What are the bids?';
    case 'add_collateral':
      if (!isValidAmount(intent.amount) || intent.asset !== 'tBTC') return UNKNOWN_READBACK;
      return `Add ${formatAmount(intent.amount)} tBTC of collateral. ${CONFIRM_SUFFIX}`;
    case 'land_it':
      return `Land it and accept the rescue. ${CONFIRM_SUFFIX}`;
    case 'confirm':
      return 'Confirm.';
    case 'cancel':
      return 'Cancel.';
    default:
      return UNKNOWN_READBACK;
  }
}

/** True for a Fund_Moving_Intent: add_collateral or land_it. */
export function isFundMoving(intent: Intent): intent is FundMovingIntent {
  return intent?.type === 'add_collateral' || intent?.type === 'land_it';
}
