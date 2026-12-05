/**
 * x402 data purchases by agents (Requirements 19.1, 19.2, 18.5).
 *
 * Each agent pays from its own Hedera testnet account: the `exact` scheme builds a transfer signed
 * by the agent's key, and the Blocky402 facilitator submits it. After a purchase settles, the agent
 * posts a `data_purchase` cost to the Agent_Ledger with the settlement transaction id.
 */
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { createClientHederaSigner, PrivateKey } from '@x402/hedera';
import { ExactHederaScheme } from '@x402/hedera/exact/client';
import { tinybarsToUsdMicros, type LedgerEntryInput } from './ledger.js';
import type { VolatilityQuote } from '../data/marketData.js';

export type PaidFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** A fetch that pays x402 `exact` requirements on hedera:testnet from the agent's own account. */
/** Largest single x402 payment an agent will make: 0.1 HBAR. A deterministic spending limit, enforced by the x402 client. */
export const MAX_TINYBARS_PER_PAYMENT = 10_000_000n;

export function createAgentPaidFetch(accountId: string, privateKey: string, baseFetch: typeof fetch = fetch, maxTinybars = MAX_TINYBARS_PER_PAYMENT): PaidFetch {
  const key = privateKey.startsWith('0x') || /^[0-9a-f]{64}$/i.test(privateKey) ? PrivateKey.fromStringECDSA(privateKey) : PrivateKey.fromString(privateKey);
  const signer = createClientHederaSigner(accountId, key, { network: 'hedera:testnet' });
  const client = x402Client.fromConfig({
    schemes: [{ network: 'hedera:testnet', client: new ExactHederaScheme(signer) }],
    // HBAR only (asset 0.0.0), capped per payment.
    spendControls: { allowedAssets: [{ network: 'hedera:testnet', asset: '0.0.0', maxAmountPerPayment: maxTinybars.toString() }] },
  });
  return wrapFetchWithPayment(baseFetch, client);
}

export type Purchase<T> = { data: T; transaction: string; amountTinybars: bigint; ledger: LedgerEntryInput };

/**
 * Buys one data item and returns the ledger entry to post. Throws if the response is not a settled
 * 200, so an unpaid or failed request never yields data or a cost entry.
 */
export async function buyData<T>(args: {
  paidFetch: PaidFetch;
  url: string;
  agent: string;
  /** Price the seller asked for, in tinybars (from the payment requirements). */
  priceTinybars: bigint;
  /** HBAR price in micro-USD per HBAR, for the ledger conversion. */
  hbarUsdMicros: bigint;
  /** Seller account, recorded as the payee. */
  seller: string;
}): Promise<Purchase<T>> {
  const res = await args.paidFetch(args.url, { method: 'GET' });
  if (res.status !== 200) throw new Error(`x402 purchase failed: HTTP ${res.status}`);
  const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
  if (!header) throw new Error('x402 purchase returned no PAYMENT-RESPONSE header');
  const settlement = decodePaymentResponseHeader(header);
  if (!settlement.success || !settlement.transaction) throw new Error(`x402 settlement failed: ${settlement.errorReason ?? 'unknown'}`);
  const data = (await res.json()) as T;
  return {
    data,
    transaction: settlement.transaction,
    amountTinybars: args.priceTinybars,
    ledger: {
      agent: args.agent,
      action: 'data_purchase',
      costs: tinybarsToUsdMicros(args.priceTinybars, args.hbarUsdMicros),
      txRef: settlement.transaction,
    },
  };
}

/** Buys the BTC volatility used by the fee strategies. */
export function buyVolatility(args: Omit<Parameters<typeof buyData>[0], 'url'> & { url: string }) {
  return buyData<VolatilityQuote>(args);
}
