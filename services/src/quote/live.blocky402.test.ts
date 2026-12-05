/**
 * Opt-in live check against the real Blocky402 testnet facilitator: `LIVE_X402=1 pnpm --filter
 * @soft-landing/services test`. It only reads `/supported` and builds a 402; it moves no money.
 */
import { describe, expect, it } from 'vitest';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { decodePaymentRequiredHeader } from '@x402/core/http';
import { BLOCKY402_TESTNET_URL, createQuoteApi } from './quoteApi.js';
import { MemoryLedgerSink } from './ledger.js';

describe.skipIf(!process.env['LIVE_X402'])('live Blocky402 testnet facilitator', () => {
  it('builds a hedera:testnet 402 with the facilitator fee payer and the agent as payee', async () => {
    const api = await createQuoteApi({
      agents: [{ name: 'steady', account: '0.0.7001', feeBounds: { minBps: 150, maxBps: 400 }, priceTinybars: 10_000_000n }],
      pool: {
        loanExists: async () => true,
        hasOpenRound: async () => false,
        healthFactor: async () => 10n ** 18n,
        repayQuote: async () => 0n,
      },
      facilitator: new HTTPFacilitatorClient({ url: BLOCKY402_TESTNET_URL }),
      projectAccounts: [],
      ledger: new MemoryLedgerSink(),
    });
    const res = await api.handle({ method: 'GET', path: '/agents/steady/quote', headers: {}, query: { loanId: '1' }, url: 'http://localhost/agents/steady/quote?loanId=1' });
    expect(res.status).toBe(402);
    const req = decodePaymentRequiredHeader(res.headers['PAYMENT-REQUIRED'] ?? res.headers['payment-required']!);
    expect(req.accepts[0]).toMatchObject({ network: 'hedera:testnet', payTo: '0.0.7001', asset: '0.0.0' });
    expect(typeof req.accepts[0]!.extra['feePayer']).toBe('string');
  }, 30_000);
});
