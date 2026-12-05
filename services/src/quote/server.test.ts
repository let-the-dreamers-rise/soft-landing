import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createQuoteHttpServer } from './server.js';
import type { QuoteApi, QuoteResponse } from './quoteApi.js';

const api: QuoteApi = {
  handle: async (req): Promise<QuoteResponse> =>
    req.query['loanId'] === '3'
      ? { status: 409, headers: { 'content-type': 'application/json' }, body: { error: 'round_open' } }
      : { status: 402, headers: { 'content-type': 'application/json', 'PAYMENT-REQUIRED': 'abc' }, body: {} },
  directory: () => [
    { agent: 'steady', account: '0.0.7001', endpoint: '/agents/steady/quote?loanId=<id>', priceTinybars: '10000000', feeBounds: { minBps: 150, maxBps: 400 } },
  ],
};

let server: Server;
let base: string;

beforeAll(async () => {
  server = createQuoteHttpServer(api);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('quote HTTP server', () => {
  it('passes status, headers and body through, with CORS exposing the x402 headers', async () => {
    const res = await fetch(`${base}/agents/steady/quote?loanId=1`);
    expect(res.status).toBe(402);
    expect(res.headers.get('payment-required')).toBe('abc');
    expect(res.headers.get('access-control-expose-headers')).toContain('payment-required');
    const r409 = await fetch(`${base}/agents/steady/quote?loanId=3`);
    expect(r409.status).toBe(409);
    expect(await r409.json()).toEqual({ error: 'round_open' });
  });

  it('serves the public agent directory and a health check', async () => {
    const res = await fetch(`${base}/agents`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { agents: { agent: string }[] };
    expect(body.agents[0]!.agent).toBe('steady');
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });
});
