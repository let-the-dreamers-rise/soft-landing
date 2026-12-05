import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import type { FacilitatorClient } from '@x402/core/server';
import type { PaymentPayload, PaymentRequired, SettleResponse, SupportedResponse, VerifyResponse } from '@x402/core/types';
import { createQuoteApi } from './quoteApi.js';
import type { QuoteApi, QuoteResponse } from './quoteApi.js';
import { MemoryLedgerSink, classifyRevenue } from './ledger.js';
import { parseQuoteAgents } from './config.js';
import { clampFee, defaultQuoteStrategy } from './strategy.js';
import type { PoolView, QuoteAgent } from './types.js';

const WAD = 10n ** 18n;
const NETWORK = 'hedera:testnet' as const;

const AGENT: QuoteAgent = {
  name: 'steady',
  account: '0.0.7001',
  feeBounds: { minBps: 150, maxBps: 400 },
  priceTinybars: 10_000_000n,
};

const BUILDER = '0.0.1111';
const VISITOR = '0.0.9999';

/** In-memory facilitator: counts every call so tests can prove that nothing was verified or settled. */
class FakeFacilitator implements FacilitatorClient {
  verifyCalls = 0;
  settleCalls = 0;
  /** Payer reported for the next payment. */
  payer = VISITOR;
  acceptPayments = true;
  settleOk = true;

  async verify(payload: PaymentPayload): Promise<VerifyResponse> {
    this.verifyCalls++;
    const ok = this.acceptPayments && typeof payload.payload['transaction'] === 'string';
    return ok ? { isValid: true, payer: this.payer } : { isValid: false, invalidReason: 'invalid_payment' };
  }
  async settle(payload: PaymentPayload): Promise<SettleResponse> {
    this.settleCalls++;
    if (!this.settleOk) return { success: false, errorReason: 'settle_failed', transaction: '', network: NETWORK };
    return {
      success: true,
      payer: this.payer,
      transaction: `0.0.5001@1700000000.${String(this.settleCalls).padStart(9, '0')}`,
      network: NETWORK,
      amount: payload.accepted.amount,
    };
  }
  async getSupported(): Promise<SupportedResponse> {
    return {
      kinds: [{ x402Version: 2, scheme: 'exact', network: NETWORK, extra: { feePayer: '0.0.5001' } }],
      extensions: [],
      signers: { 'hedera:*': ['0.0.5001'] },
    };
  }
}

function fakePool(over: Partial<PoolView> & { open?: Set<bigint>; missing?: Set<bigint> } = {}): PoolView & { reads: number } {
  const open = over.open ?? new Set<bigint>();
  const missing = over.missing ?? new Set<bigint>();
  const pool = {
    reads: 0,
    loanExists: async (id: bigint) => {
      pool.reads++;
      return !missing.has(id);
    },
    hasOpenRound: async (id: bigint) => open.has(id),
    healthFactor: async () => (110n * WAD) / 100n,
    repayQuote: async (_id: bigint, fee: number) => 1_000n * WAD + BigInt(fee),
    ...over,
  };
  return pool as PoolView & { reads: number };
}

async function setup(opts: { pool?: PoolView; fac?: FakeFacilitator; strategy?: Parameters<typeof createQuoteApi>[0]['strategy'] } = {}) {
  const fac = opts.fac ?? new FakeFacilitator();
  const ledger = new MemoryLedgerSink();
  const api = await createQuoteApi({
    agents: [AGENT],
    pool: opts.pool ?? fakePool(),
    facilitator: fac,
    projectAccounts: [BUILDER, '0.0.7001'],
    ledger,
    ...(opts.strategy ? { strategy: opts.strategy } : {}),
    now: () => 1_700_000_000_000,
  });
  return { api, fac, ledger };
}

function call(api: QuoteApi, loanId: string, headers: Record<string, string> = {}, path = '/agents/steady/quote'): Promise<QuoteResponse> {
  return api.handle({
    method: 'GET',
    path,
    headers,
    query: { loanId },
    url: `http://localhost:8402${path}?loanId=${loanId}`,
  });
}

