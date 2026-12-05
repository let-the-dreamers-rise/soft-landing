/**
 * Builds the Dec 3, 2026 Crash_Replay dataset from public mainnet logs (Requirement 17).
 * READ-ONLY: only eth_getLogs, eth_getBlockByNumber and eth_call. No key, no transaction.
 *
 * 1. Finds the first and last block of Dec 3, 2026 (UTC) on Base, Ethereum and Arbitrum.
 * 2. Reads every Morpho Blue Liquidate on Base and every Aave v3 LiquidationCall on the three chains.
 * 3. Values each liquidation's repaid debt in USD (stablecoins at $1, others with the Aave oracle).
 * 4. Finds the busiest two hours across all of them and documents its start and end blocks per chain.
 * 5. Writes apps/web/src/data/crashReplay.json for the Cockpit_UI.
 *
 * Usage: pnpm --filter @soft-landing/services crash:replay
 * RPC overrides: BASE_RPC_URL, ETHEREUM_RPC_URL, ARBITRUM_RPC_URL.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPublicClient, erc20Abi, http, parseAbi, type Address, type PublicClient } from 'viem';
import { arbitrum, base, mainnet } from 'viem/chains';
import {
  AAVE_LIQUIDATION_CALL,
  AAVE_V3_POOL,
  busiestWindow,
  MORPHO_BLUE_BASE,
  MORPHO_CBBTC_USDC_BASE,
  MORPHO_LIQUIDATE,
  oracleUsd,
  stableUsd,
  summarise,
  type ChainKey,
  type Liquidation,
} from '../src/replay/crashReplay.js';
import { REPO_ROOT, writeJson } from './lib.js';

const DAY_START = Date.UTC(2026, 11, 3) / 1000;
const DAY_END = Date.UTC(2026, 11, 4) / 1000 - 1;
const WINDOW_SEC = 2 * 3600;
const STABLES = new Set(['USDC', 'USDT', 'DAI', 'USDC.e', 'USDbC', 'USDS', 'PYUSD', 'GHO', 'USDe']);

const client = (chain: Parameters<typeof createPublicClient>[0]['chain'], url: string) =>
  createPublicClient({ chain, transport: http(url, { retryCount: 0, timeout: 30_000 }) }) as PublicClient;

/**
 * Per chain: `logs` serves eth_getLogs over wide ranges (and returns blockTimestamp in each log),
 * `blocks` serves historical eth_getBlockByNumber for the day boundaries.
 */
const CHAINS: Record<ChainKey, { client: PublicClient; blocks: PublicClient; step: bigint }> = {
  base: { client: client(base, process.env['BASE_RPC_URL'] ?? 'https://base-rpc.publicnode.com'), blocks: client(base, process.env['BASE_BLOCKS_RPC_URL'] ?? 'https://base.drpc.org'), step: 49_999n },
  ethereum: { client: client(mainnet, process.env['ETHEREUM_RPC_URL'] ?? 'https://rpc.mevblocker.io'), blocks: client(mainnet, process.env['ETHEREUM_BLOCKS_RPC_URL'] ?? 'https://rpc.mevblocker.io'), step: 2_000n },
  arbitrum: { client: client(arbitrum, process.env['ARBITRUM_RPC_URL'] ?? 'https://arb1.arbitrum.io/rpc'), blocks: client(arbitrum, process.env['ARBITRUM_BLOCKS_RPC_URL'] ?? 'https://arb1.arbitrum.io/rpc'), step: 20_000n },
};

const MORPHO_ABI = parseAbi(['function idToMarketParams(bytes32 id) view returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)']);
const AAVE_ABI = parseAbi(['function ADDRESSES_PROVIDER() view returns (address)', 'function getPriceOracle() view returns (address)', 'function getAssetPrice(address asset) view returns (uint256)']);

