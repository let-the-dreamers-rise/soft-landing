import type { QuoteAgent } from './types.js';

/** Default quote price: 0.1 HBAR (10,000,000 tinybars). Testnet HBAR has no value. */
export const DEFAULT_QUOTE_PRICE_TINYBARS = 10_000_000n;

/**
 * Parses `QUOTE_AGENTS`: comma-separated `name:account:minBps:maxBps[:priceTinybars]`, for example
 * `steady:0.0.7001:150:400,hunter:0.0.7002:100:600:20000000`. Each account must be the agent's OWN account.
 */
export function parseQuoteAgents(raw: string | undefined): QuoteAgent[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [name, account, min, max, price] = part.split(':');
      if (!name || !account || min === undefined || max === undefined) {
        throw new Error(`QUOTE_AGENTS entry "${part}" must be name:account:minBps:maxBps[:priceTinybars]`);
      }
      return {
        name,
        account,
        feeBounds: { minBps: Number(min), maxBps: Number(max) },
        priceTinybars: price ? BigInt(price) : DEFAULT_QUOTE_PRICE_TINYBARS,
      };
    });
}

/** Parses a comma-separated account list (`PROJECT_ACCOUNTS`). */
export function parseAccountList(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
