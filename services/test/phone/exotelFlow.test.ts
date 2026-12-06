/**
 * Exotel flow fallback (AgentStream refused): Calls/connect to the App Bazaar flow, then the
 * Gather applet's dynamic URL and the Passthru applet drive DTMF turns through the real server.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exotelFlowKey } from '../../src/phone/providers/routes.js';
import { startPhoneService, type PhoneService } from '../../src/phone/run.js';
import { scriptedStt, simulatedChain, toneTts } from '../../src/phone/sim.js';
import { templateBrain } from './helpers.js';

const ENV = {
  MY_PHONE: '+919876543210',
  PHONE_PUBLIC_URL: 'https://sim.example.com',
  PHONE_AGENT_PRIVATE_KEY: `0x${'4'.repeat(64)}`,
  PHONE_LOAN_ID: '7',
  PHONE_PROVIDER: 'exotel',
  EXOTEL_API_KEY: 'key',
  EXOTEL_API_TOKEN: 'token-for-tests',
  EXOTEL_SID: 'acct',
  EXOTEL_CALLER_ID: '08000000000',
  EXOTEL_FLOW_APP_ID: '4242',
  OPERATOR_ID: '',
  OPERATOR_KEY: '',
};

let svc: PhoneService | null = null;
let dir = '';
afterEach(async () => {
  await svc?.close();
  svc = null;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function setup() {
  dir = mkdtempSync(join(tmpdir(), 'sl-flow-'));
  const bodies: string[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    if (String(url).includes('/Calls/connect')) {
      const body = String(init?.body ?? '');
      bodies.push(body);
      // AgentStream is not enabled on this account; the flow is.
      if (new URLSearchParams(body).has('StreamUrl')) return new Response(JSON.stringify({ RestException: { Status: 403, Message: 'Stream is not enabled' } }), { status: 403 });
      return new Response(JSON.stringify({ Call: { Sid: 'flowsid0001' } }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  const chain = simulatedChain();
  svc = await startPhoneService({ env: ENV, fetchImpl, chain, brain: templateBrain(), stt: scriptedStt([]), tts: toneTts(), submitCall: null, transcriptDir: dir, discoverLoan: false, log: () => {} });
  const port = await svc.listen(0);
  const key = exotelFlowKey(ENV.EXOTEL_API_TOKEN);
  const get = (path: string, q: Record<string, string>) => fetch(`http://127.0.0.1:${port}${path}?${new URLSearchParams({ k: key, ...q })}`);
  return { chain, bodies, get, port, key };
}

describe('Exotel flow mode (DTMF turns)', () => {
  it('falls back to the flow, then 1/3/9/* run the same conversation and land the rescue on confirm', async () => {
    const { chain, bodies, get } = await setup();
    const placed = await svc!.call();
    expect(placed).toEqual({ status: 'placed', callSid: 'flowsid0001' });
    expect(bodies).toHaveLength(2);
    expect(new URLSearchParams(bodies[1]!).get('Url')).toBe('http://my.exotel.com/acct/exoml/start_voice/4242');

    const g1 = await get('/exotel/gather', { CallSid: 'flowsid0001', CallFrom: '09876543210' });
    expect(g1.status).toBe(200);
    const c1 = (await g1.json()) as { gather_prompt: { text: string }; max_input_digits: number; finish_on_key: string };
    expect(c1.gather_prompt.text).toMatch(/about to be liquidated/);
    expect(c1.gather_prompt.text).toMatch(/Press 1 for your loan/);
    expect(c1.gather_prompt.text).toContain('Press 3 to land it');
    expect(c1.max_input_digits).toBe(1);

    // Exotel wraps digits in double quotes.
    expect((await get('/exotel/passthru', { CallSid: 'flowsid0001', digits: '"3"' })).status).toBe(200);
    const c2 = (await (await get('/exotel/gather', { CallSid: 'flowsid0001' })).json()) as { gather_prompt: { text: string } };
    expect(c2.gather_prompt.text).toMatch(/accept the rescue\. Press 9 to confirm\./);
    expect(c2.gather_prompt.text).toMatch(/confirm/i);
    expect(chain.executed).toHaveLength(0);

    expect((await get('/exotel/passthru', { CallSid: 'flowsid0001', digits: '"9"' })).status).toBe(200);
    const c3 = (await (await get('/exotel/gather', { CallSid: 'flowsid0001' })).json()) as { gather_prompt: { text: string } };
    expect(chain.executed).toHaveLength(1);
    expect(c3.gather_prompt.text).toMatch(/hash ends in a b 1 2/);

    // Star: goodbye is spoken by one last Gather, then Passthru answers 302 (the Hangup branch).
    expect((await get('/exotel/passthru', { CallSid: 'flowsid0001', digits: '"*"' })).status).toBe(200);
    const bye = (await (await get('/exotel/gather', { CallSid: 'flowsid0001' })).json()) as { gather_prompt: { text: string }; repeat_menu: number };
    expect(bye.gather_prompt.text).toMatch(/Goodbye/);
    expect(bye.repeat_menu).toBe(0);
    const end = await get('/exotel/passthru', { CallSid: 'flowsid0001', digits: '' });
    expect(end.status).toBe(302);
  }, 30_000);

  it('5 then an amount tops up through the read-back', async () => {
    const { chain, get } = await setup();
    await svc!.call();
    await get('/exotel/gather', { CallSid: 'flowsid0001' });
    await get('/exotel/passthru', { CallSid: 'flowsid0001', digits: '"5"' });
    const ask = (await (await get('/exotel/gather', { CallSid: 'flowsid0001' })).json()) as { gather_prompt: { text: string }; max_input_digits: number };
    expect(ask.gather_prompt.text).toMatch(/how much/i);
    expect(ask.gather_prompt.text).toMatch(/thousandths/);
    expect(ask.max_input_digits).toBe(4);
    await get('/exotel/passthru', { CallSid: 'flowsid0001', digits: '"50"' });
    const read = (await (await get('/exotel/gather', { CallSid: 'flowsid0001' })).json()) as { gather_prompt: { text: string } };
    expect(read.gather_prompt.text).toMatch(/0\.05/);
    await get('/exotel/passthru', { CallSid: 'flowsid0001', digits: '"9"' });
    expect(chain.executed).toHaveLength(1);
    expect(chain.executed[0]!.type === 'execute' && chain.executed[0]!.intent.type).toBe('add_collateral');
  }, 30_000);

  it('refuses a wrong key and an unknown CallSid', async () => {
    const { get, port } = await setup();
    const wrong = await fetch(`http://127.0.0.1:${port}/exotel/gather?k=nope&CallSid=flowsid0001`);
    expect(wrong.status).toBe(403);
    expect((await get('/exotel/gather', { CallSid: 'someone-else' })).status).toBe(404);
    expect((await get('/exotel/passthru', { CallSid: 'someone-else', digits: '"9"' })).status).toBe(302);
    const status = await fetch(`http://127.0.0.1:${port}/exotel/status?t=forged`, { method: 'POST', body: '{}' });
    expect(status.status).toBe(403);
  });
});
