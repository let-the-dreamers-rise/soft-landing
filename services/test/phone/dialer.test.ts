/**
 * Task 19.7: outbound dialing, recording, scheduling limits and the Mayday trigger
 * (Requirement 27.1, 27.2, 27.18). Twilio REST goes to a fake fetch: no real calls.
 */
import { describe, expect, it } from 'vitest';
import type { MaydayMessage, ReceivedMessage } from '@soft-landing/core';
import { CallScheduler, createTwilioDialer, outboundCallForm, TWILIO_API, type Dialer } from '../../src/phone/dialer.js';
import { MAYDAY_LIVE_AFTER_END_S, nowTimestamp, onBidTopicMessage } from '../../src/phone/maydayWatch.js';
import { AGENT, NOW } from './helpers.js';

const SID = `AC${'0'.repeat(32)}`;
const OPTS = { accountSid: SID, authToken: 'tok', from: '+15005550006', publicUrl: 'https://abc.trycloudflare.com', record: true };

describe('Twilio dialer', () => {
  it('POSTs Calls.json with basic auth, the signed TwiML URL, status callbacks and recording', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ sid: 'CA123' }), { status: 201 });
    }) as unknown as typeof fetch;
    const d = createTwilioDialer({ ...OPTS, fetchImpl });
    expect(await d.placeCall({ to: '+919800000000', loanId: '7' })).toEqual({ callSid: 'CA123' });
    expect(calls[0]!.url).toBe(`${TWILIO_API}/Accounts/${SID}/Calls.json`);
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Basic ${Buffer.from(`${SID}:tok`).toString('base64')}`);
    const form = new URLSearchParams(String(calls[0]!.init.body));
    expect(form.get('To')).toBe('+919800000000');
    expect(form.get('From')).toBe('+15005550006');
    expect(form.get('Url')).toBe('https://abc.trycloudflare.com/twiml/outbound?loan=7');
    expect(form.getAll('StatusCallbackEvent')).toEqual(['initiated', 'ringing', 'answered', 'completed']);
    expect(form.get('Record')).toBe('true');
    expect(form.get('RecordingStatusCallback')).toBe('https://abc.trycloudflare.com/twilio/recording?loan=7&dir=outbound');
  });

  it('records nothing when recording is off', () => {
    const form = outboundCallForm({ ...OPTS, record: false }, { to: '+1', loanId: '1' });
    expect(form.has('Record')).toBe(false);
  });

  it('surfaces Twilio errors with their code (for example 21219: trial accounts can only call verified numbers)', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ code: 21219, message: 'The number is unverified. Trial accounts may only make calls to verified numbers.' }), {
        status: 400,
      })) as unknown as typeof fetch;
    await expect(createTwilioDialer({ ...OPTS, fetchImpl }).placeCall({ to: '+1', loanId: '1' })).rejects.toThrow(/21219/);
  });

  it('starts a recording on an inbound call through the Recordings API', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ sid: 'RE1' }), { status: 201 });
    }) as unknown as typeof fetch;
    expect(await createTwilioDialer({ ...OPTS, fetchImpl }).startRecording('CA9', '7')).toEqual({ recordingSid: 'RE1' });
    expect(urls[0]).toBe(`${TWILIO_API}/Accounts/${SID}/Calls/CA9/Recordings.json`);
  });
});

function fakeDialer() {
  const placed: string[] = [];
  const dialer: Dialer = {
    placeCall: async ({ loanId }) => {
      placed.push(loanId);
      return { callSid: `CA${placed.length}` };
    },
    startRecording: async () => null,
  };
  return { dialer, placed };
}

describe('call scheduling limits (27.2)', () => {
  it('one call per round, one active call, hourly cap', async () => {
    let t = NOW;
    const { dialer, placed } = fakeDialer();
    const s = new CallScheduler({ dialer, to: '+919800000000', maxPerHour: 2, now: () => t });
    expect((await s.request({ loanId: '7', roundId: '5', reason: 'mayday' })).status).toBe('placed');
    expect(await s.request({ loanId: '7', roundId: '5', reason: 'mayday' })).toEqual({ status: 'skipped', reason: 'already_called' });
    expect(await s.request({ loanId: '8', roundId: '6', reason: 'mayday' })).toEqual({ status: 'skipped', reason: 'call_active' });
    s.ended('CA1');
    expect((await s.request({ loanId: '8', roundId: '6', reason: 'mayday' })).status).toBe('placed');
    s.ended('CA2');
    expect(await s.request({ loanId: '9', roundId: '7', reason: 'mayday' })).toEqual({ status: 'skipped', reason: 'hourly_cap' });
    t += 3_600_001;
    expect((await s.request({ loanId: '9', roundId: '7', reason: 'mayday' })).status).toBe('placed');
    expect(placed).toEqual(['7', '8', '9']);
  });

  it('a Mayday soon after a crash call for the same loan does not ring again', async () => {
    const { dialer, placed } = fakeDialer();
    const s = new CallScheduler({ dialer, to: '+1', maxPerHour: 6, now: () => NOW });
    await s.request({ loanId: '7', roundId: null, reason: 'crash' });
    s.ended(null);
    expect(await s.request({ loanId: '7', roundId: '5', reason: 'mayday' })).toEqual({ status: 'skipped', reason: 'already_called' });
    expect(placed).toEqual(['7']);
    expect(s.lastLoanId).toBe('7');
  });

  it('a failed dial frees the slot and can be retried', async () => {
    let fail = true;
    const dialer: Dialer = {
      placeCall: async () => {
        if (fail) throw new Error('Twilio 400 (21219)');
        return { callSid: 'CA1' };
      },
      startRecording: async () => null,
    };
    const s = new CallScheduler({ dialer, to: '+1', maxPerHour: 6, now: () => NOW });
    expect(await s.request({ loanId: '7', roundId: '5', reason: 'mayday' })).toEqual({ status: 'failed', error: 'Twilio 400 (21219)' });
    fail = false;
    expect((await s.request({ loanId: '7', roundId: '5', reason: 'mayday' })).status).toBe('placed');
  });
});

describe('Mayday trigger (27.1)', () => {
  const mayday = (over: Partial<MaydayMessage> = {}): ReceivedMessage => ({
    topicId: '0.0.1',
    message: { type: 'mayday', v: 1, roundId: '5', loanId: '7', endTime: Math.floor(NOW / 1000) + 30, drandRound: 1, kind: 'rescue', ...over },
    consensusTimestamp: '1.0',
    sequenceNumber: 1,
    hashscanUrl: '',
    payerAccountId: null,
    chunks: 1,
  });

  it('calls for a rescue Mayday on a loan whose delegate is the phone agent', async () => {
    const requests: unknown[] = [];
    const r = await onBidTopicMessage(mayday(), {
      delegateOf: async () => AGENT.toUpperCase().replace('0X', '0x'),
      agentAddress: AGENT,
      request: async (req) => {
        requests.push(req);
        return { status: 'placed', callSid: 'CA1' };
      },
      now: () => NOW,
    });
    expect(r).toEqual({ status: 'placed', callSid: 'CA1' });
    expect(requests).toEqual([{ loanId: '7', roundId: '5', reason: 'mayday' }]);
  });

  it.each([
    ['another delegate', mayday(), '0x0000000000000000000000000000000000000bad'],
    ['a liquidation Mayday', mayday({ kind: 'liquidation' }), AGENT],
    ['a stale Mayday', mayday({ endTime: Math.floor(NOW / 1000) - MAYDAY_LIVE_AFTER_END_S - 1 }), AGENT],
  ])('does not call for %s', async (_n, msg, delegate) => {
    const r = await onBidTopicMessage(msg, {
      delegateOf: async () => delegate,
      agentAddress: AGENT,
      request: async () => {
        throw new Error('must not dial');
      },
      now: () => NOW,
    });
    expect(r).toBeNull();
  });

  it('starts the mirror poll at now, so history never rings', () => {
    expect(nowTimestamp(1_796_500_000_123)).toBe('1796500000.000000000');
  });
});