/** First block with timestamp >= ts: interpolation from the head, then binary search in a small bracket. */
async function blockAt(client: PublicClient, ts: number): Promise<bigint> {
  const head = await rpc(() => client.getBlock());
  const probe = await rpc(() => client.getBlock({ blockNumber: head.number - 10_000n }));
  const secPerBlock = Number(head.timestamp - probe.timestamp) / 10_000;
  let guess = head.number - BigInt(Math.ceil((Number(head.timestamp) - ts) / secPerBlock));
  // Widen a bracket around the guess until it contains ts.
  let span = 2_000n;
  let lo = guess - span;
  let hi = guess + span;
  for (;;) {
    const [a, b] = [await rpc(() => client.getBlock({ blockNumber: lo })), await rpc(() => client.getBlock({ blockNumber: hi > head.number ? head.number : hi }))];
    if (Number(a.timestamp) < ts && Number(b.timestamp) >= ts) break;
    span *= 2n;
    lo = guess - span;
    hi = guess + span;
    if (hi > head.number) hi = head.number;
  }
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    const b = await rpc(() => client.getBlock({ blockNumber: mid }));
    if (Number(b.timestamp) < ts) lo = mid + 1n;
    else hi = mid;
  }
  return lo;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isRateLimit(e: unknown): boolean {
  const s = String((e as { details?: string; status?: number })?.details ?? e) + String((e as { status?: number })?.status ?? '');
  return /429|rate limit|request limit|too many|took too long|timed? ?out|fetch failed|ECONNRESET|50[234]/i.test(s + String((e as Error)?.message ?? ''));
}

/** Runs one RPC call at most every ~300 ms, waiting out rate limits instead of failing. */
let last = 0;
async function rpc<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const wait = last + 300 - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    try {
      return await fn();
    } catch (e) {
      if (!isRateLimit(e) || attempt > 20) throw e;
      console.warn(`retry ${attempt + 1}: ${String((e as Error).message).split('\n')[0]}`);
      await sleep(1000 * Math.min(30, 2 ** Math.min(attempt, 5)));
    }
  }
}

async function logsInRange<T>(chain: ChainKey, fetchRange: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint): Promise<T[]> {
  const out: T[] = [];
  let step = CHAINS[chain].step;
  for (let a = from; a <= to; ) {
    const b = a + step - 1n > to ? to : a + step - 1n;
    try {
      out.push(...(await rpc(() => fetchRange(a, b))));
      a = b + 1n;
    } catch (e) {
      // Only a range error shrinks the range; rate limits are retried inside rpc().
      if (step <= 100n) throw e;
      step /= 2n;
    }
  }
  return out;
}

const tokenInfo = new Map<string, { symbol: string; decimals: number }>();
async function token(client: PublicClient, chain: ChainKey, address: Address) {
  const key = `${chain}:${address.toLowerCase()}`;
  let t = tokenInfo.get(key);
  if (!t) {
    const symbol = await rpc(() => client.readContract({ address, abi: erc20Abi, functionName: 'symbol' }));
    const decimals = await rpc(() => client.readContract({ address, abi: erc20Abi, functionName: 'decimals' }));
    t = { symbol, decimals };
    tokenInfo.set(key, t);
  }
  return t;
}

const blockTime = new Map<string, number>();
async function timestampOf(client: PublicClient, chain: ChainKey, block: bigint, log?: { blockTimestamp?: unknown }): Promise<number> {
  const fromLog = log?.blockTimestamp;
  // Some RPCs (arb1) leave blockTimestamp empty or zero; only trust a value inside the day.
  const fromLogTs = typeof fromLog === 'bigint' || typeof fromLog === 'number' ? Number(fromLog) : typeof fromLog === 'string' && /^0x[0-9a-f]+$/i.test(fromLog) ? Number(BigInt(fromLog)) : NaN;
  if (fromLogTs >= DAY_START && fromLogTs <= DAY_END) return fromLogTs;
  const key = `${chain}:${block}`;
  let t = blockTime.get(key);
  if (t === undefined) {
    t = Number((await rpc(() => client.getBlock({ blockNumber: block }))).timestamp);
    blockTime.set(key, t);
  }
  return t;
}

const RAW_CACHE = resolve(REPO_ROOT, 'services/cache/crash-raw.json');

