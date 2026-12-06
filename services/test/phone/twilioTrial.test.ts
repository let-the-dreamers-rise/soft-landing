/**
 * The Twilio trial path (TWILIO_TRIAL=1, docs/phone-addendum.md): calls carry only To, From and
 * Url, the agent speaks en-IN with Polly Kajal, recording is off, and unsigned webhooks are accepted
 * only for a call this process placed or is running. No real calls: fake fetch and fake dialer.
 */
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { CallLog } from '../../src/phone/callLog.js';
import { loadPhoneConfig, providerConfigured, resolveProvider, TRIAL_VOICE } from '../../src/phone/config.js';
import { CallScheduler, createTwilioDialer, outboundCallForm, type Dialer } from '../../src/phone/dialer.js';
import { createPhoneServer, type PhoneServer } from '../../src/phone/server.js';
import { twilioSignature } from '../../src/phone/twilioSignature.js';
import { consentRound, FakeExecutor, NOW, snapshot, templateBrain } from './helpers.js';

const SID = `AC${'0'.repeat(32)}`;
const TRIAL_FROM = '+15005550006';
const BORROWER = '+919800000000';
const KEY_HEX = 'ab'.repeat(32);
const POOL = `0x${'1'.repeat(40)}`;
const FEED = `0x${'2'.repeat(40)}`;

describe('dialer on a trial', () => {
  const OPTS = { accountSid: SID, authToken: 'tok', from: TRIAL_FROM, publicUrl: 'https://abc.trycloudflare.com', record: true };

  it('the call form has exactly To, From and Url', () => {
    const form = outboundCallForm({ ...OPTS, trial: true }, { to: BORROWER, loanId: '7' });
    expect([...form.keys()]).toEqual(['To', 'From', 'Url']);
    expect(Object.fromEntries(form)).toEqual({ To: BORROWER, From: TRIAL_FROM, Url: 'https://abc.trycloudflare.com/twiml/outbound?loan=7' });
  });

  it('without trial the status callbacks, timeout and recording are still sent', () => {
    const form = outboundCallForm({ ...OPTS, trial: false }, { to: BORROWER, loanId: '7' });
    for (const k of ['To', 'From', 'Url', 'Method', 'StatusCallback', 'StatusCallbackMethod', 'StatusCallbackEvent', 'Timeout', 'Record', 'RecordingChannels', 'RecordingStatusCallback']) {
      expect(form.has(k), k).toBe(true);
    }
    expect(form.getAll('StatusCallbackEvent')).toEqual(['initiated', 'ringing', 'answered', 'completed']);
    expect(form.get('Timeout')).toBe('30');
  });

  it('placeCall on a trial POSTs only the three fields', async () => {
    const bodies: string[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return new Response(JSON.stringify({ sid: 'CA9' }), { status: 201 });
    }) as unknown as typeof fetch;
    const d = createTwilioDialer({ ...OPTS, trial: true, fetchImpl });
    expect(await d.placeCall({ to: BORROWER, loanId: '7' })).toEqual({ callSid: 'CA9' });
    expect([...new URLSearchParams(bodies[0]).keys()]).toEqual(['To', 'From', 'Url']);
  });

  it('startRecording returns null on a trial without calling fetch', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ sid: 'RE1' }), { status: 201 });
    }) as unknown as typeof fetch;
    const d = createTwilioDialer({ ...OPTS, trial: true, fetchImpl });
    expect(await d.startRecording('CA1', '7')).toBeNull();
    expect(calls).toBe(0);
    expect(await createTwilioDialer({ ...OPTS, trial: false, fetchImpl }).startRecording('CA1', '7')).toEqual({ recordingSid: 'RE1' });
    expect(calls).toBe(1);
  });
});

const baseEnv = (over: Record<string, string | undefined> = {}): Record<string, string | undefined> => ({
  TWILIO_ACCOUNT_SID: SID,
  TWILIO_AUTH_TOKEN: 'tok',
  TWILIO_PHONE_NUMBER: TRIAL_FROM,
  BORROWER_PHONE_NUMBER: BORROWER,
  PHONE_PUBLIC_URL: 'https://abc.trycloudflare.com',
  PHONE_AGENT_PRIVATE_KEY: `0x${KEY_HEX}`,
  POOL_ADDRESS: POOL,
  FEED_ADDRESS: FEED,
  ...over,
});

