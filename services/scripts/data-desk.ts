/**
 * Runs the x402 BTC volatility data desk (Requirement 19). Payments: HBAR on hedera:testnet,
 * verified and settled by Blocky402. PORT defaults to 8402.
 *
 * Usage: pnpm --filter @soft-landing/services data:desk
 */
import { DEFAULT_PRICE_TINYBARS, startDataDesk } from '../src/data/marketData.js';
import { loadEnv, need, readAgentsFile } from './lib.js';

async function main() {
  loadEnv();
  const payTo = process.env['DATA_DESK_ACCOUNT']?.trim() || readAgentsFile()?.desks.data || need('OPERATOR_ID');
  const price = BigInt(process.env['DATA_PRICE_TINYBARS']?.trim() || DEFAULT_PRICE_TINYBARS.toString());
  const { url } = await startDataDesk({ payTo, priceTinybars: price, ...(process.env['X402_FACILITATOR_URL']?.trim() ? { facilitatorUrl: process.env['X402_FACILITATOR_URL'].trim() } : {}) }, Number(process.env['PORT'] ?? 8402));
  console.log(`x402 data desk: ${url} (pays ${payTo}, ${price} tinybars per request)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
