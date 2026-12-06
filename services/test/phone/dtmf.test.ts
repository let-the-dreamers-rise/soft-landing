/** Keypad input (DTMF) becomes the same words the borrower could say. */
import { describe, expect, it } from 'vitest';
import { DIGIT_COMMANDS, digitsToUtterance } from '../../src/phone/dtmf.js';

describe('digitsToUtterance: single keys', () => {
  it.each([
    ['1', 'how is my loan'],
    ['2', 'what are the bids'],
    ['3', 'land it'],
    ['4', 'what happens if I do nothing'],
    ['5', 'top up'],
    ['9', 'confirm'],
    ['0', 'cancel'],
    ['*', 'goodbye'],
  ])('key %s means "%s"', (key, words) => {
    expect(digitsToUtterance(key, false)).toBe(words);
    expect(DIGIT_COMMANDS[key]).toBe(words);
  });

  it('maps every key in the table and nothing else', () => {
    expect(Object.keys(DIGIT_COMMANDS).sort()).toEqual(['*', '0', '1', '2', '3', '4', '5', '9']);
  });

  it('strips the quotes Exotel sends, whitespace and a trailing #', () => {
    expect(digitsToUtterance('"1"', false)).toBe('how is my loan');
    expect(digitsToUtterance('3#', false)).toBe('land it');
    expect(digitsToUtterance(' "9#" ', false)).toBe('confirm');
    expect(digitsToUtterance('"*"', false)).toBe('goodbye');
  });

  it('returns null for keys with no command', () => {
    for (const k of ['6', '7', '8', '#', 'A', 'x']) expect(digitsToUtterance(k, false)).toBeNull();
  });
});

describe('digitsToUtterance: amounts in thousandths of a tBTC', () => {
  it('several digits are an amount', () => {
    expect(digitsToUtterance('50', false)).toBe('top up 0.05');
    expect(digitsToUtterance('50#', false)).toBe('top up 0.05');
    expect(digitsToUtterance('"50#"', true)).toBe('top up 0.05');
    expect(digitsToUtterance('125', false)).toBe('top up 0.125');
    expect(digitsToUtterance('1000', false)).toBe('top up 1');
  });

  it('one digit is an amount only while an amount is awaited', () => {
    expect(digitsToUtterance('5', true)).toBe('top up 0.005');
    expect(digitsToUtterance('5#', true)).toBe('top up 0.005');
    expect(digitsToUtterance('5', false)).toBe('top up');
  });

  it('zero and garbage are null', () => {
    // A lone 0 while keying an amount backs out instead.
    expect(digitsToUtterance('0', true)).toBe('cancel');
    expect(digitsToUtterance('00', false)).toBeNull();
    expect(digitsToUtterance('000#', true)).toBeNull();
    expect(digitsToUtterance('12345', false)).toBeNull();
    expect(digitsToUtterance('5a', false)).toBeNull();
    expect(digitsToUtterance('1#2', false)).toBeNull();
    expect(digitsToUtterance('', false)).toBeNull();
    expect(digitsToUtterance('#', true)).toBeNull();
    expect(digitsToUtterance('""', false)).toBeNull();
    expect(digitsToUtterance(null, false)).toBeNull();
    expect(digitsToUtterance(undefined, true)).toBeNull();
  });
});
