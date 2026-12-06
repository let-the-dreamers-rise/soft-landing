/**
 * Keypad commands, for the Exotel flow fallback (DTMF turns) and for key presses during any
 * streaming call. A key becomes the same words the borrower could say, so the Intent_Parser,
 * read-back, confirm and Mandate_Guard decide exactly as they do for speech.
 */

export const DIGIT_COMMANDS: Readonly<Record<string, string>> = {
  '1': 'how is my loan',
  '2': 'what are the bids',
  '3': 'land it',
  '4': 'what happens if I do nothing',
  '5': 'top up',
  '9': 'confirm',
  '0': 'cancel',
  '*': 'goodbye',
};

export const KEYPAD_MENU =
  'Press 1 for your loan, 2 for the bids, 3 to land the rescue, 4 for what happens if you do nothing, 5 to top up, 9 to confirm, 0 to cancel, or star to end the call.';
export const KEYPAD_MENU_SHORT = 'Press 1 loan, 2 bids, 3 land it, 9 confirm, 0 cancel, or star to end.';
export const AMOUNT_PROMPT = 'Key in the amount in thousandths of a test B T C, then hash. For 0.05, press 5 0 hash.';

/**
 * Turns keyed input into words. One key is a command. Several digits (ended by #) are an amount in
 * thousandths of a tBTC after "top up": "50" becomes "0.05". Returns null for anything else.
 */
export function digitsToUtterance(raw: string | null | undefined, awaitingAmount: boolean): string | null {
  const d = String(raw ?? '')
    .replace(/["\s]/g, '')
    .replace(/#$/, '');
  if (!d) return null;
  if (awaitingAmount && d === '0') return 'cancel';
  if (/^\d{2,4}$/.test(d) || (awaitingAmount && /^\d{1,4}$/.test(d))) {
    const n = Number(d);
    if (n <= 0) return null;
    return `top up ${(n / 1000).toString()}`;
  }
  return DIGIT_COMMANDS[d] ?? null;
}