function ok(env: Record<string, string | undefined>, opts?: Parameters<typeof loadPhoneConfig>[1]) {
  const r = loadPhoneConfig(env, opts);
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.config;
}

function errors(env: Record<string, string | undefined>, opts?: Parameters<typeof loadPhoneConfig>[1]): string[] {
  const r = loadPhoneConfig(env, opts);
  return r.ok ? [] : r.errors;
}

describe('config on a trial', () => {
  it('TWILIO_TRIAL=1 speaks en-IN with Polly Kajal and never records', () => {
    for (const flag of ['1', 'true', 'YES']) {
      const c = ok(baseEnv({ TWILIO_TRIAL: flag, PHONE_RECORD_CALLS: 'true', BORROWER_PHONE_NUMBER: '+15550001234' }));
      expect(c.twilio).toMatchObject({ trial: true, voice: TRIAL_VOICE, language: 'en-IN', record: false });
    }
    expect(TRIAL_VOICE).toBe('Polly.Kajal-Neural');
    expect(ok(baseEnv({ TWILIO_TRIAL: '1', PHONE_MODE: 'relay' })).twilio.record).toBe(false);
  });

  it('without trial: no voice, record as configured, language from the borrower number', () => {
    const c = ok(baseEnv({ PHONE_RECORD_CALLS: 'true' }));
    expect(c.twilio).toMatchObject({ trial: false, voice: null, record: true, language: 'en-IN' });
    expect(ok(baseEnv({ BORROWER_PHONE_NUMBER: '+15550001234' })).twilio.language).toBe('en-US');
    expect(ok(baseEnv({ TWILIO_TRIAL: '0' })).twilio.trial).toBe(false);
    expect(ok(baseEnv({ TWILIO_TRIAL: '1', PHONE_TTS_VOICE: 'Polly.Aditi', PHONE_LANGUAGE: 'hi-IN' })).twilio).toMatchObject({ voice: 'Polly.Aditi', language: 'hi-IN' });
  });

  it('rejects a +91 TWILIO_PHONE_NUMBER on a trial (that is the borrower phone, not the trial number)', () => {
    const errs = errors(baseEnv({ TWILIO_TRIAL: '1', TWILIO_PHONE_NUMBER: '+91 98765 43210' }));
    expect(errs.some((e) => e.startsWith('TWILIO_PHONE_NUMBER must be the number Twilio gave your trial'))).toBe(true);
    expect(loadPhoneConfig(baseEnv({ TWILIO_PHONE_NUMBER: '+919876543210' })).ok).toBe(true);
  });

  it('MY_PHONE works as BORROWER_PHONE_NUMBER', () => {
    expect(ok(baseEnv({ BORROWER_PHONE_NUMBER: undefined, MY_PHONE: '+91 98000-00001' })).twilio.borrower).toBe('+919800000001');
    expect(ok(baseEnv({ MY_PHONE: '+919800000001' })).twilio.borrower).toBe(BORROWER);
    expect(errors(baseEnv({ BORROWER_PHONE_NUMBER: undefined })).some((e) => e.startsWith('BORROWER_PHONE_NUMBER is missing'))).toBe(true);
  });
});