async function main() {
  if (process.argv.includes('--from-cache')) {
    const cached = JSON.parse(readFileSync(RAW_CACHE, 'utf8')) as { ranges: Record<ChainKey, { from: string; to: string }>; all: Liquidation[] };
    const ranges = Object.fromEntries(Object.entries(cached.ranges).map(([k, v]) => [k, { from: BigInt(v.from), to: BigInt(v.to) }])) as Record<ChainKey, { from: bigint; to: bigint }>;
    // Repair timestamps a previous run could not read from the log.
    for (const l of cached.all) {
      if (l.timestamp < DAY_START || l.timestamp > DAY_END) l.timestamp = await timestampOf(CHAINS[l.chain].blocks, l.chain, BigInt(l.block));
    }
    writeJson(RAW_CACHE, { ranges: cached.ranges, all: cached.all });
    return aggregate(ranges, cached.all);
  }
  const ranges = {} as Record<ChainKey, { from: bigint; to: bigint }>;
  for (const chain of Object.keys(CHAINS) as ChainKey[]) {
    const c = CHAINS[chain].blocks;
    ranges[chain] = { from: await blockAt(c, DAY_START), to: (await blockAt(c, DAY_END + 1)) - 1n };
    console.log(`${chain}: Dec 3 UTC = blocks ${ranges[chain].from}..${ranges[chain].to}`);
  }

  const all: Liquidation[] = [];
  const archive: Partial<Record<ChainKey, boolean>> = {};
  const latestPrice = new Map<string, bigint>();

  // Morpho Blue on Base, cbBTC/USDC market.
  {
    const c = CHAINS.base.client;
    const params = await rpc(() => c.readContract({ address: MORPHO_BLUE_BASE, abi: MORPHO_ABI, functionName: 'idToMarketParams', args: [MORPHO_CBBTC_USDC_BASE] }));
    const loan = await token(c, 'base', params[0]);
    const coll = await token(c, 'base', params[1]);
    console.log(`Morpho market ${MORPHO_CBBTC_USDC_BASE}: ${coll.symbol}/${loan.symbol} lltv ${Number(params[4]) / 1e16}%`);
    if (loan.symbol !== 'USDC' || coll.symbol !== 'cbBTC') throw new Error('Morpho market id is not cbBTC/USDC');
    const logs = await logsInRange('base', (fromBlock, toBlock) => c.getLogs({ address: MORPHO_BLUE_BASE, event: MORPHO_LIQUIDATE, args: { id: MORPHO_CBBTC_USDC_BASE }, fromBlock, toBlock }), ranges.base.from, ranges.base.to);
    for (const l of logs) {
      all.push({ chain: 'base', protocol: 'morpho', market: 'cbBTC/USDC', block: Number(l.blockNumber), timestamp: await timestampOf(CHAINS.base.blocks, 'base', l.blockNumber, l as { blockTimestamp?: unknown }), txHash: l.transactionHash, borrower: l.args.borrower!, repaidUsd: stableUsd(l.args.repaidAssets!, loan.decimals), pricing: 'stablecoin-at-1usd' });
    }
    console.log(`Morpho cbBTC/USDC liquidations on Dec 3: ${logs.length}`);
  }

  // Aave v3 on each chain.
  for (const chain of Object.keys(CHAINS) as ChainKey[]) {
    const c = CHAINS[chain].client;
    const pool = AAVE_V3_POOL[chain];
    const provider = await rpc(() => c.readContract({ address: pool, abi: AAVE_ABI, functionName: 'ADDRESSES_PROVIDER' }));
    const oracle = await rpc(() => c.readContract({ address: provider, abi: AAVE_ABI, functionName: 'getPriceOracle' }));
    const logs = await logsInRange(chain, (fromBlock, toBlock) => c.getLogs({ address: pool, event: AAVE_LIQUIDATION_CALL, fromBlock, toBlock }), ranges[chain].from, ranges[chain].to);
    for (const l of logs) {
      const debt = await token(c, chain, l.args.debtAsset!);
      let repaidUsd: number;
      let pricing: Liquidation['pricing'] | undefined;
      if (STABLES.has(debt.symbol)) {
        repaidUsd = stableUsd(l.args.debtToCover!, debt.decimals);
        pricing = 'stablecoin-at-1usd';
      } else {
        let p: bigint | undefined;
        if (archive[chain] !== false) {
          try {
            p = await rpc(() => c.readContract({ address: oracle, abi: AAVE_ABI, functionName: 'getAssetPrice', args: [l.args.debtAsset!], blockNumber: l.blockNumber }));
            archive[chain] = true;
            pricing = 'oracle-at-block';
          } catch {
            // This RPC has no archive state: price every remaining asset at the current oracle price, labelled an estimate.
            archive[chain] = false;
          }
        }
        if (p === undefined) {
          const key = `${chain}:${l.args.debtAsset!}`;
          p = latestPrice.get(key) ?? (await rpc(() => c.readContract({ address: oracle, abi: AAVE_ABI, functionName: 'getAssetPrice', args: [l.args.debtAsset!] })));
          latestPrice.set(key, p);
          pricing = 'oracle-estimate';
        }
        repaidUsd = oracleUsd(l.args.debtToCover!, debt.decimals, p);
        pricing ??= 'oracle-estimate';
      }
      all.push({ chain, protocol: 'aave-v3', market: `${debt.symbol} debt`, block: Number(l.blockNumber), timestamp: await timestampOf(CHAINS[chain].blocks, chain, l.blockNumber, l as { blockTimestamp?: unknown }), txHash: l.transactionHash, borrower: l.args.user!, repaidUsd, pricing: pricing ?? 'oracle-estimate' });
    }
    console.log(`Aave v3 ${chain} liquidations on Dec 3: ${logs.length}`);
  }

  writeJson(RAW_CACHE, { ranges: Object.fromEntries(Object.entries(ranges).map(([k, v]) => [k, { from: v.from.toString(), to: v.to.toString() }])), all });
  return aggregate(ranges, all);
}