/** Builds a payment header from the 402 response, the way an x402 client does. */
function payFrom(res: QuoteResponse, extra: Record<string, unknown> = { transaction: 'AAEC' }): Record<string, string> {
  const required: PaymentRequired = decodePaymentRequiredHeader(res.headers['PAYMENT-REQUIRED'] ?? res.headers['payment-required'] ?? '');
  const accepted = required.accepts[0]!;
  const payload: PaymentPayload = { x402Version: required.x402Version, resource: required.resource, accepted, payload: extra };
  return { 'payment-signature': encodePaymentSignatureHeader(payload) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Rescue_Quote_API: payment is required', () => {
  it('answers 402 with the payment requirements and no quote when no payment is sent', async () => {
    const { api, fac, ledger } = await setup();
    const res = await call(api, '1');
    expect(res.status).toBe(402);
    const header = res.headers['PAYMENT-REQUIRED'] ?? res.headers['payment-required'];
    expect(header).toBeTruthy();
    const required: PaymentRequired = decodePaymentRequiredHeader(header!);
    expect(required.accepts[0]).toMatchObject({
      scheme: 'exact',
      network: NETWORK,
      asset: '0.0.0',
      amount: '10000000',
      payTo: AGENT.account,
    });
    expect(JSON.stringify(res.body)).not.toContain('feeBps');
    expect(fac.settleCalls).toBe(0);
    expect(ledger.entries).toHaveLength(0);
  });

  it('returns no quote when the facilitator rejects the payment', async () => {
    const { api, fac, ledger } = await setup();
    const first = await call(api, '1');
    fac.acceptPayments = false;
    const res = await call(api, '1', payFrom(first));
    expect(res.status).toBe(402);
    expect(JSON.stringify(res.body)).not.toContain('feeBps');
    expect(fac.settleCalls).toBe(0);
    expect(ledger.entries).toHaveLength(0);
  });

  it('returns no quote when settlement fails, and posts nothing to the ledger', async () => {
    const { api, fac, ledger } = await setup();
    const first = await call(api, '1');
    fac.settleOk = false;
    const res = await call(api, '1', payFrom(first));
    expect(res.status).not.toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('feeBps');
    expect(fac.settleCalls).toBe(1);
    expect(ledger.entries).toHaveLength(0);
  });

  it('returns the quote after a settled payment, within 5 s, and posts the sale to the ledger', async () => {
    const { api, fac, ledger } = await setup();
    const first = await call(api, '7');
    const t0 = Date.now();
    const res = await call(api, '7', payFrom(first));
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(res.status).toBe(200);
    const q = res.body as Record<string, unknown>;
    expect(q).toMatchObject({ agent: 'steady', agentAccount: '0.0.7001', loanId: '7', indicative: true });
    expect(q['feeBps']).toBeGreaterThanOrEqual(150);
    expect(q['feeBps']).toBeLessThanOrEqual(400);
    expect(fac.settleCalls).toBe(1);
    expect(ledger.entries).toEqual([
      expect.objectContaining({
        agent: '0.0.7001',
        action: 'rescue_quote_sale',
        revenue: '10000000',
        payer: VISITOR,
        flag: 'external',
        loanId: '7',
      }),
    ]);
    expect(ledger.entries[0]!.txRef).toMatch(/^0\.0\.5001@/);
  });

  it('flags a payment from a Project_Account as builder_funded', async () => {
    const fac = new FakeFacilitator();
    fac.payer = BUILDER;
    const { api, ledger } = await setup({ fac });
    const first = await call(api, '1');
    await call(api, '1', payFrom(first));
    expect(ledger.entries[0]!.flag).toBe('builder_funded');
  });

  it('does not settle when the quote cannot be computed within 4 s, and returns no quote', async () => {
    vi.useFakeTimers();
    const { api, fac, ledger } = await setup({ strategy: () => new Promise<number>(() => {}) });
    const firstP = call(api, '1');
    await vi.advanceTimersByTimeAsync(10);
    const first = await firstP;
    const resP = call(api, '1', payFrom(first));
    await vi.advanceTimersByTimeAsync(4_500);
    const res = await resP;
    expect(res.status).toBe(503);
    expect(fac.settleCalls).toBe(0);
    expect(ledger.entries).toHaveLength(0);
  });
});

