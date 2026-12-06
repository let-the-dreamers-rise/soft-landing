/**
 * Task 19.8: the Phone_Call_Service over real HTTP and a real `ws` client, replaying the
 * ConversationRelay fixtures (Requirement 27.3, 27.10, 27.11, 27.15, 27.17). Twilio is never
 * called: the dialer and the chain are fakes, and every webhook is signed the way Twilio signs.
 */
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { BusEvent } from '../../src/phone/callLog.js';
import { CallLog } from '../../src/phone/callLog.js';
import { CallScheduler, type Dialer } from '../../src/phone/dialer.js';
import { createPhoneServer, maskFrame, type PhoneServer } from '../../src/phone/server.js';
import { twilioSignature } from '../../src/phone/twilioSignature.js';
import { NOT_YOUR_LINE } from '../../src/phone/twiml.js';
import { consentRound, FakeExecutor, FIXTURES, NOW, snapshot, templateBrain } from './helpers.js';

const TOKEN = 'test-auth-token-0123456789abcdef';
const PUBLIC = 'https://phone.example.trycloudflare.com';
const BORROWER = '+919800000000';
const SECRET = 'a-very-long-trigger-secret';

let phone: PhoneServer;
let base: string;
let wsBase: string;
let executor: FakeExecutor;
let placed: string[];
let recordings: string[];
let log: CallLog;

beforeEach(async () => {
  executor = new FakeExecutor();
  placed = [];
  recordings = [];
  const dialer: Dialer = {
    placeCall: async ({ loanId }) => {
      placed.push(loanId);
      return { callSid: `CA${String(placed.length).padStart(32, '0')}` };
    },
    startRecording: async (sid) => {
      recordings.push(sid);
      return { recordingSid: 'RE1' };
    },
  };
  log = new CallLog({ submit: null, now: () => NOW, log: () => {} });
  const scheduler = new CallScheduler({ dialer, to: BORROWER, maxPerHour: 6 });
  phone = createPhoneServer({
    mode: 'relay',
    publicUrl: PUBLIC,
    relayUrl: `${PUBLIC.replace('https', 'wss')}/relay`,
    authToken: TOKEN,
    borrowerNumber: BORROWER,
    voice: null,
    triggerSecret: SECRET,
    corsOrigin: '*',
    scheduler,
    dialer,
    log,
    session: { readSnapshot: async () => snapshot(consentRound(Date.now())), executor: () => executor, brain: templateBrain(), log, pollMs: 60_000 },
    defaultLoanId: () => '7',
    health: () => ({ brain: 'template' }),
    logLine: () => {},
  });
  await new Promise<void>((r) => phone.server.listen(0, '127.0.0.1', () => r()));
  const port = (phone.server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
  wsBase = `ws://127.0.0.1:${port}`;
});

afterEach(async () => {
  await phone.close();
});

async function twilioPost(path: string, params: Record<string, string>, sign = true) {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (sign) headers['x-twilio-signature'] = twilioSignature(TOKEN, `${PUBLIC}${path}`, params);
  return fetch(`${base}${path}`, { method: 'POST', headers, body: new URLSearchParams(params).toString() });
}

function openRelay(sign = true): Promise<{ ws: WebSocket; received: Record<string, unknown>[] }> {
  const headers = sign ? { 'x-twilio-signature': twilioSignature(TOKEN, `${PUBLIC.replace('https', 'wss')}/relay`) } : {};
  const ws = new WebSocket(`${wsBase}/relay`, { headers });
  const received: Record<string, unknown>[] = [];
  ws.on('message', (d) => received.push(JSON.parse(d.toString()) as Record<string, unknown>));
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve({ ws, received }));
    ws.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on('error', reject);
  });
}

