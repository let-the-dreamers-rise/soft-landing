/**
 * Rescue_Quote_API: each Rescuer_Agent sells indicative Rescue_Quotes behind x402 payments on Hedera testnet
 * (Requirement 24.5 to 24.9). Payments use `@x402/hedera` with the Blocky402 testnet facilitator and settle to
 * the agent's own account.
 *
 * Order of checks, which the tests pin:
 *   1. Unknown agent, bad loan id, unknown Loan: 404 or 400, no payment requested.
 *   2. Loan has an open round: 409 BEFORE any payment is requested, so a quote can never leak a Sealed_Bid.
 *   3. No valid x402 payment: 402 with the payment requirements, no quote.
 *   4. Payment verified: compute the quote (hard 4 s limit), re-check the open round, then settle.
 *   5. Settlement failed: the facilitator's error response, no quote.
 *   6. Settled: post the sale to the Agent_Ledger and return the quote (well inside the 5 s limit).
 *
 * The pool is read through {@link PoolView}. If the pool cannot be read the API fails closed with 503 and
 * never asks for payment.
 */
import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';
import type { FacilitatorClient, HTTPAdapter, RoutesConfig } from '@x402/core/server';
import { ExactHederaScheme } from '@x402/hedera/exact/server';
import { classifyRevenue } from './ledger.js';
import { clampFee, defaultQuoteStrategy } from './strategy.js';
import type { LedgerSink, PoolView, QuoteAgent, QuoteStrategy, RescueQuote } from './types.js';

/** Blocky402 testnet facilitator (steering: tech.md). */
export const BLOCKY402_TESTNET_URL = 'https://api.testnet.blocky402.com';
export const HEDERA_TESTNET_NETWORK = 'hedera:testnet';
/** Native HBAR asset id in x402 Hedera requirements. Amounts are tinybars. */
export const HBAR_ASSET = '0.0.0';
/** Hard limit for computing a quote. Requirement 24.7 allows 5 s from a settled payment. */
export const QUOTE_COMPUTE_TIMEOUT_MS = 4_000;
/** How long a quote stays valid. */
export const QUOTE_VALIDITY_SECONDS = 60;

export const QUOTE_NOTICE =
  'Indicative only. Not a Rescue_Bid. Testnet: no real value. A round opened later is sealed and ignores this quote.';

export interface QuoteRequest {
  method: string;
  /** Path only, no query string. */
  path: string;
  /** Lower-cased header names. */
  headers: Record<string, string | undefined>;
  query: Record<string, string | undefined>;
  /** Full URL of the request, used as the x402 resource. */
  url: string;
}

export interface QuoteResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface QuoteApiDeps {
  agents: readonly QuoteAgent[];
  pool: PoolView;
  facilitator: FacilitatorClient;
  /** Every Project_Account, to flag External_Revenue versus Builder_Funded_Revenue. */
  projectAccounts: Iterable<string>;
  ledger: LedgerSink;
  strategy?: QuoteStrategy;
  /** Clock in milliseconds. Tests inject one. */
  now?: () => number;
  log?: (message: string, detail?: unknown) => void;
}

export interface QuoteApi {
  handle(req: QuoteRequest): Promise<QuoteResponse>;
  /** Public listing: agent names, accounts, endpoint paths and prices. No payment needed. */
  directory(): { agent: string; account: string; endpoint: string; priceTinybars: string; feeBounds: QuoteAgent['feeBounds'] }[];
}

const AGENT_PATH = /^\/agents\/([a-z0-9-]+)\/quote\/?$/;
const NAME_RE = /^[a-z0-9-]{1,32}$/;
const ACCOUNT_RE = /^\d+\.\d+\.\d+$/;

function json(status: number, body: unknown, headers: Record<string, string> = {}): QuoteResponse {
  return { status, headers: { 'content-type': 'application/json', ...headers }, body };
}