describe('Rescue_Quote_API: open rounds are declined before any payment request', () => {
  it('answers 409 with no payment requirements for a Loan with an open round', async () => {
    const { api, fac, ledger } = await setup({ pool: fakePool({ open: new Set([3n]) }) });
    const res = await call(api, '3');
    expect(res.status).toBe(409);
    expect(res.headers['PAYMENT-REQUIRED'] ?? res.headers['payment-required']).toBeUndefined();
    expect(res.body).toMatchObject({ error: 'round_open' });
    expect(fac.verifyCalls).toBe(0);
    expect(fac.settleCalls).toBe(0);
    expect(ledger.entries).toHaveLength(0);
  });

  it('answers 409 even when the caller already attached a payment, and never verifies or settles it', async () => {
    const pool = fakePool({ open: new Set<bigint>() });
    const { api, fac } = await setup({ pool });
    const first = await call(api, '3');
    const header = payFrom(first);
    (pool as PoolView).hasOpenRound = async () => true;
    const res = await call(api, '3', header);
    expect(res.status).toBe(409);
    expect(fac.verifyCalls).toBe(0);
    expect(fac.settleCalls).toBe(0);
  });

  it('does not settle when a round opens between payment verification and settlement', async () => {
    let calls = 0;
    const pool = fakePool({ hasOpenRound: async () => ++calls > 1 });
    const { api, fac, ledger } = await setup({ pool });
    const first = await call(api, '5'); // call 1: closed, 402
    calls = 1; // the next request passes its first check, then sees the round open
    const res = await call(api, '5', payFrom(first));
    expect(res.status).toBe(409);
    expect(fac.settleCalls).toBe(0);
    expect(ledger.entries).toHaveLength(0);
  });

  it('fails closed with 503 and requests no payment when the pool cannot be read', async () => {
    const pool = fakePool({
      hasOpenRound: async () => {
        throw new Error('rpc down');
      },
    });
    const { api, fac } = await setup({ pool });
    const res = await call(api, '1');
    expect(res.status).toBe(503);
    expect(res.headers['PAYMENT-REQUIRED'] ?? res.headers['payment-required']).toBeUndefined();
    expect(fac.verifyCalls).toBe(0);
  });

  it('property: every Loan with an open round is declined with 409 and nothing is verified or settled', async () => {
    const { api, fac, ledger } = await setup({
      pool: fakePool({ hasOpenRound: async (id) => id % 2n === 1n }),
    });
    const seed = await call(api, '2'); // even id: closed, gives a valid 402 to build payments from
    const header = payFrom(seed);
    const before = { v: fac.verifyCalls, s: fac.settleCalls };
    await fc.assert(
      fc.asyncProperty(fc.bigInt({ min: 0n, max: 10n ** 12n }).map((n) => n * 2n + 1n), fc.boolean(), async (id, withPayment) => {
        const res = await call(api, id.toString(), withPayment ? header : {});
        expect(res.status).toBe(409);
        expect(res.headers['PAYMENT-REQUIRED'] ?? res.headers['payment-required']).toBeUndefined();
      }),
      { numRuns: 60 },
    );
    expect(fac.verifyCalls).toBe(before.v);
    expect(fac.settleCalls).toBe(before.s);
    expect(ledger.entries).toHaveLength(0);
  });
});

describe('Rescue_Quote_API: input handling', () => {
  it('rejects bad loan ids, unknown agents, unknown loans and non-GET without asking for payment', async () => {
    const { api, fac } = await setup({ pool: fakePool({ missing: new Set([99n]) }) });
    expect((await call(api, 'abc')).status).toBe(400);
    expect((await call(api, '-1')).status).toBe(400);
    expect((await call(api, '99')).status).toBe(404);
    expect((await call(api, '1', {}, '/agents/nobody/quote')).status).toBe(404);
    const post = await api.handle({ method: 'POST', path: '/agents/steady/quote', headers: {}, query: { loanId: '1' }, url: 'http://x/agents/steady/quote' });
    expect(post.status).toBe(405);
    expect(fac.verifyCalls).toBe(0);
  });

  it('refuses to start with an agent that has no own Hedera account', async () => {
    await expect(
      createQuoteApi({
        agents: [{ ...AGENT, account: 'not-an-account' }],
        pool: fakePool(),
        facilitator: new FakeFacilitator(),
        projectAccounts: [],
        ledger: new MemoryLedgerSink(),
      }),
    ).rejects.toThrow(/own Hedera account/);
  });

  it('lists agents, endpoints and prices', async () => {
    const { api } = await setup();
    expect(api.directory()).toEqual([
      expect.objectContaining({ agent: 'steady', account: '0.0.7001', priceTinybars: '10000000' }),
    ]);
  });
});