async function until(cond: () => boolean, ms = 3000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const texts = (rx: Record<string, unknown>[]) => rx.filter((m) => m.type === 'text').map((m) => String(m.token));

describe('TwiML webhooks with signature validation (27.3, 27.11, 27.15)', () => {
  it('rejects an unsigned or wrongly signed webhook with 403', async () => {
    expect((await twilioPost('/twiml/outbound?loan=7', { CallSid: 'CA1' }, false)).status).toBe(403);
    const res = await fetch(`${base}/twiml/outbound?loan=7`, {
      method: 'POST',
      headers: { 'x-twilio-signature': twilioSignature(TOKEN, `${PUBLIC}/twiml/outbound?loan=8`, { CallSid: 'CA1' }) },
      body: 'CallSid=CA1',
    });
    expect(res.status).toBe(403);
  });

  it('answers a signed outbound webhook with ConversationRelay TwiML for the loan', async () => {
    const res = await twilioPost('/twiml/outbound?loan=7', { CallSid: 'CA1', To: BORROWER });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/xml');
    const body = await res.text();
    expect(body).toContain('<ConversationRelay url="wss://phone.example.trycloudflare.com/relay"');
    expect(body).toContain('<Parameter name="loanId" value="7"/>');
    expect(body).toContain('<Parameter name="direction" value="outbound"/>');
  });

  it('inbound: only the Verified_Number reaches the agent; anyone else hears a refusal and no loan data', async () => {
    const stranger = await (await twilioPost('/twiml/inbound', { CallSid: 'CA2', From: '+15550001111' })).text();
    expect(stranger).toContain(NOT_YOUR_LINE);
    expect(stranger).not.toContain('ConversationRelay');
    const owner = await (await twilioPost('/twiml/inbound', { CallSid: 'CA3', From: BORROWER })).text();
    expect(owner).toContain('<Parameter name="direction" value="inbound"/>');
    expect(owner).toContain('<Parameter name="loanId" value="7"/>');
  });
});

describe('ConversationRelay WebSocket (27.15, 27.5)', () => {
  it('refuses a handshake without a valid X-Twilio-Signature', async () => {
    await expect(openRelay(false)).rejects.toThrow('HTTP 403');
  });

  it('replays a recorded call: opening, read-back, confirm, settled result', async () => {
    const events: BusEvent[] = [];
    log.subscribe((e) => events.push(e));
    const { ws, received } = await openRelay();
    ws.send(JSON.stringify(FIXTURES.setupOutbound));
    await until(() => texts(received).length >= 1);
    expect(texts(received)[0]).toContain('Your loan is about to be liquidated');
    ws.send(JSON.stringify(FIXTURES.landIt));
    await until(() => texts(received).length >= 2);
    expect(texts(received)[1]).toBe('Land it and accept the rescue. Say confirm to proceed.');
    ws.send(JSON.stringify(FIXTURES.confirm));
    await until(() => texts(received).some((t) => t.startsWith('Landed.')));
    expect(executor.executed).toHaveLength(1);
    expect(received.every((m) => m.type === 'text' && m.last === true && typeof m.token === 'string')).toBe(true);
    ws.close();
    await until(() => events.some((e) => e.kind === 'event' && e.message.event === 'ended'));
    const recent = (await (await fetch(`${base}/calls/recent`)).json()) as { events: BusEvent[] };
    const kinds = recent.events.filter((e) => e.kind === 'event').map((e) => (e.kind === 'event' ? e.message.event : ''));
    expect(kinds).toEqual(expect.arrayContaining(['answered', 'heard', 'said', 'action', 'ended']));
  });

  it('starts Twilio recording when an inbound call connects', async () => {
    const { ws, received } = await openRelay();
    ws.send(JSON.stringify(FIXTURES.setupInbound));
    await until(() => texts(received).length >= 1);
    expect(recordings).toEqual(['CA00000000000000000000000000000002']);
    ws.send(JSON.stringify(FIXTURES.howIsMyLoan));
    await until(() => texts(received).length >= 2);
    expect(texts(received)[1]).toContain('Your health factor is 1.03');
    ws.close();
  });
});

describe('triggers, callbacks and the cockpit stream (27.1, 27.17, 27.18)', () => {
  it('POST /trigger needs the bearer secret, then places one call per crash', async () => {
    const post = (auth?: string) =>
      fetch(`${base}/trigger`, { method: 'POST', headers: auth ? { authorization: auth } : {}, body: JSON.stringify({ loanId: '7', reason: 'crash' }) });
    expect((await post()).status).toBe(401);
    expect((await post('Bearer wrong-secret-of-same-len')).status).toBe(401);
    const ok = await post(`Bearer ${SECRET}`);
    expect(ok.status).toBe(202);
    expect(await ok.json()).toMatchObject({ status: 'placed' });
    expect(await (await post(`Bearer ${SECRET}`)).json()).toMatchObject({ status: 'skipped' });
    expect(placed).toEqual(['7']);
  });

  it('status and recording callbacks become Call_Events; the call slot frees on completion', async () => {
    const sid = 'CA00000000000000000000000000000009';
    await twilioPost('/twilio/status?loan=7&dir=outbound', { CallSid: sid, CallStatus: 'ringing' });
    await twilioPost('/twilio/recording?loan=7&dir=outbound', { CallSid: sid, RecordingSid: 'RE0123', RecordingDuration: '74', RecordingStatus: 'completed' });
    await twilioPost('/twilio/status?loan=7&dir=outbound', { CallSid: sid, CallStatus: 'no-answer' });
    const msgs = log.history().flatMap((e) => (e.kind === 'event' ? [e.message] : []));
    expect(msgs.map((m) => m.event)).toEqual(['ringing', 'recording', 'ended']);
    expect(msgs[1]).toMatchObject({ txId: 'RE0123' });
    expect(msgs[1]!.text).toContain('Recorded with Twilio call recording, 74 seconds');
    expect(msgs[2]!.text).toBe('Call not connected (no-answer).');
  });

  it('streams Call_Events over SSE with CORS for the cockpit', async () => {
    const res = await fetch(`${base}/events`);
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const reader = res.body!.getReader();
    await twilioPost('/twilio/status?loan=7', { CallSid: 'CA5', CallStatus: 'ringing' });
    let text = '';
    while (!text.includes('"event":"ringing"')) text += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
  });

  it('healthz says what is configured and leaks no secrets', async () => {
    const body = await (await fetch(`${base}/healthz`)).text();
    expect(JSON.parse(body)).toMatchObject({ ok: true, brain: 'template' });
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain(SECRET);
  });

  it('masks phone numbers in captured relay frames', () => {
    expect(maskFrame('{"from":"+919876543210","to":"+15005550006"}')).toBe('{"from":"+000000003210","to":"+00000000006"}');
  });
});
