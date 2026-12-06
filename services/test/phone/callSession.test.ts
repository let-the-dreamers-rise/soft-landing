/**
 * Task 19.5: the call session over ConversationRelay messages (Requirement 27.4 to 27.9, 27.16).
 * Fake chain reads, fake executor, template brain: no network and no real calls.
 */
import { describe, expect, it } from 'vitest';
import type { LoanSnapshot } from '@soft-landing/core/voice/types';
import type { Brain } from '../../src/phone/brain.js';
import { CallLog, type BusEvent } from '../../src/phone/callLog.js';
import { CallSession, READ_FAILED_CONFIRM } from '../../src/phone/callSession.js';
import { biddingRound, consentRound, FakeExecutor, frame, NOW, quietLog, relayRecorder, snapshot, templateBrain } from './helpers.js';

function session(opts: { snap?: () => LoanSnapshot | Promise<LoanSnapshot>; executor?: FakeExecutor; brain?: Brain; log?: CallLog; pollMs?: number } = {}) {
  const relay = relayRecorder();
  const executor = opts.executor ?? new FakeExecutor();
  const log = opts.log ?? quietLog();
  const s = new CallSession({
    readSnapshot: async () => (opts.snap ? opts.snap() : snapshot(consentRound())),
    executor: () => executor,
    brain: opts.brain ?? templateBrain(),
    log,
    send: relay.send,
    defaultLoanId: () => '7',
    now: () => NOW,
    pollMs: opts.pollMs ?? 60_000,
    readTimeoutMs: 200,
  });
  return { s, relay, executor, log };
}

async function play(s: CallSession, ...names: string[]) {
  for (const n of names) await s.handle(frame(n));
  await s.idle();
}

describe('opening (27.4)', () => {
  it('says the loan is about to be liquidated, the HF, and the best fee once bids are revealed', async () => {
    const { s, relay } = session();
    await play(s, 'setupOutbound');
    const [opening] = relay.said();
    expect(opening).toContain("Hi, it's your Soft Landing agent. Your loan is about to be liquidated: its health factor is 1.03");
    expect(opening).toContain('Undercutter won with a 2.1 percent fee');
    expect(opening).toContain('Say land it to accept.');
  });

  it('reports sealed bids and seconds left while bidding is open', async () => {
    const { s, relay } = session({ snap: () => snapshot(biddingRound(2)) });
    await play(s, 'setupOutbound');
    expect(relay.said()[0]).toContain('A rescue round is open with 24 seconds left');
  });

  it('spells tBTC and HashScan for text-to-speech, and keeps the original in the transcript', async () => {
    const events: BusEvent[] = [];
    const log = quietLog();
    log.subscribe((e) => events.push(e));
    const { s, relay } = session({ log });
    await play(s, 'setupOutbound', 'topUp');
    expect(relay.said()[1]).toContain('test B T C per command');
    const said = events.filter((e) => e.kind === 'event' && e.message.event === 'said').map((e) => (e.kind === 'event' ? e.message.text : ''));
    expect(said[1]).toContain('0.05 tBTC per command');
  });
});

describe('land it with read-back and confirm (27.5, 27.9)', () => {
  it('reads back, executes only on confirm, and speaks the settled result', async () => {
    const { s, relay, executor } = session();
    await play(s, 'setupOutbound', 'partial', 'landIt');
    expect(executor.executed).toHaveLength(0);
    expect(relay.said().at(-1)).toBe('Land it and accept the rescue. Say confirm to proceed.');
    await play(s, 'confirm');
    expect(executor.executed).toEqual([{ type: 'execute', intent: { type: 'land_it' }, amountWei: null }]);
    const said = relay.said();
    expect(said).toContain('Confirmed. Sending now.');
    expect(said.at(-1)).toContain('Landed. Undercutter repaid part of your debt for a 2.1 percent fee.');
    expect(said.at(-1)).toContain('The Hash Scan link is in the cockpit.');
  });

  it('"accept the best rescue" is the same command', async () => {
    const { s, executor } = session();
    await play(s, 'setupOutbound', 'acceptBest', 'confirm');
    expect(executor.executed).toHaveLength(1);
  });

  it('anything but confirm after a read-back cancels, and nothing executes', async () => {
    const { s, relay, executor } = session();
    await play(s, 'setupOutbound', 'landIt', 'yes', 'confirm');
    expect(executor.executed).toHaveLength(0);
    expect(relay.said()).toContain('Cancelled. Nothing was sent.');
    expect(relay.said().at(-1)).toBe("There's nothing waiting for confirmation.");
  });

  it('a confirm is never judged on stale data: a failed fresh read cancels', async () => {
    let fail = false;
    const { s, relay, executor } = session({
      snap: () => {
        if (fail) throw new Error('hashio timeout');
        return snapshot(consentRound());
      },
    });
    await play(s, 'setupOutbound', 'landIt');
    fail = true;
    await play(s, 'confirm');
    expect(executor.executed).toHaveLength(0);
    expect(relay.said().at(-1)).toBe(READ_FAILED_CONFIRM);
  });

  it('a failed transaction is spoken with its reason and logged as refused', async () => {
    const events: BusEvent[] = [];
    const log = quietLog();
    log.subscribe((e) => events.push(e));
    const executor = new FakeExecutor(() => ({ ok: false, reason: 'the consent window is not open' }));
    const { s, relay } = session({ executor, log });
    await play(s, 'setupOutbound', 'landIt', 'confirm');
    expect(relay.said().at(-1)).toBe("That didn't go through: the consent window is not open. Nothing moved.");
    expect(events.some((e) => e.kind === 'event' && e.message.event === 'refused')).toBe(true);
  });
});