function adapterFor(req: QuoteRequest): HTTPAdapter {
  return {
    getHeader: (name) => req.headers[name.toLowerCase()],
    getMethod: () => req.method,
    getPath: () => req.path,
    getUrl: () => req.url,
    getAcceptHeader: () => req.headers['accept'] ?? 'application/json',
    getUserAgent: () => req.headers['user-agent'] ?? '',
    getQueryParams: () => Object.fromEntries(Object.entries(req.query).filter(([, v]) => v !== undefined)) as Record<string, string>,
    getQueryParam: (name) => req.query[name],
  };
}

async function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Validates one agent's configuration. Throws on a config that could send money to the wrong place. */
export function assertValidAgent(agent: QuoteAgent): void {
  if (!NAME_RE.test(agent.name)) throw new Error(`quote agent name "${agent.name}" must match ${NAME_RE}`);
  if (!ACCOUNT_RE.test(agent.account)) throw new Error(`quote agent "${agent.name}" needs its own Hedera account id`);
  if (agent.priceTinybars <= 0n) throw new Error(`quote agent "${agent.name}" price must be positive`);
  const { minBps, maxBps } = agent.feeBounds;
  if (!(Number.isInteger(minBps) && Number.isInteger(maxBps) && minBps >= 0 && maxBps >= minBps && maxBps <= 10_000)) {
    throw new Error(`quote agent "${agent.name}" has invalid Fee_Bounds`);
  }
}

