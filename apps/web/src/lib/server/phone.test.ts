/**
 * Task 19.9 (Requirement 27.1): Judge_Mode phone loans and the crash-to-phone trigger.
 * The phone service is a fake fetch; no call is placed.
 */
import { WAD } from '@soft-landing/core';
import { describe, expect, it } from 'vitest';
import { createJudgeHandler, type JudgeChain, type JudgeLoanState, type TxRef } from './judge/handler';
import { JudgeLimiter } from './judge/limits';
import { notifyPhone, phoneLinkFromEnv, type PhoneLink } from './phone';

const PROJECT = '0x000000000000000000000000000000000000beef' as const;
const AGENT = '0x00000000000000000000000000000000000a6e17' as const;
const SESSION = { address: '0x00000000000000000000000000000000000000d1' as const, privateKey: `0x${'11'.repeat(32)}` as const };

function chain(loan: Partial<JudgeLoanState> = {}) {
  const opened: string[] = [];
  const funded: string[] = [];
  let n = 0;
  const tx = (label: string): TxRef => ({ label, hash: `0x${(++n).toString(16).padStart(64, '0')}` });
  let crash = false;
  const c: JudgeChain = {
    projectAddress: PROJECT,
    latestPrice: async () => 60_000n * WAD,
    crashActive: async () => crash,
    getLoan: async () => ({ borrower: PROJECT, collateral: WAD, debt: 36_923n * WAD, openRoundId: 0n, ...loan }),
    openLoan: async (t) => {
      opened.push(t.mandate.delegate);
      return { loanId: 42n, txs: [tx('Open loan')] };
    },
    fundDelegate: async (a) => {
      funded.push(a);
      return tx('Fund delegate');
    },
    setPrice: async () => tx('Reset'),
    startCrash: async () => {
      crash = true;
      return tx('Crash');
    },
  };
  return { c, opened, funded };
}

const post = (body: unknown) => new Request('http://localhost/api/judge', { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.1' }, body: JSON.stringify(body) });

function handler(c: JudgeChain, phone: PhoneLink | null) {
  return createJudgeHandler({
    chain: c,
    limiter: new JudgeLimiter({ dailyBudgetTinybar: 100n * 100_000_000n }),
    newDelegate: () => SESSION,
    phone,
  });
}

describe('phone loans in Judge_Mode', () => {
  it('names the Phone_Agent as Agent_Delegate and returns no private key', async () => {
    const { c, opened, funded } = chain();
    const res = await handler(c, { agentAddress: AGENT, notify: null })(post({ action: 'create', phone: true }));
    const body = (await res.json()) as { delegate: { address: string; privateKey: string | null }; phoneAgent: boolean };
    expect(res.status).toBe(200);
    expect(body.delegate).toEqual({ address: AGENT, privateKey: null });
    expect(body.phoneAgent).toBe(true);
    expect(opened).toEqual([AGENT]);
    expect(funded).toEqual([AGENT]);
  });

  it('declines a phone loan when the deployment has no Phone_Agent', async () => {
    const res = await handler(chain().c, null)(post({ action: 'create', phone: true }));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe('phone_not_configured');
  });

  it('a normal loan still gets a fresh session delegate', async () => {
    const { c, opened } = chain();
    const body = (await (await handler(c, { agentAddress: AGENT, notify: null })(post({ action: 'create' }))).json()) as { delegate: unknown };
    expect(body.delegate).toEqual(SESSION);
    expect(opened).toEqual([SESSION.address]);
  });

  it('crashing a phone loan rings the phone through the trigger', async () => {
    const notified: string[] = [];
    const { c } = chain({ delegate: AGENT });
    const res = await handler(c, { agentAddress: AGENT, notify: async (id) => (notified.push(id), { status: 'placed' }) })(post({ action: 'crash', loanId: '42' }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { phone: unknown }).phone).toEqual({ status: 'placed' });
    expect(notified).toEqual(['42']);
  });

  it('crashing a browser-session loan never rings the phone', async () => {
    const notified: string[] = [];
    const { c } = chain({ delegate: SESSION.address });
    const res = await handler(c, { agentAddress: AGENT, notify: async (id) => (notified.push(id), { status: 'placed' }) })(post({ action: 'crash', loanId: '42' }));
    expect(((await res.json()) as { phone?: unknown }).phone).toBeUndefined();
    expect(notified).toEqual([]);
  });
});

describe('phone link config and trigger', () => {
  it('needs a valid address; the trigger needs an https URL and a 16+ character secret', () => {
    expect(phoneLinkFromEnv({ PHONE_AGENT_ADDRESS: 'nope' })).toBeNull();
    expect(phoneLinkFromEnv({ PHONE_AGENT_ADDRESS: AGENT })).toEqual({ agentAddress: AGENT, notify: null });
    const full = phoneLinkFromEnv({ PHONE_AGENT_ADDRESS: AGENT, PHONE_PUBLIC_URL: 'https://x.trycloudflare.com/', PHONE_TRIGGER_SECRET: 'x'.repeat(16) });
    expect(full?.notify).toBeTypeOf('function');
    expect(phoneLinkFromEnv({ PHONE_AGENT_ADDRESS: AGENT, PHONE_PUBLIC_URL: 'http://x', PHONE_TRIGGER_SECRET: 'x'.repeat(16) })?.notify).toBeNull();
  });

  it('POSTs /trigger with the bearer secret and reports the scheduler result', async () => {
    const seen: { url: string; auth: string; body: string }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      seen.push({ url, auth: (init.headers as Record<string, string>).authorization!, body: String(init.body) });
      return new Response(JSON.stringify({ status: 'skipped', reason: 'call_active' }), { status: 202 });
    }) as unknown as typeof fetch;
    expect(await notifyPhone('https://x.trycloudflare.com', 's'.repeat(20), '42', f)).toEqual({ status: 'skipped', reason: 'call_active' });
    expect(seen[0]).toEqual({ url: 'https://x.trycloudflare.com/trigger', auth: `Bearer ${'s'.repeat(20)}`, body: '{"loanId":"42","reason":"crash"}' });
  });

  it('a dead tunnel never breaks the crash: it reports unreachable', async () => {
    const f = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    expect(await notifyPhone('https://x', 's', '1', f)).toEqual({ status: 'unreachable', reason: 'network' });
  });
});