describe('provider selection', () => {
  const none = { TWILIO_ACCOUNT_SID: undefined };

  it('PHONE_PROVIDER must be a known carrier', () => {
    expect(resolveProvider({ PHONE_PROVIDER: 'Vonage' })).toEqual({ provider: 'vonage', reason: 'PHONE_PROVIDER' });
    expect(resolveProvider({ PHONE_PROVIDER: 'plivo' })).toEqual({ provider: null, reason: 'PHONE_PROVIDER must be one of twilio, exotel, vonage, telnyx' });
    expect(errors(baseEnv({ PHONE_PROVIDER: 'plivo' }))).toContain('PHONE_PROVIDER must be one of twilio, exotel, vonage, telnyx');
  });

  it('picks the first configured in order twilio > exotel > vonage > telnyx, else twilio', () => {
    const all = { TWILIO_ACCOUNT_SID: SID, EXOTEL_API_KEY: 'k', VONAGE_APPLICATION_ID: 'app', TELNYX_API_KEY: 'k' };
    expect(resolveProvider(all).provider).toBe('twilio');
    expect(resolveProvider({ ...all, ...none }).provider).toBe('exotel');
    expect(resolveProvider({ VONAGE_APPLICATION_ID: 'app', TELNYX_API_KEY: 'k' }).provider).toBe('vonage');
    expect(resolveProvider({ VONAGE_API_KEY: 'k', TELNYX_API_KEY: 'k' }).provider).toBe('vonage');
    expect(resolveProvider({ TELNYX_API_KEY: 'k' })).toEqual({ provider: 'telnyx', reason: 'first configured in twilio > exotel > vonage > telnyx' });
    expect(resolveProvider({})).toEqual({ provider: 'twilio', reason: 'default' });
    expect(resolveProvider({ PHONE_PROVIDER: 'telnyx', TWILIO_ACCOUNT_SID: SID }).provider).toBe('telnyx');
  });

  it('providerConfigured looks at each carrier credentials', () => {
    expect(providerConfigured({ TWILIO_ACCOUNT_SID: ' ' }, 'twilio')).toBe(false);
    expect(providerConfigured({ TWILIO_ACCOUNT_SID: SID }, 'twilio')).toBe(true);
    expect(providerConfigured({ EXOTEL_API_KEY: 'k' }, 'exotel')).toBe(true);
    expect(providerConfigured({ VONAGE_API_KEY: 'k' }, 'vonage')).toBe(true);
    expect(providerConfigured({ VONAGE_APPLICATION_ID: 'a' }, 'vonage')).toBe(true);
    expect(providerConfigured({ TELNYX_API_KEY: 'k' }, 'telnyx')).toBe(true);
    expect(providerConfigured({}, 'telnyx')).toBe(false);
  });

  it('a non-Twilio carrier does not need any TWILIO_* variable', () => {
    for (const provider of ['exotel', 'vonage', 'telnyx']) {
      const c = ok(baseEnv({ PHONE_PROVIDER: provider, TWILIO_ACCOUNT_SID: undefined, TWILIO_AUTH_TOKEN: undefined, TWILIO_PHONE_NUMBER: undefined }));
      expect(c.provider).toBe(provider);
      expect(c.twilio).toMatchObject({ accountSid: '', authToken: '', from: '', borrower: BORROWER });
    }
    const errs = errors(baseEnv({ TWILIO_ACCOUNT_SID: undefined, TWILIO_AUTH_TOKEN: undefined, TWILIO_PHONE_NUMBER: undefined }));
    expect(errs.some((e) => e.startsWith('TWILIO_ACCOUNT_SID is missing'))).toBe(true);
    expect(errs.some((e) => e.startsWith('TWILIO_AUTH_TOKEN is missing'))).toBe(true);
    expect(errs.some((e) => e.startsWith('TWILIO_PHONE_NUMBER is missing'))).toBe(true);
  });
});

