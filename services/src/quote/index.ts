import { HTTPFacilitatorClient } from '@x402/core/server';
import type { Address } from 'viem';
import { parseAccountList, parseQuoteAgents } from './config.js';
import { MemoryLedgerSink } from './ledger.js';
import { createViemPoolView } from './poolView.js';
import { BLOCKY402_TESTNET_URL, createQuoteApi } from './quoteApi.js';
import { createQuoteHttpServer, DEFAULT_QUOTE_PORT } from './server.js';
import type { LedgerSink } from './types.js';

export * from './types.js';
export * from './config.js';
export * from './ledger.js';
export * from './strategy.js';
export * from './poolView.js';
export * from './quoteApi.js';
export * from './server.js';
export * from './hcsLedger.js';

/**
 * Starts the Rescue_Quote_API from environment variables. Returns null when `QUOTE_AGENTS` is empty, so the
 * services process can run without it.
 *
 * Variables: QUOTE_AGENTS, PROJECT_ACCOUNTS, LENDING_POOL_ADDRESS, HEDERA_RPC_URL, X402_FACILITATOR_URL,
 * QUOTE_API_PORT, QUOTE_PUBLIC_URL.
 *
 * Pass the services process's Agent_Ledger sink (task 12.2). Without one, sales are kept in memory only and a
 * warning is logged: they are then NOT on HashScan.
 */
export async function startQuoteApiFromEnv(
  env: Record<string, string | undefined> = process.env,
  ledger?: LedgerSink,
  log: (msg: string, detail?: unknown) => void = console.log,
) {
  const agents = parseQuoteAgents(env['QUOTE_AGENTS']);
  if (agents.length === 0) return null;
  const pool = env['LENDING_POOL_ADDRESS'];
  if (!pool || !/^0x[0-9a-fA-F]{40}$/.test(pool)) throw new Error('LENDING_POOL_ADDRESS must be set to start the Rescue_Quote_API');
  if (!ledger) log('Rescue_Quote_API: no Agent_Ledger sink supplied; quote sales will not be posted to HCS');

  const api = await createQuoteApi({
    agents,
    pool: createViemPoolView({ rpcUrl: env['HEDERA_RPC_URL'] ?? 'https://testnet.hashio.io/api', pool: pool as Address }),
    facilitator: new HTTPFacilitatorClient({ url: env['X402_FACILITATOR_URL'] ?? BLOCKY402_TESTNET_URL }),
    projectAccounts: parseAccountList(env['PROJECT_ACCOUNTS']),
    ledger: ledger ?? new MemoryLedgerSink(),
    log,
  });
  const port = Number(env['QUOTE_API_PORT'] ?? DEFAULT_QUOTE_PORT);
  const server = createQuoteHttpServer(api, env['QUOTE_PUBLIC_URL'] ? { publicBaseUrl: env['QUOTE_PUBLIC_URL'] } : {});
  await new Promise<void>((resolve) => server.listen(port, resolve));
  log(`Rescue_Quote_API listening on :${port} for ${agents.map((a) => a.name).join(', ')}`);
  return { api, server };
}
