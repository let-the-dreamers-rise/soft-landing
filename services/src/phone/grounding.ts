/**
 * Live Hedera testnet grounding for the phone agent:
 * - the deployed addresses from deployments/testnet.json (no copy-paste into .env needed),
 * - the demo loan: the newest loan whose Agent_Delegate is the Phone_Agent (else the e2e borrower's),
 * - mirror-node history for open questions: how many rescues settled for this loan, and the last
 *   settlement's transaction, read from the pool's RescueSettled logs.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak256, parseAbi, toBytes, type PublicClient } from 'viem';

export const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');

export interface Deployments {
  pool: `0x${string}`;
  feed: `0x${string}`;
  file: string;
}

/** Reads DEPLOYMENTS_FILE or deployments/testnet.json. Null when missing or malformed. */
export function readDeployments(env: Record<string, string | undefined> = process.env, root = REPO_ROOT): Deployments | null {
  const file = env['DEPLOYMENTS_FILE']?.trim() || join(root, 'deployments', 'testnet.json');
  if (!existsSync(file)) return null;
  try {
    const j = JSON.parse(readFileSync(file, 'utf8')) as { chainId?: number; contracts?: Record<string, string> };
    if (j.chainId !== 296) return null;
    const pool = j.contracts?.['LendingPool'];
    const feed = j.contracts?.['SimulatedFeed'];
    const ok = (a: unknown): a is `0x${string}` => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);
    return ok(pool) && ok(feed) ? { pool, feed, file } : null;
  } catch {
    return null;
  }
}

const abi = parseAbi([
  'function loanCount() view returns (uint256)',
  'function getLoan(uint256 loanId) view returns ((address borrower, uint256 collateral, uint256 debt, (uint16 maxRescueFeeBps, uint256 targetHF, bool autoAccept, uint256 autoAcceptHF, address delegate, uint256 perCommandTopUp) mandate, uint256 reserve, uint256 openRoundId))',
]);

type Reader = Pick<PublicClient, 'readContract'>;

/**
 * Newest open loan whose delegate is `agent`, else whose borrower is `borrower`. Scans at most
 * `scan` loans back from loanCount. Returns null when none match.
 */
export async function findDemoLoan(
  client: Reader,
  pool: `0x${string}`,
  agent: string,
  borrower: string | null,
  scan = 60,
): Promise<{ loanId: string; why: 'delegate' | 'borrower' } | null> {
  const count = (await client.readContract({ address: pool, abi, functionName: 'loanCount' })) as bigint;
  const ids: bigint[] = [];
  for (let id = count; id >= 1n && ids.length < scan; id -= 1n) ids.push(id);
  let byBorrower: string | null = null;
  for (let i = 0; i < ids.length; i += 10) {
    const batch = ids.slice(i, i + 10);
    const loans = await Promise.all(batch.map((id) => client.readContract({ address: pool, abi, functionName: 'getLoan', args: [id] })));
    for (let j = 0; j < batch.length; j++) {
      const l = loans[j] as { borrower: string; debt: bigint; mandate: { delegate: string } };
      if (l.debt === 0n) continue;
      if (l.mandate.delegate.toLowerCase() === agent.toLowerCase()) return { loanId: batch[j]!.toString(), why: 'delegate' };
      if (!byBorrower && borrower && l.borrower.toLowerCase() === borrower.toLowerCase()) byBorrower = batch[j]!.toString();
    }
  }
  return byBorrower ? { loanId: byBorrower, why: 'borrower' } : null;
}

export const RESCUE_SETTLED_TOPIC = keccak256(toBytes('RescueSettled(uint256,uint256,address,uint16,uint256,uint256,uint256)'));

const topicOf = (n: bigint | string) => `0x${BigInt(n).toString(16).padStart(64, '0')}`;

interface MirrorLog {
  topics?: string[];
  transaction_hash?: string;
  timestamp?: string;
}

/**
 * Facts from the Hedera mirror node about this loan's settled rescues. Empty on any failure: the
 * call never waits on history.
 */
export async function mirrorRescueFacts(
  mirrorUrl: string,
  pool: string,
  loanId: string,
  o: { fetchImpl?: typeof fetch; timeoutMs?: number; now?: () => number } = {},
): Promise<string[]> {
  const f = o.fetchImpl ?? globalThis.fetch;
  // The mirror node only filters by topic inside a timestamp range of at most 7 days.
  const nowS = Math.floor((o.now ?? Date.now)() / 1000);
  const range = `timestamp=gte:${nowS - 6 * 86_400}&timestamp=lte:${nowS}`;
  const url = `${mirrorUrl.replace(/\/+$/, '')}/api/v1/contracts/${pool}/results/logs?topic0=${RESCUE_SETTLED_TOPIC}&${range}&order=desc&limit=100`;
  try {
    const res = await f(url, { signal: AbortSignal.timeout(o.timeoutMs ?? 1500), headers: { accept: 'application/json' } });
    if (!res.ok) return [];
    const j = (await res.json()) as { logs?: MirrorLog[] };
    const mine = (j.logs ?? []).filter((l) => l.topics?.[2]?.toLowerCase() === topicOf(loanId));
    if (!mine.length) return [`The Hedera mirror node shows no settled rescue for loan ${loanId} in the last 6 days.`];
    const last = mine[0]!;
    const when = last.timestamp ? new Date(Number(last.timestamp.split('.')[0]) * 1000).toISOString().replace('T', ' ').slice(0, 16) : null;
    const tail = last.transaction_hash ? last.transaction_hash.replace(/^0x/, '').slice(-4) : null;
    return [
      `The Hedera mirror node shows ${mine.length === 1 ? 'one settled rescue' : `${mine.length} settled rescues`} for loan ${loanId}.`,
      ...(when ? [`The last one settled at ${when} UTC${tail ? `, transaction hash ending ${tail}` : ''}.`] : []),
    ];
  } catch {
    return [];
  }
}