describe('addresses and the agent key', () => {
  it('pool and feed fall back to deployments, env wins', () => {
    const deployments = { pool: `0x${'3'.repeat(40)}`, feed: `0x${'4'.repeat(40)}` };
    expect(ok(baseEnv({ POOL_ADDRESS: undefined, FEED_ADDRESS: undefined }), { deployments }).chain).toMatchObject(deployments);
    expect(ok(baseEnv(), { deployments }).chain).toMatchObject({ pool: POOL, feed: FEED });
    const errs = errors(baseEnv({ POOL_ADDRESS: undefined, FEED_ADDRESS: undefined }), { deployments: null });
    expect(errs.some((e) => e.startsWith('POOL_ADDRESS is missing'))).toBe(true);
    expect(errs.some((e) => e.startsWith('FEED_ADDRESS is missing'))).toBe(true);
  });

  it('PHONE_AGENT_PRIVATE_KEY falls back to E2E_DELEGATE_KEY, with or without 0x', () => {
    expect(ok(baseEnv({ PHONE_AGENT_PRIVATE_KEY: undefined, E2E_DELEGATE_KEY: `0x${KEY_HEX}` })).agentPrivateKey).toBe(`0x${KEY_HEX}`);
    expect(ok(baseEnv({ PHONE_AGENT_PRIVATE_KEY: undefined, E2E_DELEGATE_KEY: KEY_HEX })).agentPrivateKey).toBe(`0x${KEY_HEX}`);
    expect(ok(baseEnv({ PHONE_AGENT_PRIVATE_KEY: KEY_HEX })).agentPrivateKey).toBe(`0x${KEY_HEX}`);
    expect(ok(baseEnv({ E2E_DELEGATE_KEY: `0x${'cd'.repeat(32)}` })).agentPrivateKey).toBe(`0x${KEY_HEX}`);
    const errs = errors(baseEnv({ PHONE_AGENT_PRIVATE_KEY: undefined }));
    expect(errs.some((e) => e.startsWith('PHONE_AGENT_PRIVATE_KEY is missing'))).toBe(true);
    expect(errors(baseEnv({ PHONE_AGENT_PRIVATE_KEY: '0x1234' })).some((e) => e.startsWith('PHONE_AGENT_PRIVATE_KEY is malformed'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Server in gather mode on a trial
// ---------------------------------------------------------------------------

const TOKEN = 'trial-token-0123456789';
const PUBLIC = 'https://t.trycloudflare.com';
const CALL_SID = 'CA0000000000000000000000000000tria';

let phone: PhoneServer | null = null;

afterEach(async () => {
  await phone?.close();
  phone = null;
});

async function startServer(o: { trial: boolean; twilioEnabled?: boolean }) {
  const executor = new FakeExecutor();
  const dialer: Dialer = { placeCall: async () => ({ callSid: CALL_SID }), startRecording: async () => null };
  const log = new CallLog({ submit: null, now: () => NOW, log: () => {} });
  const scheduler = new CallScheduler({ dialer, to: BORROWER, maxPerHour: 6 });
  const lines: string[] = [];
  phone = createPhoneServer({
    mode: 'gather',
    publicUrl: PUBLIC,
    relayUrl: `${PUBLIC.replace('https', 'wss')}/relay`,
    authToken: TOKEN,
    borrowerNumber: BORROWER,
    voice: TRIAL_VOICE,
    triggerSecret: null,
    corsOrigin: '*',
    scheduler,
    dialer,
    log,
    session: { readSnapshot: async () => snapshot(consentRound(Date.now())), executor: () => executor, brain: templateBrain(), log, pollMs: 60_000 },
    defaultLoanId: () => '7',
    health: () => ({}),
    logLine: (l) => lines.push(l),
    trial: o.trial,
    language: 'en-IN',
    ...(o.twilioEnabled === undefined ? {} : { twilioEnabled: o.twilioEnabled }),
  });
  await new Promise<void>((r) => phone!.server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(phone.server.address() as AddressInfo).port}`;
  const post = async (path: string, params: Record<string, string>, sign = false) => {
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
    if (sign) headers['x-twilio-signature'] = twilioSignature(TOKEN, `${PUBLIC}${path}`, params);
    const res = await fetch(`${base}${path}`, { method: 'POST', headers, body: new URLSearchParams(params).toString() });
    return { status: res.status, body: await res.text() };
  };
  return { scheduler, post, lines };
}

describe('server in gather mode with trial=true', () => {
  it('accepts an unsigned outbound webhook to the borrower while a call is active, in en-IN with Polly', async () => {
    const { scheduler, post, lines } = await startServer({ trial: true });
    expect(await scheduler.request({ loanId: '7', roundId: null, reason: 'manual' })).toEqual({ status: 'placed', callSid: CALL_SID });
    expect(scheduler.isActive()).toBe(true);
    const r = await post('/twiml/outbound?loan=7', { CallSid: CALL_SID, From: TRIAL_FROM, To: '+91 98000 00000' });
    expect(r.status).toBe(200);
    expect(r.body).toContain('<Gather input="speech"');
    expect(r.body).toContain('language="en-IN"');
    expect(r.body).toContain(`<Say voice="${TRIAL_VOICE}" language="en-IN">`);
    expect(r.body).not.toContain('language="en-US"');
    expect(lines.some((l) => l.includes('trial: accepted an unsigned /twiml/outbound'))).toBe(true);
  });

  it('refuses an unsigned outbound webhook when no call is active', async () => {
    const { post } = await startServer({ trial: true });
    expect((await post('/twiml/outbound?loan=7', { CallSid: CALL_SID, From: TRIAL_FROM, To: BORROWER })).status).toBe(403);
  });

  it('refuses an unsigned outbound webhook to another number', async () => {
    const { scheduler, post } = await startServer({ trial: true });
    await scheduler.request({ loanId: '7', roundId: null, reason: 'manual' });
    const r = await post('/twiml/outbound?loan=7', { CallSid: CALL_SID, From: TRIAL_FROM, To: '+15550009999' });
    expect(r.status).toBe(403);
    expect(r.body).toBe('{"error":"invalid_signature"}');
    expect((await post('/twiml/outbound?loan=7', { CallSid: CALL_SID, From: TRIAL_FROM })).status).toBe(403);
  });

  it('unsigned /twiml/gather: 403 for an unknown CallSid, accepted for the live call', async () => {
    const { scheduler, post } = await startServer({ trial: true });
    expect((await post('/twiml/gather?loan=7&dir=outbound', { CallSid: CALL_SID, SpeechResult: 'how is my loan' })).status).toBe(403);
    await scheduler.request({ loanId: '7', roundId: null, reason: 'manual' });
    expect((await post('/twiml/outbound?loan=7', { CallSid: CALL_SID, From: TRIAL_FROM, To: BORROWER })).status).toBe(200);
    expect((await post('/twiml/gather?loan=7&dir=outbound', { CallSid: 'CA-someone-else', SpeechResult: 'land it' })).status).toBe(403);
    const turn = await post('/twiml/gather?loan=7&dir=outbound', { CallSid: CALL_SID, SpeechResult: 'how is my loan' });
    expect(turn.status).toBe(200);
    expect(turn.body).toContain('Your health factor is 1.03');
    expect(turn.body).toContain('language="en-IN"');
  });

  it('a signed webhook still works on a trial', async () => {
    const { post } = await startServer({ trial: true });
    const r = await post('/twiml/outbound?loan=7', { CallSid: CALL_SID, From: TRIAL_FROM, To: '+15550009999' }, true);
    expect(r.status).toBe(200);
  });
});

describe('server with trial=false or Twilio disabled', () => {
  it('trial=false: unsigned requests get 403 even for the live call', async () => {
    const { scheduler, post } = await startServer({ trial: false });
    await scheduler.request({ loanId: '7', roundId: null, reason: 'manual' });
    expect((await post('/twiml/outbound?loan=7', { CallSid: CALL_SID, From: TRIAL_FROM, To: BORROWER })).status).toBe(403);
    expect((await post('/twiml/outbound?loan=7', { CallSid: CALL_SID, From: TRIAL_FROM, To: BORROWER }, true)).status).toBe(200);
    expect((await post('/twiml/gather?loan=7&dir=outbound', { CallSid: CALL_SID, SpeechResult: 'land it' })).status).toBe(403);
    expect((await post('/twiml/inbound', { CallSid: 'CA-in', From: BORROWER })).status).toBe(403);
  });

  it('twilioEnabled=false: every /twiml/* and /twilio/* route answers 404', async () => {
    const { scheduler, post } = await startServer({ trial: true, twilioEnabled: false });
    await scheduler.request({ loanId: '7', roundId: null, reason: 'manual' });
    for (const path of ['/twiml/outbound?loan=7', '/twiml/inbound', '/twiml/gather?loan=7', '/twilio/status?loan=7', '/twilio/recording?loan=7']) {
      const r = await post(path, { CallSid: CALL_SID, From: BORROWER, To: BORROWER }, true);
      expect(r.status, path).toBe(404);
      expect(JSON.parse(r.body)).toEqual({ error: 'not_found' });
    }
  });
});