describe('ledger flag matches the Project_Account list', () => {
  const idArb = fc.tuple(fc.nat(9), fc.nat(99), fc.nat(9999)).map(([a, b, c]) => `${a}.${b}.${c + 1}`);

  it('property: a payer is builder_funded exactly when it is on the list', () => {
    fc.assert(
      fc.property(fc.array(idArb, { maxLength: 8 }), idArb, (list, payer) => {
        expect(classifyRevenue(payer, list)).toBe(list.includes(payer) ? 'builder_funded' : 'external');
      }),
    );
  });

  it('property: a payment through the API is flagged by the list, for any payer', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(idArb, { maxLength: 6 }), idArb, async (list, payer) => {
        const fac = new FakeFacilitator();
        fac.payer = payer;
        const ledger = new MemoryLedgerSink();
        const api = await createQuoteApi({ agents: [AGENT], pool: fakePool(), facilitator: fac, projectAccounts: list, ledger });
        const first = await call(api, '1');
        const res = await call(api, '1', payFrom(first));
        expect(res.status).toBe(200);
        expect(ledger.entries[0]!.flag).toBe(list.includes(payer) ? 'builder_funded' : 'external');
        expect(ledger.entries[0]!.payer).toBe(payer);
      }),
      { numRuns: 25 },
    );
  });

  it('never counts a missing or malformed payer as external', () => {
    expect(classifyRevenue(undefined, [])).toBe('builder_funded');
    expect(classifyRevenue('', [])).toBe('builder_funded');
    expect(classifyRevenue('someone', [])).toBe('builder_funded');
    expect(classifyRevenue('0xAbCdEf0123456789aBcDef0123456789AbCdEf01', ['0xabcdef0123456789abcdef0123456789abcdef01'])).toBe('builder_funded');
  });
});

describe('quote strategy and config', () => {
  it('keeps every fee inside the Fee_Bounds for any Health_Factor and any strategy output', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 5n * WAD }), (hf) => {
        const fee = clampFee(defaultQuoteStrategy({ agent: AGENT, loanId: 1n, healthFactorWad: hf }) as number, AGENT.feeBounds);
        expect(fee).toBeGreaterThanOrEqual(150);
        expect(fee).toBeLessThanOrEqual(400);
      }),
    );
    for (const bad of [NaN, Infinity, -Infinity, -5, 1e9]) {
      const f = clampFee(bad, AGENT.feeBounds);
      expect(f).toBeGreaterThanOrEqual(150);
      expect(f).toBeLessThanOrEqual(400);
    }
  });

  it('asks a higher fee when the Loan is closer to liquidation', () => {
    const at = (hf: bigint) => defaultQuoteStrategy({ agent: AGENT, loanId: 1n, healthFactorWad: hf }) as number;
    expect(at((101n * WAD) / 100n)).toBeGreaterThan(at((115n * WAD) / 100n));
    expect(at(2n * WAD)).toBe(150);
    expect(at(WAD)).toBe(400);
  });

  it('parses QUOTE_AGENTS', () => {
    expect(parseQuoteAgents('steady:0.0.7001:150:400,hunter:0.0.7002:100:600:20000000')).toEqual([
      { name: 'steady', account: '0.0.7001', feeBounds: { minBps: 150, maxBps: 400 }, priceTinybars: 10_000_000n },
      { name: 'hunter', account: '0.0.7002', feeBounds: { minBps: 100, maxBps: 600 }, priceTinybars: 20_000_000n },
    ]);
    expect(parseQuoteAgents('')).toEqual([]);
    expect(() => parseQuoteAgents('bad')).toThrow();
  });
});
