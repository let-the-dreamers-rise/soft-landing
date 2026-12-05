#!/usr/bin/env node
/**
 * Buy one Rescue_Quote from a Soft Landing Rescuer_Agent with x402 on Hedera TESTNET.
 *
 *   pnpm buy-quote -- --url http://localhost:8402/agents/steady/quote?loanId=1 --max 10000000
 *
 * Env: BUYER_ACCOUNT_ID (0.0.x) and BUYER_PRIVATE_KEY: YOUR OWN Hedera testnet account (free HBAR at
 * https://portal.hedera.com). Never use a mainnet key. Optional: --pay-to 0.0.x to pin the expected agent.
 *
 * Flow: GET -> 402 with requirements -> check network is hedera:testnet, asset is HBAR, price <= --max ->
 * sign the transfer with @x402/hedera -> GET again with PAYMENT-SIGNATURE -> the Blocky402 facilitator
 * settles it to the agent's own account -> quote JSON plus the settlement transaction id.
 */
import { buyQuote, hederaPayer } from '../services/src/quote/buyQuote.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const url = arg('url') ?? process.env['QUOTE_URL'];
const max = BigInt(arg('max') ?? '10000000');
const payTo = arg('pay-to');
const id = process.env['BUYER_ACCOUNT_ID'];
const key = process.env['BUYER_PRIVATE_KEY'];

if (!url || !id || !key) {
  console.error('usage: BUYER_ACCOUNT_ID=0.0.x BUYER_PRIVATE_KEY=... pnpm buy-quote -- --url <quote url> [--max tinybars] [--pay-to 0.0.x]');
  process.exit(2);
}

const result = await buyQuote({
  url,
  client: await hederaPayer(id, key),
  maxTinybars: max,
  ...(payTo ? { expectPayTo: payTo } : {}),
});

if (!result.ok) {
  console.error(`No quote (HTTP ${result.status}): ${result.reason}`);
  console.error(JSON.stringify(result.body, null, 2));
  process.exit(1);
}
console.log(JSON.stringify(result.quote, null, 2));
if (result.settlement?.transaction) {
  console.log(`Paid ${result.paid.amount} tinybars to ${result.paid.payTo}`);
  const m = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/.exec(result.settlement.transaction);
  const txPath = m ? `${m[1]}-${m[2]}-${m[3]}` : result.settlement.transaction;
  console.log(`HashScan: https://hashscan.io/testnet/transaction/${txPath}`);
}
