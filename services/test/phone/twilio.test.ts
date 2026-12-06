/**
 * Task 19.3: Twilio signature validation, TwiML and phone config (Requirement 27.3, 27.11,
 * 27.15, 27.19). Signatures are cross-checked against the official `twilio` package.
 * No network and no real calls.
 */
import fc from 'fast-check';
import twilio from 'twilio';
import { describe, expect, it } from 'vitest';
import { loadPhoneConfig, maskPhone, normaliseE164, parseAgentNames } from '../../src/phone/config.js';
import { isValidTwilioSignature, parseForm, twilioSignature } from '../../src/phone/twilioSignature.js';
import { NOT_YOUR_LINE, relayTwiml, sayAndHangUp, xmlEscape } from '../../src/phone/twiml.js';

const TOKEN = '12345678901234567890123456789012';

describe('X-Twilio-Signature', () => {
  it('matches the official twilio package for webhook POSTs with params', () => {
    const url = 'https://abc.trycloudflare.com/twiml/outbound?loan=7';
    const params = { CallSid: 'CA1234567890ABCDE', From: '+15005550006', To: '+919876543210', AccountSid: 'AC123' };
    const sig = twilio.getExpectedTwilioSignature(TOKEN, url, params);
    expect(twilioSignature(TOKEN, url, params)).toBe(sig);
    expect(isValidTwilioSignature(TOKEN, sig, url, params)).toBe(true);
    expect(twilio.validateRequest(TOKEN, sig, url, params)).toBe(true);
  });

  it('matches the twilio package for any params and URL (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,15}$/), fc.string({ maxLength: 40 }), { maxKeys: 8 }),
        fc.stringMatching(/^\/[a-z/]{0,20}$/),
        (params, path) => {
          const url = `https://x.trycloudflare.com${path}`;
          expect(twilioSignature(TOKEN, url, params)).toBe(twilio.getExpectedTwilioSignature(TOKEN, url, params));
        },
      ),
    );
  });

  it('validates the WebSocket handshake over the wss URL with no params', () => {
    const url = 'wss://abc.trycloudflare.com/relay';
    const sig = twilio.getExpectedTwilioSignature(TOKEN, url, {});
    expect(isValidTwilioSignature(TOKEN, sig, url)).toBe(true);
  });

  it('rejects a missing, empty, wrong or tampered signature, and a wrong token', () => {
    const url = 'https://abc.trycloudflare.com/twiml/inbound';
    const params = { From: '+919876543210', CallSid: 'CA1' };
    const sig = twilioSignature(TOKEN, url, params);
    expect(isValidTwilioSignature(TOKEN, null, url, params)).toBe(false);
    expect(isValidTwilioSignature(TOKEN, '', url, params)).toBe(false);
    expect(isValidTwilioSignature(TOKEN, 'AAAA', url, params)).toBe(false);
    expect(isValidTwilioSignature(TOKEN, sig, url, { ...params, From: '+15550000000' })).toBe(false);
    expect(isValidTwilioSignature(TOKEN, sig, `${url}?x=1`, params)).toBe(false);
    expect(isValidTwilioSignature('other-token', sig, url, params)).toBe(false);
    expect(isValidTwilioSignature('', sig, url, params)).toBe(false);
  });

  it('accepts the explicit :443 variant like the twilio validator', () => {
    const sig = twilioSignature(TOKEN, 'https://abc.trycloudflare.com:443/twiml/inbound', {});
    expect(isValidTwilioSignature(TOKEN, sig, 'https://abc.trycloudflare.com/twiml/inbound')).toBe(true);
  });

  it('parses form bodies, including repeated keys', () => {
    expect(parseForm('A=1&B=two%20words&A=3')).toEqual({ A: ['1', '3'], B: 'two words' });
  });
});

