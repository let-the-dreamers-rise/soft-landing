import { parseIntent, printIntent } from '@soft-landing/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { initialConversation, step, type ConversationState, type StepResult } from './conversation';
import type { LoanSnapshot } from './types';

const WAD = 10n ** 18n;
const NOW = 1_800_000_000_000; // ms, a whole second
const DELEGATE = '0xde1e000000000000000000000000000000000de1';
const BORROWER = '0xb0b0000000000000000000000000000000000b0b';

/** 1 tBTC at $61,100 against 47,000 tUSD debt: HF 1.04. */
function snap(over: Partial<LoanSnapshot> = {}): LoanSnapshot {
  return {
    loanId: '7',
    price: 61_100n * WAD,
    hf: 104n * 10n ** 16n,
    collateral: WAD,
    debt: 47_000n * WAD,
    maxBonusBps: 1000,
    ltWad: 8n * 10n ** 17n,
    round: { id: 'r1', phase: 'bidding', endTime: NOW / 1000 + 17, sealedCount: 3, drandRound: 1 },
    mandate: { perCommandTopUp: WAD / 2n, reserveRemaining: WAD, delegate: DELEGATE },
    borrower: BORROWER,
    sender: DELEGATE,
    ...over,
  };
}

const consent = (over: Partial<LoanSnapshot> = {}) =>
  snap({
    round: { id: 'r1', phase: 'consent', endTime: NOW / 1000 - 10, sealedCount: 3, drandRound: 1 },
    winner: { agentName: 'Undercutter', feeBps: 210, savingsEstimate: 4_221n * WAD },
    ...over,
  });

function say(state: ConversationState, text: string, s: LoanSnapshot = snap()): StepResult {
  return step(state, { type: 'utterance', text, snapshot: s, now: NOW });
}

const allText = (r: StepResult) => r.lines.map((l) => l.text).join(' ');

