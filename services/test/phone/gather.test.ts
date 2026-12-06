/**
 * Gather mode (PHONE_MODE=gather): the trial-compatible loop of <Say> + <Gather input="speech">,
 * over real HTTP with Twilio-style signatures. Same CallSession, same guard. No real calls.
 */
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CallLog } from '../../src/phone/callLog.js';
import { CallScheduler, type Dialer } from '../../src/phone/dialer.js';
import { LAST_TURN, MAX_TURNS, NO_SPEECH } from '../../src/phone/gather.js';
import { createPhoneServer, type PhoneServer } from '../../src/phone/server.js';
import { twilioSignature } from '../../src/phone/twilioSignature.js';
import { consentRound, FakeExecutor, NOW, snapshot, templateBrain } from './helpers.js';

const TOKEN = 'gather-token-0123456789';
const PUBLIC = 'https://g.trycloudflare.com';
const BORROWER = '+919800000000';
const SID = 'CA0000000000000000000000000000gath';

let phone: PhoneServer;
let base: string;
let executor: FakeExecutor;

beforeEach(async () => {
  executor = new FakeExecutor();
  const dialer: Dialer = { placeCall: async () => ({ callSid: SID }), startRecording: async () => null };
  const log = new CallLog({ submit: null, now: () => NOW, log: () => {} });
  phone = createPhoneServer({
    mode: 'gather',
    publicUrl: PUBLIC,
    relayUrl: 'wss://g.trycloudflare.com/relay',
    authToken: TOKEN,
    borrowerNumber: BORROWER,
    voice: null,
    triggerSecret: null,
    corsOrigin: '*',
    scheduler: new CallScheduler({ dialer, to: BORROWER, maxPerHour: 6 }),
    dialer,
    log,
    session: { readSnapshot: async () => snapshot(consentRound(Date.now())), executor: () => executor, brain: templateBrain(), log, pollMs: 60_000 },
    defaultLoanId: () => '7',
    health: () => ({}),
    logLine: () => {},
  });
  await new Promise<void>((r) => phone.server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(phone.server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await phone.close();
});

async function post(path: string, params: Record<string, string>) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': twilioSignature(TOKEN, `${PUBLIC}${path}`, params) },
    body: new URLSearchParams(params).toString(),
  });
  return { status: res.status, xml: await res.text() };
}

const turn = (speech: string | null) => post('/twiml/gather?loan=7&dir=outbound', speech === null ? { CallSid: SID } : { CallSid: SID, SpeechResult: speech });
const says = (xml: string) => [...xml.matchAll(/<Say[^>]*>([^<]*)<\/Say>/g)].map((m) => m[1]!.replace(/&apos;/g, "'"));

describe('gather mode: trial-compatible speech turns', () => {
  it('opens with live data inside a <Gather input="speech"> that posts back to /twiml/gather', async () => {
    const r = await post('/twiml/outbound?loan=7', { CallSid: SID, From: '+15005550006', To: BORROWER });
    expect(r.status).toBe(200);
    expect(r.xml).not.toContain('ConversationRelay');
    expect(r.xml).toContain('<Gather input="speech" action="https://g.trycloudflare.com/twiml/gather?loan=7&amp;dir=outbound" method="POST"');
    expect(says(r.xml)[0]).toContain('Your loan is about to be liquidated');
  });

  it('runs read-back, confirm and the executor turn by turn, like the WebSocket', async () => {
    await post('/twiml/outbound?loan=7', { CallSid: SID, From: '+15005550006', To: BORROWER });
    expect(says((await turn('Land it.')).xml)).toEqual(['Land it and accept the rescue. Say confirm to proceed.']);
    const done = says((await turn('Confirm.')).xml);
    expect(executor.executed).toHaveLength(1);
    expect(done[0]).toBe('Confirmed. Sending now.');
    expect(done.at(-1)).toContain('Landed.');
  });

  it('never executes without the read-back and confirm', async () => {
    await post('/twiml/outbound?loan=7', { CallSid: SID, From: '+15005550006', To: BORROWER });
    await turn('Confirm.');
    await turn('Land it.');
    await turn('Yes.');
    expect(executor.executed).toHaveLength(0);
  });

  it('handles silence, goodbye and the trial hop limit', async () => {
    await post('/twiml/outbound?loan=7', { CallSid: SID, From: '+15005550006', To: BORROWER });
    expect(says((await turn(null)).xml)).toEqual([NO_SPEECH]);
    const bye = await turn('Okay, bye.');
    expect(bye.xml).toContain('<Hangup/>');
    expect(says(bye.xml)[0]).toContain('Goodbye.');
    expect((await turn('hello')).xml).toContain('This call has ended');
  });

  it('says goodbye before the trial cuts the call at 10 hops', async () => {
    await post('/twiml/outbound?loan=7', { CallSid: SID, From: '+15005550006', To: BORROWER });
    let last = '';
    for (let i = 0; i < MAX_TURNS; i++) last = (await turn('How is my loan?')).xml;
    expect(last).toContain(LAST_TURN);
    expect(last).toContain('<Hangup/>');
  });

  it('inbound from the Verified_Number talks; signatures are still required', async () => {
    const r = await post('/twiml/inbound', { CallSid: 'CA0000000000000000000000000000inbd', From: BORROWER, To: '+15005550006' });
    expect(says(r.xml)[0]).toContain("Hi, it's your agent.");
    const unsigned = await fetch(`${base}/twiml/gather`, { method: 'POST', body: `CallSid=${SID}&SpeechResult=confirm` });
    expect(unsigned.status).toBe(403);
  });
});
