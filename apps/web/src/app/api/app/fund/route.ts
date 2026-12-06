/**
 * POST /api/app/fund { address }: sends free testnet HBAR for gas to a visitor's wallet, so anyone can
 * use the app without finding a faucet first. Hedera testnet only, from a separate funder account
 * (FUNDER_PRIVATE_KEY, falling back to the judge key). Limits: one top-up per address per 12 h, three per
 * visitor per day, a daily HBAR budget, and no top-up for a wallet that already has enough.
 */
import { createPublicClient, createWalletClient, getAddress, http, isAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { HEDERA_TESTNET_CHAIN_ID, HEDERA_TESTNET_RPC_URL, hederaTestnet } from '@/lib/chain';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const HOUR = 3600_000;
const GRANT_HBAR = 8n;
const ENOUGH_HBAR = 4n;
const WEIBAR_PER_HBAR = 10n ** 18n;
const DAILY_BUDGET_HBAR = BigInt(Math.max(0, Number(process.env.APP_FUND_DAILY_HBAR ?? '250') || 250));

const byAddress = new Map<string, number>();
const byIp = new Map<string, number[]>();
let spent: { at: number; hbar: bigint }[] = [];

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

function funderKey(): `0x${string}` | null {
  const k = (process.env.FUNDER_PRIVATE_KEY || process.env.JUDGE_PRIVATE_KEY || '').trim();
  return /^0x[0-9a-fA-F]{64}$/.test(k) ? (k as `0x${string}`) : null;
}

export async function POST(req: Request): Promise<Response> {
  let address: `0x${string}`;
  try {
    const body = (await req.json()) as { address?: unknown };
    if (typeof body.address !== 'string' || !isAddress(body.address, { strict: false })) throw new Error();
    address = getAddress(body.address);
  } catch {
    return json({ message: 'Send a wallet address.' }, 400);
  }
  const key = funderKey();
  if (!key) return json({ message: 'The gas faucet is not configured on this deployment. Use portal.hedera.com/faucet.' }, 503);

  const now = Date.now();
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const last = byAddress.get(address);
  if (last && now - last < 12 * HOUR) return json({ message: 'This wallet got free test HBAR in the last 12 hours. That is plenty for dozens of actions.' }, 429);
  const recent = (byIp.get(ip) ?? []).filter((t) => now - t < 24 * HOUR);
  if (recent.length >= 3) return json({ message: 'Three wallets were funded from your connection today, the limit. Try tomorrow or use portal.hedera.com/faucet.' }, 429);
  spent = spent.filter((s) => now - s.at < 24 * HOUR);
  const used = spent.reduce((a, s) => a + s.hbar, 0n);
  if (used + GRANT_HBAR > DAILY_BUDGET_HBAR) return json({ message: "Today's free gas budget is used up. Use portal.hedera.com/faucet for testnet HBAR." }, 429);

  const transport = http(process.env.HEDERA_RPC_URL?.trim() || HEDERA_TESTNET_RPC_URL);
  const pub = createPublicClient({ chain: hederaTestnet, transport });
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport });
  try {
    if ((await pub.getChainId()) !== HEDERA_TESTNET_CHAIN_ID) return json({ message: 'RPC is not Hedera testnet.' }, 500);
    const balance = await pub.getBalance({ address });
    if (balance >= ENOUGH_HBAR * WEIBAR_PER_HBAR) return json({ message: 'This wallet already has enough testnet HBAR for gas.', skipped: true });
    byAddress.set(address, now);
    byIp.set(ip, [...recent, now]);
    spent.push({ at: now, hbar: GRANT_HBAR });
    const hash = await wallet.sendTransaction({ to: address, value: GRANT_HBAR * WEIBAR_PER_HBAR, account, chain: hederaTestnet });
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 45_000 });
    if (receipt.status !== 'success') throw new Error('transfer reverted');
    return json({ hash, hbar: GRANT_HBAR.toString(), message: `Sent ${GRANT_HBAR} test HBAR for gas.` });
  } catch (err) {
    byAddress.delete(address);
    const e = err as { shortMessage?: string; message?: string };
    return json({ message: `Could not send test HBAR: ${(e.shortMessage ?? e.message ?? 'unknown error').slice(0, 200)}` }, 502);
  }
}