describe('fund-moving read-back and confirm (Req 11.5, 11.6)', () => {
  it('reads back a top-up with the Intent_Printer and moves nothing yet', () => {
    const r = say(initialConversation(), 'add 0.25 tBTC');
    expect(r.effect).toEqual({ type: 'none' });
    expect(r.lines).toEqual([{ text: printIntent({ type: 'add_collateral', amount: 0.25, asset: 'tBTC' }), kind: 'readback' }]);
    expect(r.state.pending).toEqual({ type: 'add_collateral', amount: 0.25, asset: 'tBTC' });
  });

  it('executes only after the next utterance parses as confirm', () => {
    const readBack = say(initialConversation(), 'add 0.25 tBTC');
    const confirmed = say(readBack.state, 'confirm');
    expect(confirmed.effect).toEqual({
      type: 'execute',
      intent: { type: 'add_collateral', amount: 0.25, asset: 'tBTC' },
      amountWei: WAD / 4n,
    });
    expect(confirmed.state.pending).toBeNull();
    expect(confirmed.state.inFlight).not.toBeNull();
  });

  it('cancels on any other reply, and still answers a question', () => {
    const readBack = say(initialConversation(), 'add 0.25 tBTC');
    const r = say(readBack.state, 'what are the bids');
    expect(r.effect).toEqual({ type: 'none' });
    expect(r.state.pending).toBeNull();
    expect(r.lines[0]?.text).toBe('Cancelled. Nothing was sent.');
    expect(allText(r)).toContain('3 sealed bids');
    // A later confirm has nothing to confirm.
    expect(say(r.state, 'confirm').effect).toEqual({ type: 'none' });
  });

  it('property: no reply other than confirm ever executes a pending command', () => {
    const replies = fc.oneof(
      fc.string({ maxLength: 40 }),
      fc.constantFrom(
        'cancel', 'no', 'nope', 'land it', 'add 2 tBTC', 'add 0.1 tBTC', 'what are the bids', "don't confirm",
        'confirm not', 'um', '', 'confirm add 3', 'say confirm to proceed', 'yes', 'okay', 'do not do it',
      ),
    );
    fc.assert(
      fc.property(fc.boolean(), replies, (landing, reply) => {
        fc.pre(parseIntent(reply).type !== 'confirm');
        const s = landing ? consent() : snap();
        const readBack = say(initialConversation(), landing ? 'land it' : 'add 0.25 tBTC', s);
        expect(readBack.state.pending).not.toBeNull();
        const r = say(readBack.state, reply, s);
        expect(r.effect.type).not.toBe('execute');
        expect(r.effect.type).not.toBe('walletSign');
        expect(r.state.pending).toBeNull();
      }),
      { numRuns: 400 },
    );
  });

  it('property: a confirmed top-up never executes above either mandate limit (Req 11.8)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 500 }),
        fc.bigInt({ min: 0n, max: 5n * WAD }),
        fc.bigInt({ min: 0n, max: 5n * WAD }),
        (hundredths, perCommand, reserve) => {
          const amount = hundredths / 100;
          const s = snap({ mandate: { perCommandTopUp: perCommand, reserveRemaining: reserve, delegate: DELEGATE } });
          const readBack = say(initialConversation(), `add ${amount} tBTC`, s);
          const r = say(readBack.state, 'confirm', s);
          const wei = (BigInt(hundredths) * WAD) / 100n;
          if (r.effect.type === 'execute') {
            expect(r.effect.amountWei).toBe(wei);
            expect(wei <= perCommand && wei <= reserve).toBe(true);
          } else {
            expect(r.effect.type).toBe('walletSign');
            expect(wei > perCommand || wei > reserve).toBe(true);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('Mandate_Guard outcomes after confirm (Req 11.7, 11.8)', () => {
  it('asks for a wallet signature over the per-command limit', () => {
    const r = say(say(initialConversation(), 'add 2 tBTC').state, 'confirm');
    expect(r.effect).toEqual({
      type: 'walletSign',
      intent: { type: 'add_collateral', amount: 2, asset: 'tBTC' },
      amountWei: 2n * WAD,
      reason: 'over_per_command',
      limitWei: WAD / 2n,
    });
    expect(allText(r)).toContain('needs a wallet signature');
    expect(allText(r)).toContain('0.5 tBTC per command');
  });

  it('asks for a wallet signature over the remaining reserve', () => {
    const s = snap({ mandate: { perCommandTopUp: 5n * WAD, reserveRemaining: WAD, delegate: DELEGATE } });
    const r = say(say(initialConversation(), 'add 2 tBTC', s).state, 'confirm', s);
    expect(r.effect.type).toBe('walletSign');
    if (r.effect.type === 'walletSign') expect(r.effect.reason).toBe('over_reserve');
  });

  it('refuses when this session is not the Agent_Delegate', () => {
    const s = snap({ sender: BORROWER });
    const r = say(say(initialConversation(), 'add 0.25 tBTC', s).state, 'confirm', s);
    expect(r.effect).toEqual({ type: 'none' });
    expect(r.lines[0]?.kind).toBe('error');
  });

  it('refuses land_it outside the consent phase, with no read-back', () => {
    const r = say(initialConversation(), 'land it');
    expect(r.effect).toEqual({ type: 'none' });
    expect(r.state.pending).toBeNull();
    expect(r.lines.every((l) => l.kind !== 'readback')).toBe(true);
    expect(allText(r)).toContain('bids stay sealed for 17 more seconds');
    expect(say(r.state, 'confirm').effect).toEqual({ type: 'none' });
  });

  it('executes land_it in the consent phase after confirm', () => {
    const s = consent();
    const readBack = say(initialConversation(), 'land it', s);
    expect(readBack.lines[0]?.kind).toBe('readback');
    const r = say(readBack.state, 'confirm', s);
    expect(r.effect).toEqual({ type: 'execute', intent: { type: 'land_it' }, amountWei: null });
  });

  it('re-checks the phase at confirm time', () => {
    const readBack = say(initialConversation(), 'land it', consent());
    const closed = snap({ round: { id: 'r1', phase: 'closed', endTime: NOW / 1000 - 60, sealedCount: 3, drandRound: 1 } });
    expect(say(readBack.state, 'confirm', closed).effect).toEqual({ type: 'none' });
  });
});

describe('answers from live data (Req 9.4, 10.2 to 10.5, 11.4)', () => {
  it('asks to repeat an unknown utterance', () => {
    const r = say(initialConversation(), 'purple monkey dishwasher');
    expect(r.effect).toEqual({ type: 'none' });
    expect(r.intent?.type).toBe('unknown');
    expect(allText(r)).toContain('Please say the command again');
  });

  it('says nobody can read the sealed bids, with the right seconds', () => {
    const r = say(initialConversation(), 'what are the bids');
    expect(allText(r)).toBe('3 sealed bids have landed. Nobody, including me, can read them for 17 more seconds.');
    const later = step(initialConversation(), { type: 'utterance', text: 'what are the bids', snapshot: snap(), now: NOW + 9_400 });
    expect(allText(later)).toContain('for 8 more seconds');
  });

  it('opens the call with HF and seconds left', () => {
    const r = step(initialConversation(), { type: 'answer', snapshot: snap(), now: NOW });
    expect(allText(r)).toContain('health factor is 1.04');
    expect(allText(r)).toContain('17 seconds left');
    expect(r.lines[0]?.topic).toBe('opening');
  });

  it('explains the risk: price, HF and the drop to HF 1', () => {
    const r = say(initialConversation(), 'why is my loan in danger');
    expect(allText(r)).toBe(
      'Test BTC is at $61,100. Your health factor is 1.04, and liquidation starts at 1. A 3.8 percent price drop from here would liquidate you.',
    );
  });

  it('labels the do-nothing loss and refund as estimates', () => {
    const r = say(initialConversation(), 'what happens if i do nothing');
    const text = allText(r);
    expect(text).toContain('lose about $4,700. That is an estimate.');
    expect(text).toContain('about $3,290 of that comes back to you. Also an estimate.');
  });

  it('announces the winner once after reveal and asks to land it', () => {
    const first = step(initialConversation(), { type: 'update', snapshot: consent(), now: NOW });
    expect(allText(first)).toBe(
      'The bids are open. Undercutter won with a 2.1 percent fee. That saves you about $4,221 compared with liquidation, as an estimate. Say land it to accept.',
    );
    const second = step(first.state, { type: 'update', snapshot: consent(), now: NOW + 250 });
    expect(second.lines).toEqual([]);
  });
});

describe('execution results (Req 11.11, 11.12)', () => {
  const sent = () => say(say(initialConversation(), 'add 0.25 tBTC').state, 'confirm').state;

  it('confirms the action and amount with the HashScan link', () => {
    const href = 'https://hashscan.io/testnet/transaction/0xabc';
    const r = step(sent(), { type: 'result', result: { ok: true, txId: '0xabc', hashscanUrl: href } });
    expect(r.lines[0]?.kind).toBe('confirmation');
    expect(r.lines[0]?.text).toContain('added 0.25 tBTC of collateral');
    expect(r.lines[0]?.link?.href).toBe(href);
    expect(r.state.inFlight).toBeNull();
  });

  it('speaks the failure reason', () => {
    const r = step(sent(), { type: 'result', result: { ok: false, reason: 'execution reverted: OverReserve' } });
    expect(r.lines[0]?.kind).toBe('error');
    expect(r.lines[0]?.text).toBe("That didn't go through: execution reverted: OverReserve. Nothing moved.");
  });
});

describe('Borrower_Refund after a liquidation (Req 15.8)', () => {
  const liq = (over: Partial<NonNullable<LoanSnapshot['liquidation']>> = {}) =>
    snap({ round: undefined, priceSimulated: true, liquidation: { roundId: 'l9', discountBps: 358, refund: 5n * 10n ** 16n, backstop: false, ...over } });

  it('states the exact refund in tBTC and its dollar value as an estimate, once', () => {
    const r = step(initialConversation(), { type: 'update', snapshot: liq(), now: NOW });
    const text = allText(r);
    expect(text).toContain('3.58 percent discount');
    expect(text).toContain('0.05 tBTC');
    expect(text).toContain(',055'); // 0.05 x 61,100
    expect(text).toMatch(/simulated price, estimated/);
    const again = step(r.state, { type: 'update', snapshot: liq(), now: NOW + 1000 });
    expect(again.lines).toEqual([]);
  });

  it('says there is no refund after a backstop', () => {
    const r = step(initialConversation(), { type: 'update', snapshot: liq({ backstop: true, refund: 0n, discountBps: 1000 }), now: NOW });
    expect(allText(r)).toMatch(/backstop.*No refund/);
  });

  it('waits while a command is pending', () => {
    const pending = say(initialConversation(), 'add 0.25 tBTC').state;
    expect(step(pending, { type: 'update', snapshot: liq(), now: NOW }).lines).toEqual([]);
  });
});