describe('TwiML', () => {
  it('connects the call to ConversationRelay with the loan id and direction as parameters', () => {
    const xml = relayTwiml({ relayUrl: 'wss://abc.trycloudflare.com/relay', loanId: '7', direction: 'outbound' });
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay url="wss://abc.trycloudflare.com/relay" welcomeGreeting="Soft Landing calling, on Hedera testnet." welcomeGreetingInterruptible="none" language="en-US" interruptible="speech" hints="land it,top up,confirm,cancel,tBTC,health factor,rescue,accept the best rescue,Soft Landing"><Parameter name="loanId" value="7"/><Parameter name="direction" value="outbound"/></ConversationRelay></Connect></Response>',
    );
  });

  it('has the same structure as the twilio package TwiML builder', () => {
    const vr = new twilio.twiml.VoiceResponse();
    const relay = vr.connect().conversationRelay({ url: 'wss://h/relay', welcomeGreeting: 'Hi' });
    relay.parameter({ name: 'loanId', value: '7' });
    const sdk = vr.toString();
    const ours = relayTwiml({ relayUrl: 'wss://h/relay', loanId: '7', direction: 'inbound', greeting: 'Hi' });
    const tags = (x: string) => [...x.matchAll(/<\/?([A-Za-z]+)/g)].map((m) => m[1]);
    expect(tags(ours).filter((t) => t !== 'Parameter')).toEqual(tags(sdk).filter((t) => t !== 'Parameter'));
    expect(sdk).toContain('<Parameter name="loanId" value="7"/>');
    expect(ours).toContain('<Parameter name="loanId" value="7"/>');
  });

  it('escapes every attribute value', () => {
    const xml = relayTwiml({ relayUrl: 'wss://h/relay?a=1&b="2"', loanId: '<7>', direction: 'outbound', voice: "en-US-Journey-O'" });
    expect(xml).toContain('url="wss://h/relay?a=1&amp;b=&quot;2&quot;"');
    expect(xml).toContain('value="&lt;7&gt;"');
    expect(xml).toContain('voice="en-US-Journey-O&apos;"');
    expect(xmlEscape('a&b')).toBe('a&amp;b');
  });

  it('refuses other callers with a spoken line and a hang-up, and no loan data', () => {
    const xml = sayAndHangUp(NOT_YOUR_LINE);
    expect(xml).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Say>This line only serves the registered borrower. Goodbye.</Say><Hangup/></Response>');
  });
});

describe('phone config', () => {
  const good = {
    TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
    TWILIO_AUTH_TOKEN: TOKEN,
    TWILIO_PHONE_NUMBER: '+1 555 010 0000',
    BORROWER_PHONE_NUMBER: '+91 98765-43210',
    PHONE_PUBLIC_URL: 'https://abc.trycloudflare.com/',
    PHONE_AGENT_PRIVATE_KEY: `0x${'1'.repeat(64)}`,
    NEXT_PUBLIC_POOL_ADDRESS: `0x${'2'.repeat(40)}`,
    NEXT_PUBLIC_FEED_ADDRESS: `0x${'3'.repeat(40)}`,
  };

  it('loads a complete trial setup and derives the wss relay URL', () => {
    const r = loadPhoneConfig(good);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.publicUrl).toBe('https://abc.trycloudflare.com');
    expect(r.config.relayUrl).toBe('wss://abc.trycloudflare.com/relay');
    expect(r.config.twilio.borrower).toBe('+919876543210');
    expect(r.config.mode).toBe('gather');
    expect(r.config.twilio.record).toBe(false);
    const relay = loadPhoneConfig({ ...good, PHONE_MODE: 'relay' });
    expect(relay.ok && relay.config.twilio.record).toBe(true);
    expect(loadPhoneConfig({ ...good, PHONE_MODE: 'stream' }).ok).toBe(false);
    expect(r.config.maxCallsPerHour).toBe(6);
    expect(r.config.chain.rpcUrl).toBe('https://testnet.hashio.io/api');
    expect(r.config.llm.geminiPriceIn).toBe(0);
  });

  it('names every missing or malformed variable', () => {
    const r = loadPhoneConfig({ ...good, TWILIO_ACCOUNT_SID: 'nope', PHONE_PUBLIC_URL: 'http://abc', BORROWER_PHONE_NUMBER: '' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join('\n')).toMatch(/TWILIO_ACCOUNT_SID is malformed/);
    expect(r.errors.join('\n')).toMatch(/PHONE_PUBLIC_URL must start with https/);
    expect(r.errors.join('\n')).toMatch(/BORROWER_PHONE_NUMBER is missing/);
  });

  it('refuses a non-testnet RPC relay', () => {
    const r = loadPhoneConfig({ ...good, HEDERA_RPC_URL: 'https://mainnet.hashio.io/api' });
    expect(r.ok).toBe(false);
  });

  it('masks numbers to the last 4 digits and normalises E.164', () => {
    expect(maskPhone('+919876543210')).toBe('ending 3210');
    expect(maskPhone(null)).toBe('unknown number');
    expect(normaliseE164('+91 98765-43210')).toBe('+919876543210');
  });

  it('parses rescuer display names and ignores bad entries', () => {
    const m = parseAgentNames(`0x${'a'.repeat(40)}=Undercutter, bad=entry, 0x${'b'.repeat(40)}=<script>`);
    expect([...m]).toEqual([[`0x${'a'.repeat(40)}`, 'Undercutter']]);
  });
});