describe('top up (27.7, 27.8)', () => {
  it('"top up" with no amount asks how much and states the voice limit; a bare number then reads back', async () => {
    const { s, relay } = session({ snap: () => snapshot() });
    await play(s, 'setupOutbound', 'topUp');
    expect(relay.said().at(-1)).toBe('How much test B T C should I add? Your voice limit is 0.05 test B T C per command, and 0.2 test B T C is left in your reserve.');
    await play(s, 'half');
    expect(relay.said().at(-1)).toBe('Add 0.5 test B T C of collateral. Say confirm to proceed.');
  });

  it('over the voice limit is refused on the call, sends nothing, and points to the wallet in the cockpit', async () => {
    const events: BusEvent[] = [];
    const log = quietLog();
    log.subscribe((e) => events.push(e));
    const { s, relay, executor } = session({ snap: () => snapshot(), log });
    await play(s, 'setupOutbound', 'topUp', 'half', 'confirm');
    expect(executor.executed).toHaveLength(0);
    expect(executor.walletRequests).toHaveLength(0);
    expect(relay.said().at(-1)).toContain('is over your voice limit of 0.05 test B T C per command, so it needs a wallet signature. Nothing was sent. Sign it with your wallet in the cockpit.');
    const refused = events.find((e) => e.kind === 'event' && e.message.event === 'refused');
    expect(refused && refused.kind === 'event' ? refused.message.text : '').toMatch(/needs the borrower's wallet signature/);
    // The in-flight marker is cleared: the next command is not "busy".
    await play(s, 'topUpSmall');
    expect(relay.said().at(-1)).toBe('Add 0.05 test B T C of collateral. Say confirm to proceed.');
  });

  it('within the limit executes topUp with the exact wei amount', async () => {
    const { s, executor } = session({ snap: () => snapshot() });
    await play(s, 'setupOutbound', 'topUpSmall', 'confirm');
    expect(executor.executed).toEqual([
      { type: 'execute', intent: { type: 'add_collateral', amount: 0.05, asset: 'tBTC' }, amountWei: 50_000_000_000_000_000n },
    ]);
  });

  it('refuses when this server is not the loan’s delegate, even within the limit', async () => {
    const { s, relay, executor } = session({ snap: () => snapshot({ sender: '0x0000000000000000000000000000000000000bad' }) });
    await play(s, 'setupOutbound', 'topUpSmall', 'confirm');
    expect(executor.executed).toHaveLength(0);
    expect(relay.said().at(-1)).toBe("This session isn't your agent delegate, so I can't send that. Nothing was sent.");
  });
});

describe('questions, inbound calls and the brain (27.10, 27.12)', () => {
  it('inbound: "how is my loan" answers from live data', async () => {
    const { s, relay } = session({ snap: () => snapshot() });
    await play(s, 'setupInbound', 'howIsMyLoan');
    expect(relay.said()[0]).toContain("Hi, it's your agent.");
    expect(relay.said().at(-1)).toContain('Your health factor is 1.03, and liquidation starts at 1.');
  });

  it('an open question goes to the brain with the fact sheet; its answer is spoken', async () => {
    const asked: { q: string; facts: readonly string[] }[] = [];
    const brain: Brain = {
      provider: 'anthropic',
      model: 'fake',
      phrase: async () => ({ text: null, source: 'template', ms: 0 }),
      answer: async (q, facts) => {
        asked.push({ q, facts });
        return { text: 'Liquidation starts when your health factor reaches 1, and yours is 1.03.', source: 'llm', ms: 5 };
      },
    };
    const { s, relay, executor } = session({ brain, snap: () => snapshot() });
    await play(s, 'setupOutbound', 'whatIsLiquidation');
    expect(relay.said().at(-1)).toBe('Liquidation starts when your health factor reaches 1, and yours is 1.03.');
    expect(asked[0]!.facts.join(' ')).toContain('Your voice limit is 0.05 tBTC per command');
    expect(executor.executed).toHaveLength(0);
  });

  it('without a model, an open question gets the "didn\'t catch that" template', async () => {
    const { s, relay } = session({ snap: () => snapshot() });
    await play(s, 'setupOutbound', 'whatIsLiquidation');
    expect(relay.said().at(-1)).toContain("Sorry, I didn't catch that.");
  });

  it('goodbye ends the session with an end message after the goodbye plays', async () => {
    const relay = relayRecorder();
    const s = new CallSession({
      readSnapshot: async () => snapshot(),
      executor: () => new FakeExecutor(),
      brain: templateBrain(),
      log: quietLog(),
      send: relay.send,
      defaultLoanId: () => '7',
      now: () => NOW,
      pollMs: 60_000,
      goodbyeDelayMs: 10,
    });
    await play(s, 'setupOutbound', 'goodbye');
    expect(relay.said().at(-1)).toContain('Goodbye.');
    await new Promise((r) => setTimeout(r, 40));
    expect(relay.sent.at(-1)).toEqual({ type: 'end', handoffData: '{"reason":"borrower_goodbye"}' });
    s.close();
  });

  it('ignores partial prompts, interrupts and info, and logs relay errors', async () => {
    const events: BusEvent[] = [];
    const log = quietLog();
    log.subscribe((e) => events.push(e));
    const { s, relay } = session({ log });
    await play(s, 'setupOutbound', 'partial', 'interrupt', 'info', 'error');
    expect(relay.said()).toHaveLength(1);
    expect(events.some((e) => e.kind === 'event' && e.message.event === 'error')).toBe(true);
    await s.handle('not json');
    await s.handle(JSON.stringify({ type: 'prompt' }));
    expect(relay.said()).toHaveLength(1);
  });
});

describe('live round notices while on the call (27.4)', () => {
  it('announces the round opening, then the winner from a later poll, each once', async () => {
    let snap = snapshot();
    const { s, relay } = session({ snap: () => snap, pollMs: 10 });
    await play(s, 'setupOutbound');
    snap = snapshot(biddingRound(0));
    await new Promise((r) => setTimeout(r, 60));
    await s.idle();
    expect(relay.said().some((t) => t.startsWith('Mayday: a rescue round just opened. Rescuers have 24 seconds'))).toBe(true);
    snap = snapshot(consentRound());
    await new Promise((r) => setTimeout(r, 60));
    await s.idle();
    s.close();
    const winners = relay.said().filter((t) => t.includes('Undercutter won'));
    expect(winners).toHaveLength(1);
    expect(relay.said().filter((t) => t.startsWith('Mayday'))).toHaveLength(1);
  });
});

describe('Call_Events on HCS (27.16)', () => {
  it('logs answered, heard with the intent, said, action with the tx id, and ended, in order', async () => {
    const submitted: unknown[] = [];
    const log = new CallLog({
      submit: async (m) => {
        submitted.push(m);
        return { hashscanUrl: `https://hashscan.io/testnet/topic/0.0.9/message/${submitted.length}`, sequenceNumber: submitted.length };
      },
      now: () => NOW,
      log: () => {},
    });
    const { s } = session({ log });
    await play(s, 'setupOutbound', 'landIt', 'confirm');
    s.close();
    await log.flush();
    const kinds = (submitted as { event: string; seq: number; intent: string | null; txId: string | null; text: string }[]).map((m) => m.event);
    expect(kinds[0]).toBe('answered');
    expect(kinds).toContain('heard');
    expect(kinds).toContain('action');
    expect(kinds.at(-1)).toBe('ended');
    const all = submitted as { seq: number; intent: string | null; txId: string | null; text: string; event: string }[];
    expect(all.map((m) => m.seq)).toEqual(all.map((_, i) => i));
    expect(all.find((m) => m.event === 'heard' && m.intent === 'land_it')).toBeTruthy();
    expect(all.find((m) => m.event === 'action')!.txId).toBe('0xfeed');
    expect(all[0]!.text).toContain('ending 0000');
    expect(JSON.stringify(all)).not.toContain('+919800000000');
  });
});
