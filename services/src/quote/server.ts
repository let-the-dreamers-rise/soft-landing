import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { QuoteApi } from './quoteApi.js';

/** Default port of the Rescue_Quote_API. Override with QUOTE_API_PORT. */
export const DEFAULT_QUOTE_PORT = 8402;

/** Wraps a {@link QuoteApi} in a plain Node HTTP server. CORS is open: the quotes are public and paid per call. */
export function createQuoteHttpServer(api: QuoteApi, opts: { publicBaseUrl?: string } = {}): Server {
  return createServer((req, res) => {
    void (async () => {
      const host = req.headers.host ?? 'localhost';
      const base = opts.publicBaseUrl ?? `http://${host}`;
      const url = new URL(req.url ?? '/', base);
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'payment-signature, x-payment, content-type',
        'access-control-expose-headers': 'payment-required, payment-response',
      };
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors).end();
        return;
      }
      let status: number;
      let headers: Record<string, string>;
      let body: unknown;
      if (url.pathname === '/health') {
        ({ status, headers, body } = { status: 200, headers: { 'content-type': 'application/json' }, body: { ok: true } });
      } else if (url.pathname === '/agents') {
        ({ status, headers, body } = {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: { network: 'hedera:testnet', asset: 'HBAR (tinybars)', agents: api.directory() },
        });
      } else {
        const headerMap: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(req.headers)) headerMap[k.toLowerCase()] = Array.isArray(v) ? v.join(',') : v;
        const query: Record<string, string | undefined> = {};
        url.searchParams.forEach((v, k) => {
          query[k] = v;
        });
        ({ status, headers, body } = await api.handle({
          method: req.method ?? 'GET',
          path: url.pathname,
          headers: headerMap,
          query,
          url: `${base}${url.pathname}${url.search}`,
        }));
      }
      res.writeHead(status, { ...cors, ...headers });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal_error' }));
    });
  });
}
