/**
 * Paid market data over x402 (Requirement 19).
 *
 * `GET /data/btc-volatility` returns BTC-USD realised volatility, annualised, from the last 24 hourly
 * Coinbase Exchange candles (public API, real data). The endpoint is behind an x402 `exact` payment
 * in HBAR on `hedera:testnet`, verified and settled by the Blocky402 testnet facilitator. Rescuer
 * strategies price their fee off this number, so every decision that uses it is paid for.
 *
 * The seller account is a Project_Account (the data desk), so what the agents pay is a real cost to
 * them and never counts as any agent's revenue.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { HTTPFacilitatorClient, x402ResourceServer, type FacilitatorClient } from '@x402/core/server';
import { x402HTTPResourceServer, type HTTPAdapter } from '@x402/core/http';
import { ExactHederaScheme } from '@x402/hedera/exact/server';

export const BLOCKY402_TESTNET_URL = 'https://api.testnet.blocky402.com';
export const HEDERA_TESTNET = 'hedera:testnet';
export const VOLATILITY_PATH = '/data/btc-volatility';
export const COINBASE_CANDLES_URL = 'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600';
/** Default price: 0.01 HBAR (1,000,000 tinybars) per request. */
export const DEFAULT_PRICE_TINYBARS = 1_000_000n;

/** One Coinbase candle: [time, low, high, open, close, volume]. */
export type Candle = [number, number, number, number, number, number];

/**
 * Annualised realised volatility from hourly closes: the standard deviation of log returns times
 * sqrt(24 * 365). Candles may arrive newest first (Coinbase order); they are sorted by time.
 */
export function realisedVolatility(candles: readonly Candle[], hours = 24): number {
  const sorted = [...candles].filter((c) => Array.isArray(c) && c.length >= 5 && Number.isFinite(c[4]) && c[4] > 0).sort((a, b) => a[0] - b[0]);
  const closes = sorted.slice(-(hours + 1)).map((c) => c[4]);
  if (closes.length < 3) throw new RangeError('Need at least 3 hourly closes for volatility');
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i]! / closes[i - 1]!));
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  const variance = r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(variance) * Math.sqrt(24 * 365);
}

export type VolatilityQuote = { pair: 'BTC-USD'; annualisedVolatility: number; hours: number; source: string; asOf: string };

/** Fetches candles and computes the quote. */
export async function fetchVolatility(doFetch: typeof fetch = fetch): Promise<VolatilityQuote> {
  const res = await doFetch(COINBASE_CANDLES_URL, { headers: { 'user-agent': 'soft-landing-data-desk' } });
  if (!res.ok) throw new Error(`Coinbase candles returned HTTP ${res.status}`);
  const candles = (await res.json()) as Candle[];
  const vol = realisedVolatility(candles);
  const latest = Math.max(...candles.map((c) => c[0]));
  return { pair: 'BTC-USD', annualisedVolatility: Number(vol.toFixed(4)), hours: 24, source: COINBASE_CANDLES_URL, asOf: new Date(latest * 1000).toISOString() };
}

/** Adapts a node:http request to the x402 HTTP adapter. */
function adapter(req: IncomingMessage): HTTPAdapter {
  const url = new URL(req.url ?? '/', 'http://localhost');
  return {
    getHeader: (name) => {
      const v = req.headers[name.toLowerCase()];
      return Array.isArray(v) ? v[0] : v;
    },
    getMethod: () => req.method ?? 'GET',
    getPath: () => url.pathname,
    getUrl: () => url.toString(),
    getAcceptHeader: () => String(req.headers['accept'] ?? ''),
    getUserAgent: () => String(req.headers['user-agent'] ?? ''),
    getQueryParams: () => Object.fromEntries(url.searchParams.entries()),
    getQueryParam: (n) => url.searchParams.get(n) ?? undefined,
  };
}

function send(res: ServerResponse, status: number, headers: Record<string, string>, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

export type DataDeskOptions = {
  /** Hedera account that receives the HBAR (a Project_Account). */
  payTo: string;
  priceTinybars?: bigint;
  facilitatorUrl?: string;
  getQuote?: () => Promise<VolatilityQuote>;
  /** Injected for tests; defaults to the Blocky402 testnet facilitator over HTTP. */
  facilitator?: FacilitatorClient;
};

/** Builds the x402 resource server for the data desk. */
export function createDataDeskX402(o: DataDeskOptions) {
  const facilitator = o.facilitator ?? new HTTPFacilitatorClient({ url: o.facilitatorUrl ?? BLOCKY402_TESTNET_URL });
  const server = new x402ResourceServer(facilitator).register(HEDERA_TESTNET, new ExactHederaScheme());
  return new x402HTTPResourceServer(server, {
    [`GET ${VOLATILITY_PATH}`]: {
      accepts: { scheme: 'exact', network: HEDERA_TESTNET, payTo: o.payTo, price: { asset: '0.0.0', amount: (o.priceTinybars ?? DEFAULT_PRICE_TINYBARS).toString() } },
      description: 'BTC-USD 24 h realised volatility, annualised (Coinbase hourly candles)',
      mimeType: 'application/json',
    },
  });
}

/** Starts the data desk HTTP server. Settles each payment before returning the data. */
export async function startDataDesk(o: DataDeskOptions, port = 0): Promise<{ server: Server; url: string }> {
  const http = createDataDeskX402(o);
  await http.initialize();
  const getQuote = o.getQuote ?? (() => fetchVolatility());
  const server = createServer(async (req, res) => {
    try {
      const a = adapter(req);
      if (a.getPath() !== VOLATILITY_PATH) return send(res, 404, {}, { error: 'not found' });
      const paymentHeader = a.getHeader('payment-signature') ?? a.getHeader('x-payment');
      const result = await http.processHTTPRequest({ adapter: a, path: a.getPath(), method: a.getMethod(), ...(paymentHeader ? { paymentHeader } : {}) });
      if (result.type === 'payment-error') return send(res, result.response.status, result.response.headers, result.response.body);
      if (result.type === 'no-payment-required') return send(res, 500, {}, { error: 'route must require payment' });
      const quote = await getQuote();
      const settled = await http.processSettlement(result.paymentPayload, result.paymentRequirements, result.declaredExtensions);
      if (!settled.success) return send(res, settled.response.status, settled.response.headers, settled.response.body);
      return send(res, 200, settled.headers, quote);
    } catch (e) {
      return send(res, 502, {}, { error: (e as Error).message });
    }
  });
  await new Promise<void>((resolve) => server.listen(port, resolve));
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return { server, url: `http://localhost:${actualPort}${VOLATILITY_PATH}` };
}
