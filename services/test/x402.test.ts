import { afterEach, describe, expect, it } from 'vitest';
import { PrivateKey } from '@hiero-ledger/sdk';
import type { FacilitatorClient } from '@x402/core/server';
import { realisedVolatility, startDataDesk, type Candle } from '../src/data/marketData.js';
import { buyVolatility, createAgentPaidFetch } from '../src/agents/x402Buyer.js';
import { buildLedgerEntry, ProjectAccounts } from '../src/agents/ledger.js';

const SELLER = '0.0.7001';
const AGENT = '0.0.5001';
const FEE_PAYER = '0.0.7162784';

/** An offline stand-in for Blocky402 that records what it was asked to verify and settle. */
function fakeFacilitator(opts: { settleOk?: boolean } = {}) {
  const calls: string[] = [];
  const f: FacilitatorClient = {
    async getSupported() {
      return { kinds: [{ x402Version: 2, scheme: 'exact', network: 'hedera:testnet', extra: { feePayer: FEE_PAYER, assetTransferMethods: ['cryptoTransfer'] } }], extensions: [], signers: {} } as never;
    },
    async verify(payload) {
      calls.push('verify');
      return { isValid: true, payer: (payload.payload as { from?: string })?.from ?? AGENT } as never;
    },
    async settle() {
      calls.push('settle');
      return (opts.settleOk === false
        ? { success: false, errorReason: 'insufficient_funds', transaction: '', network: 'hedera:testnet' }
        : { success: true, transaction: `${FEE_PAYER}@1765000000.000000001`, network: 'hedera:testnet', payer: AGENT }) as never;
    },
  };
  return { f, calls };
}

const closes = [100, 101, 99, 102, 100, 103];
const candles: Candle[] = closes.map((c, i) => [1_000 + i * 3600, c, c, c, c, 1]);

describe('realisedVolatility', () => {
  it('annualises the sample stdev of hourly log returns', () => {
    const r = closes.slice(1).map((c, i) => Math.log(c / closes[i]!));
    const m = r.reduce((a, b) => a + b) / r.length;
    const sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
    expect(realisedVolatility([...candles].reverse())).toBeCloseTo(sd * Math.sqrt(8760), 10);
    expect(() => realisedVolatility(candles.slice(0, 2))).toThrow(RangeError);
  });
});

describe('x402 data purchase over hedera:testnet (Requirements 19.1, 19.2)', () => {
  let close: (() => void) | undefined;
  afterEach(() => close?.());

  it('refuses unpaid requests with 402', async () => {
    const { f } = fakeFacilitator();
    const desk = await startDataDesk({ payTo: SELLER, facilitator: f, getQuote: async () => ({ pair: 'BTC-USD', annualisedVolatility: 0.5, hours: 24, source: 's', asOf: 'now' }) });
    close = () => desk.server.close();
    const res = await fetch(desk.url);
    expect(res.status).toBe(402);
    expect(res.headers.get('payment-required')).toBeTruthy();
  });

  it('pays from the agent account, gets data, and yields a data_purchase ledger cost with the settlement tx', async () => {
    const { f, calls } = fakeFacilitator();
    const desk = await startDataDesk({ payTo: SELLER, facilitator: f, getQuote: async () => ({ pair: 'BTC-USD', annualisedVolatility: 0.61, hours: 24, source: 's', asOf: 'now' }) });
    close = () => desk.server.close();
    const key = PrivateKey.generateECDSA().toStringRaw();
    const paidFetch = createAgentPaidFetch(AGENT, key);
    const p = await buyVolatility({ paidFetch, url: desk.url, agent: AGENT, priceTinybars: 1_000_000n, hbarUsdMicros: 50_000n, seller: SELLER });
    expect(calls).toEqual(['verify', 'settle']);
    expect(p.data.annualisedVolatility).toBe(0.61);
    expect(p.transaction).toBe(`${FEE_PAYER}@1765000000.000000001`);
    const entry = buildLedgerEntry(p.ledger, new ProjectAccounts([SELLER]));
    expect(entry).toMatchObject({ action: 'data_purchase', costs: '500', revenue: '0', txRef: p.transaction });
  });

  it('refuses to pay more than the per-payment cap', async () => {
    const { f, calls } = fakeFacilitator();
    const desk = await startDataDesk({ payTo: SELLER, priceTinybars: 20_000_000n, facilitator: f, getQuote: async () => ({ pair: 'BTC-USD', annualisedVolatility: 0.61, hours: 24, source: 's', asOf: 'now' }) });
    close = () => desk.server.close();
    const paidFetch = createAgentPaidFetch(AGENT, PrivateKey.generateECDSA().toStringRaw());
    await expect(buyVolatility({ paidFetch, url: desk.url, agent: AGENT, priceTinybars: 20_000_000n, hbarUsdMicros: 50_000n, seller: SELLER })).rejects.toThrow(/spendControls/);
    expect(calls).toEqual([]);
  });

  it('yields no data and no cost when settlement fails', async () => {
    const { f } = fakeFacilitator({ settleOk: false });
    const desk = await startDataDesk({ payTo: SELLER, facilitator: f, getQuote: async () => ({ pair: 'BTC-USD', annualisedVolatility: 0.61, hours: 24, source: 's', asOf: 'now' }) });
    close = () => desk.server.close();
    const paidFetch = createAgentPaidFetch(AGENT, PrivateKey.generateECDSA().toStringRaw());
    await expect(buyVolatility({ paidFetch, url: desk.url, agent: AGENT, priceTinybars: 1_000_000n, hbarUsdMicros: 50_000n, seller: SELLER })).rejects.toThrow();
  });
});
