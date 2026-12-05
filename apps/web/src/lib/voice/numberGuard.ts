/**
 * Guard for LLM phrasing (Req 10.7, 11.10). The LLM may only reword the
 * template facts. Any number in its output that is not in the facts, written
 * as digits or as a number word, rejects the output and the template is
 * spoken instead. So are command words ("land it", "confirm") the facts do
 * not contain, so the LLM cannot invite a fund-moving command early.
 *
 * Used by `/api/llm` on the server and again by the browser before speaking.
 */

/** Longest phrased reply accepted, in characters. */
export const MAX_PHRASED_LENGTH = 600;

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

/** Canonical form of a number token: no thousands separators, no leading zeros, no trailing fraction zeros. */
function canonical(token: string): string {
  const plain = token.replace(/,/g, '');
  const [whole = '', fraction = ''] = plain.split('.');
  const w = whole.replace(/^0+(?=\d)/, '');
  const f = fraction.replace(/0+$/, '');
  return f ? `${w}.${f}` : w;
}

/** Every number written with digits in `text`, in canonical form. */
export function numbersIn(text: string): string[] {
  return (text.match(NUMBER) ?? []).map((t) => canonical(t.replace(/[,.]+$/, '')));
}

/** Spelled-out numbers. "one" is left out because "no one" and "anyone" are ordinary words. */
const NUMBER_WORDS = [
  'zero', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
  'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred',
  'thousand', 'million', 'billion', 'dozen', 'half', 'quarter', 'double', 'triple', 'twice',
];

/** Command phrases the LLM may only use when the facts already do. */
const COMMAND_PHRASES = ['land it', 'confirm'];

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);
}

export type PhrasingCheck = { ok: true; text: string } | { ok: false; reason: string; invented?: string[] };

/** Strips quotes, markdown and extra whitespace an LLM tends to add. */
export function cleanPhrasing(raw: string): string {
  return String(raw ?? '')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'\u201c\u2018]+|["'\u201d\u2019]+$/g, '')
    .trim();
}

/**
 * Accepts `output` only if every number in it appears in `facts`, it adds no
 * number words or command phrases the facts lack, and it is not empty or
 * too long.
 */
export function checkPhrasing(output: string, facts: readonly string[]): PhrasingCheck {
  const text = cleanPhrasing(output);
  if (!text) return { ok: false, reason: 'empty' };
  const factText = facts.join(' ');
  const limit = Math.min(MAX_PHRASED_LENGTH, factText.length * 2 + 120);
  if (text.length > limit) return { ok: false, reason: 'too_long' };

  const allowed = new Set(numbersIn(factText));
  const invented = numbersIn(text).filter((n) => !allowed.has(n));
  if (invented.length > 0) return { ok: false, reason: 'invented_number', invented };

  const factWords = words(factText);
  const outWords = words(text);
  const inventedWords = NUMBER_WORDS.filter((w) => outWords.has(w) && !factWords.has(w));
  if (inventedWords.length > 0) return { ok: false, reason: 'invented_number', invented: inventedWords };

  const lowerFacts = factText.toLowerCase();
  const lowerOut = text.toLowerCase();
  for (const phrase of COMMAND_PHRASES) {
    if (lowerOut.includes(phrase) && !lowerFacts.includes(phrase)) return { ok: false, reason: 'invented_command' };
  }
  return { ok: true, text };
}
