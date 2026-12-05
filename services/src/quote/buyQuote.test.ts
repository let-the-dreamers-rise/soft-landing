import { describe, expect, it } from 'vitest';
import { x402Client } from '@x402/core/client';
import type { FacilitatorClient } from '@x402/core/server';
import type { PaymentRequirements, SchemeNetworkClient, SupportedResponse } from '@x402/core/types';
import { buyQuote, checkRequirements } from './buyQuote.js';
import { createQuoteApi } from './quoteApi.js';
import { MemoryLedgerSink } from './ledger.js';

const NETWORK = 'hedera:testnet' as const;

/** A scheme client that "signs" by echoing a fixed transaction; records what it was asked to pay. */
class FakeHederaClientScheme implements SchemeNetworkClient {
  readonly scheme = 'exact';
  asked: PaymentRequirements[] = [];
  async createPaymentPayload(x402Version: number, r: PaymentRequirements) {
    this.asked.push(r);
    return { x402Version, payload: { transaction: 'c2lnbmVk' } };
  }
}

const facilitator: FacilitatorClient = {
  verify: async () => ({ isValid: true, payer: '0.0.9999' }),
  settle: async (p) => ({ success: true, payer: '0.0.9999', transaction: '0.0.5001@1700000000.000000001', network: NETWORK, amount: p.accepted.amount }),
  getSupported: async (): Promise<SupportedResponse> => ({
    kinds: [{ x402Version: 2, scheme: 'exact', network: NETWORK, extra: { feePayer: '0.0.5001' } }],
    extensions: [],
    signers: {},
  }),
};

async function harness(open = false) {
  const ledger = new MemoryLedgerSink();
  const api = await createQuoteApi({
    agents: [{ name: 'steady', account: '0.0.7001', feeBounds: { minBps: 150, maxBps: 400 }, priceTinybars: 10_000_000n }],
    pool: { loanExists: async () => true, hasOpenRound: async () => open, healthFactor: async () => 10n ** 18n, repayQuote: async () => 5n },
    facilitator,
    projectAccounts: [],
    ledger,
  });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const res = await api.handle({ method: 'GET', path: url.pathname, headers, query: Object.fromEntries(url.searchParams), url: url.toString() });
    return new Response(JSON.stringify(res.body), { status: res.status, headers: res.headers });
  }) as typeof fetch;
  const scheme = new FakeHederaClientScheme();
  const client = new x402Client().register(NETWORK, scheme);
  return { fetchImpl, scheme, client, ledger };
}

const URL_1 = 'http://localhost:8402/agents/steady/quote?loanId=1';

describe('buy-quote example client', () => {
  it('pays the agent and gets a quote, end to end through the quote API', async () => {
    const { fetchImpl, scheme, client, ledger } = await harness();
    const r = await buyQuote({ url: URL_1, client, maxTinybars: 10_000_000n, expectPayTo: '0.0.7001', fetchImpl });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.quote).toMatchObject({ agent: 'steady', loanId: '1', feeBps: 400, repayAmount: '5' });
    expect(r.settlement?.transaction).toBe('0.0.5001@1700000000.000000001');
    expect(scheme.asked[0]).toMatchObject({ payTo: '0.0.7001', amount: '10000000', network: NETWORK });
    expect(ledger.entries[0]).toMatchObject({ payer: '0.0.9999', flag: 'external' });
  });

  it('never pays above its cap or to an unexpected account', async () => {
    const { fetchImpl, scheme, client } = await harness();
    const cheap = await buyQuote({ url: URL_1, client, maxTinybars: 1n, fetchImpl });
    expect(cheap).toMatchObject({ ok: false, status: 402 });
    const wrong = await buyQuote({ url: URL_1, client, maxTinybars: 10n ** 9n, expectPayTo: '0.0.1', fetchImpl });
    expect(wrong).toMatchObject({ ok: false, status: 402 });
    expect(scheme.asked).toHaveLength(0);
  });

  it('stops at 409 for a Loan with an open round and pays nothing', async () => {
    const { fetchImpl, scheme, client } = await harness(true);
    const r = await buyQuote({ url: URL_1, client, maxTinybars: 10n ** 9n, fetchImpl });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(scheme.asked).toHaveLength(0);
  });

  it('refuses mainnet and non-HBAR requirements', () => {
    const base: PaymentRequirements = { scheme: 'exact', network: NETWORK, asset: '0.0.0', amount: '1', payTo: '0.0.7', maxTimeoutSeconds: 60, extra: {} };
    expect(checkRequirements(base, 1n)).toBeNull();
    expect(checkRequirements({ ...base, network: 'hedera:mainnet' }, 1n)).toMatch(/testnet only/);
    expect(checkRequirements({ ...base, asset: '0.0.456858' }, 1n)).toMatch(/HBAR/);
  });
});
