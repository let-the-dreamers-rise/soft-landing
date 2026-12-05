/**
 * Example x402 buyer for the Rescue_Quote_API (task 14.5, Requirement 24.10). Another team's agent can copy
 * this: it asks for a quote, gets a 402 with the payment requirements, checks them against its own limits,
 * pays with `@x402/hedera` from its own Hedera testnet account, and retries with the payment header.
 *
 * This file has no relative imports so `scripts/buy-quote.ts` can run it with `node --experimental-strip-types`.
 */
import { x402Client, x402HTTPClient } from '@x402/core/client';
import type { PaymentRequired, PaymentRequirements, SettleResponse } from '@x402/core/types';

export type BuyQuoteOptions = {
  /** Full quote URL, for example `http://localhost:8402/agents/steady/quote?loanId=1`. */
  url: string;
  /** Builds the x402 client that signs payments. Production: {@link hederaPayer}. Tests: a fake. */
  client: x402Client;
  /** Highest price the buyer accepts, in tinybars. The buyer never pays more. */
  maxTinybars: bigint;
  /** Expected payee; when set the buyer refuses to pay any other account. */
  expectPayTo?: string;
  fetchImpl?: typeof fetch;
};

export type BuyQuoteResult =
  | { ok: true; quote: unknown; settlement: SettleResponse | null; paid: PaymentRequirements }
  | { ok: false; status: number; reason: string; body: unknown };

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

/** Rejects requirements that are not HBAR on Hedera testnet, are above the cap, or pay someone unexpected. */
export function checkRequirements(r: PaymentRequirements, maxTinybars: bigint, expectPayTo?: string): string | null {
  if (r.network !== 'hedera:testnet') return `refusing network ${r.network}: testnet only`;
  if (r.asset !== '0.0.0') return `refusing asset ${r.asset}: expected HBAR (0.0.0)`;
  if (!/^\d+$/.test(r.amount) || BigInt(r.amount) > maxTinybars) return `price ${r.amount} tinybars is above the cap ${maxTinybars}`;
  if (expectPayTo && r.payTo !== expectPayTo) return `payTo ${r.payTo} is not the expected agent ${expectPayTo}`;
  return null;
}

export async function buyQuote(opts: BuyQuoteOptions): Promise<BuyQuoteResult> {
  const f = opts.fetchImpl ?? fetch;
  // HBAR is not an x402 "default asset" (those are USD stablecoins), so the SDK's spend controls must allow it
  // explicitly. The same cap is enforced here and again by checkRequirements below.
  opts.client.setSpendControls({
    allowedAssets: [{ network: 'hedera:testnet', asset: '0.0.0', maxAmountPerPayment: opts.maxTinybars.toString() }],
  });
  const http = new x402HTTPClient(opts.client);

  const first = await f(opts.url, { headers: { accept: 'application/json' } });
  if (first.status === 200) return { ok: false, status: 200, reason: 'endpoint did not ask for payment', body: await readBody(first) };
  if (first.status !== 402) return { ok: false, status: first.status, reason: 'declined before payment', body: await readBody(first) };

  const body = await readBody(first);
  const required: PaymentRequired = http.getPaymentRequiredResponse((n) => first.headers.get(n), body);
  const offer = required.accepts.find((a) => checkRequirements(a, opts.maxTinybars, opts.expectPayTo) === null);
  if (!offer) {
    const why = required.accepts.map((a) => checkRequirements(a, opts.maxTinybars, opts.expectPayTo)).join('; ');
    return { ok: false, status: 402, reason: `no acceptable payment option: ${why}`, body };
  }

  const payload = await http.createPaymentPayload({ ...required, accepts: [offer] });
  const second = await f(opts.url, { headers: { accept: 'application/json', ...http.encodePaymentSignatureHeader(payload) } });
  const secondBody = await readBody(second);
  if (second.status !== 200) return { ok: false, status: second.status, reason: 'payment not accepted', body: secondBody };

  let settlement: SettleResponse | null = null;
  try {
    settlement = http.getPaymentSettleResponse((n) => second.headers.get(n));
  } catch {
    settlement = null;
  }
  return { ok: true, quote: secondBody, settlement, paid: offer };
}

/** An x402 client that pays HBAR on Hedera testnet from `accountId` with `privateKey`. */
export async function hederaPayer(accountId: string, privateKey: string): Promise<x402Client> {
  const { createClientHederaSigner, PrivateKey } = await import('@x402/hedera');
  const { ExactHederaScheme } = await import('@x402/hedera/exact/client');
  const signer = createClientHederaSigner(accountId, PrivateKey.fromString(privateKey), { network: 'hedera:testnet' });
  return new x402Client().register('hedera:testnet', new ExactHederaScheme(signer));
}