/** Creates the quote API. Each agent gets its own x402 resource server that pays to the agent's own account. */
export async function createQuoteApi(deps: QuoteApiDeps): Promise<QuoteApi> {
  const now = deps.now ?? Date.now;
  const strategy = deps.strategy ?? defaultQuoteStrategy;
  const log = deps.log ?? (() => {});
  const byName = new Map<string, { agent: QuoteAgent; http: x402HTTPResourceServer }>();

  for (const agent of deps.agents) {
    assertValidAgent(agent);
    if (byName.has(agent.name)) throw new Error(`duplicate quote agent "${agent.name}"`);
    const resourceServer = new x402ResourceServer(deps.facilitator).register(
      HEDERA_TESTNET_NETWORK,
      new ExactHederaScheme(),
    );
    const routes: RoutesConfig = {
      [`GET /agents/${agent.name}/quote`]: {
        accepts: {
          scheme: 'exact',
          network: HEDERA_TESTNET_NETWORK,
          payTo: agent.account,
          price: { asset: HBAR_ASSET, amount: agent.priceTinybars.toString() },
          maxTimeoutSeconds: 60,
        },
        description: `Indicative Rescue_Quote from Rescuer_Agent ${agent.name} (Hedera testnet, no real value)`,
        mimeType: 'application/json',
        serviceName: 'Soft Landing Rescue_Quote_API',
      },
    };
    const http = new x402HTTPResourceServer(resourceServer, routes);
    await http.initialize();
    byName.set(agent.name, { agent, http });
  }

  async function handle(req: QuoteRequest): Promise<QuoteResponse> {
    if (req.method.toUpperCase() !== 'GET') return json(405, { error: 'method_not_allowed' }, { allow: 'GET' });
    const m = AGENT_PATH.exec(req.path);
    const entry = m ? byName.get(m[1] as string) : undefined;
    if (!entry) return json(404, { error: 'unknown_agent_or_path' });
    const { agent, http } = entry;

    const rawLoan = req.query['loanId'];
    if (!rawLoan || !/^\d{1,30}$/.test(rawLoan)) return json(400, { error: 'loanId must be a non-negative integer' });
    const loanId = BigInt(rawLoan);

    // Steps 1 and 2: both checks run before any payment is requested.
    let openRound: boolean;
    try {
      if (!(await deps.pool.loanExists(loanId))) return json(404, { error: 'loan_not_found', loanId: rawLoan });
      openRound = await deps.pool.hasOpenRound(loanId);
    } catch (err) {
      log('pool read failed; failing closed', err);
      return json(503, { error: 'pool_unavailable', detail: 'no payment was requested' });
    }
    if (openRound) return roundOpen(rawLoan);

    // Step 3: x402. Without a valid payment this returns the 402 and the payment requirements.
    const adapter = adapterFor(req);
    const paymentHeader = adapter.getHeader('payment-signature') ?? adapter.getHeader('x-payment');
    let processed;
    try {
      processed = await http.processHTTPRequest({
        adapter,
        path: req.path.replace(/\/$/, ''),
        method: 'GET',
        ...(paymentHeader ? { paymentHeader } : {}),
      });
    } catch (err) {
      log('x402 processing failed', err);
      return json(502, { error: 'payment_service_unavailable', detail: 'no quote returned' });
    }
    if (processed.type === 'payment-error') {
      const r = processed.response;
      return { status: r.status, headers: r.headers, body: r.body ?? {} };
    }
    if (processed.type !== 'payment-verified') return json(500, { error: 'payment_required_but_not_enforced' });

    // Step 4: compute the quote before settling, so a failure never takes money for nothing.
    let quote: RescueQuote;
    try {
      quote = await withTimeout(buildQuote(agent, loanId), QUOTE_COMPUTE_TIMEOUT_MS, 'quote');
      if (await deps.pool.hasOpenRound(loanId)) return roundOpen(rawLoan);
    } catch (err) {
      log('quote computation failed; payment not settled', err);
      return json(503, { error: 'quote_unavailable', detail: 'payment was not settled' });
    }

    // Step 5: settle. No quote leaves this function unless settlement succeeded.
    const settled = await http.processSettlement(
      processed.paymentPayload,
      processed.paymentRequirements,
      processed.declaredExtensions,
    );
    if (!settled.success) {
      return { status: settled.response.status, headers: settled.response.headers, body: settled.response.body ?? {} };
    }

    // Step 6: Agent_Ledger entry with payer and External_Revenue or Builder_Funded_Revenue flag.
    const payer = settled.payer ?? '';
    try {
      await deps.ledger.post({
        agent: agent.account,
        action: 'rescue_quote_sale',
        revenue: settled.requirements.amount,
        costs: '0',
        txRef: settled.transaction,
        payer,
        flag: classifyRevenue(payer, deps.projectAccounts),
        loanId: rawLoan,
        quoteId: quote.quoteId,
      });
    } catch (err) {
      // The customer has paid and settled; they still get their quote. The failure is loud in the log.
      log('Agent_Ledger post failed after settlement', err);
    }
    return json(200, quote, settled.headers);
  }

  function roundOpen(loanId: string): QuoteResponse {
    return json(409, {
      error: 'round_open',
      loanId,
      detail: 'This Loan has an open round. Quotes are not sold while sealed bids exist. No payment was requested.',
    });
  }

  async function buildQuote(agent: QuoteAgent, loanId: bigint): Promise<RescueQuote> {
    const hf = await deps.pool.healthFactor(loanId);
    const feeBps = clampFee(await strategy({ agent, loanId, healthFactorWad: hf }), agent.feeBounds);
    const repay = await deps.pool.repayQuote(loanId, feeBps);
    const t = now();
    return {
      quoteId: `${agent.name}-${loanId}-${t}`,
      agent: agent.name,
      agentAccount: agent.account,
      loanId: loanId.toString(),
      feeBps,
      repayAmount: repay.toString(),
      healthFactorWad: hf.toString(),
      validUntil: Math.floor(t / 1000) + QUOTE_VALIDITY_SECONDS,
      indicative: true,
      notice: QUOTE_NOTICE,
    };
  }

  return {
    handle,
    directory: () =>
      [...byName.values()].map(({ agent }) => ({
        agent: agent.name,
        account: agent.account,
        endpoint: `/agents/${agent.name}/quote?loanId=<id>`,
        priceTinybars: agent.priceTinybars.toString(),
        feeBounds: agent.feeBounds,
      })),
  };
}