function aggregate(ranges: Record<ChainKey, { from: bigint; to: bigint }>, all: Liquidation[]) {
  for (const chain of Object.keys(CHAINS) as ChainKey[]) {
    const hours = new Map<number, number>();
    for (const l of all.filter((x) => x.chain === chain)) hours.set(new Date(l.timestamp * 1000).getUTCHours(), (hours.get(new Date(l.timestamp * 1000).getUTCHours()) ?? 0) + 1);
    console.log(`${chain} liquidations by UTC hour: ${[...hours.entries()].sort((a, b) => a[0] - b[0]).map(([h, n]) => `${h}h:${n}`).join(' ')}`);
  }
  const w = busiestWindow(all, WINDOW_SEC);
  // Window block range per chain: the first and last liquidation block inside the two hours.
  const blocksFor = (chain: ChainKey) => {
    const inW = all.filter((l) => l.chain === chain && l.timestamp >= w.startTs && l.timestamp < w.endTs).map((l) => l.block);
    return inW.length ? { from: Math.min(...inW), to: Math.max(...inW) } : { from: 0, to: -1 };
  };
  const wb = { base: blocksFor('base'), ethereum: blocksFor('ethereum'), arbitrum: blocksFor('arbitrum') };

  const summaries = [
    summarise({ key: 'morpho-base', label: 'Morpho Blue cbBTC/USDC (Base)', chain: 'base', contract: MORPHO_BLUE_BASE, fromBlock: wb.base.from, toBlock: wb.base.to, items: all.filter((l) => l.protocol === 'morpho') }),
    ...(['ethereum', 'base', 'arbitrum'] as const).map((chain) =>
      summarise({ key: `aave-${chain}`, label: `Aave v3 (${chain[0]!.toUpperCase()}${chain.slice(1)})`, chain, contract: AAVE_V3_POOL[chain], fromBlock: wb[chain].from, toBlock: wb[chain].to, items: all.filter((l) => l.protocol === 'aave-v3' && l.chain === chain) }),
    ),
  ];
  const dayTotals = (['morpho', 'aave-v3'] as const).map((p) => ({ protocol: p, count: all.filter((l) => l.protocol === p).length, totalUsd: all.filter((l) => l.protocol === p).reduce((s, l) => s + l.repaidUsd, 0) }));

  const out = {
    generatedAt: new Date().toISOString(),
    method: 'Read-only eth_getLogs over Dec 3 2026 UTC; busiest 2-hour window by USD of debt repaid. Values are repaid debt, not collateral seized.',
    window: { startUtc: new Date(w.startTs * 1000).toISOString(), endUtc: new Date(w.endTs * 1000).toISOString(), blocks: wb },
    dayRange: Object.fromEntries(Object.entries(ranges).map(([k, v]) => [k, { from: Number(v.from), to: Number(v.to) }])),
    summaries,
    dayTotals,
    sentora: {
      source: 'https://blockster.com/sentora-defi-liquidations-171-million-cryptography-warning',
      liquidatedTwoHoursUsd: 171_000_000,
      morphoCbbtcUsdcUsd: 92_100_000,
      hfBelow11: { fromUsd: 5_310_000_000, peakUsd: 6_350_000_000, backToUsd: 5_450_000_000 },
    },
  };
  writeJson(resolve(REPO_ROOT, 'apps/web/src/data/crashReplay.json'), out);
  console.log(JSON.stringify({ window: out.window, summaries: summaries.map((s) => [s.label, s.count, Math.round(s.totalUsd)]) }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
