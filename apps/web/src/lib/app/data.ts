'use client';

/**
 * Live reads for the app: balances, the visitor's loans, one loan with its rescue round, the market,
 * and activity from the mirror node. Everything polls the real Hedera testnet; nothing is mocked.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { decodeEventLog, type Address, type Hex } from 'viem';
import { APP, MIRROR_URL, PHASES, WAD, LT, feedAbi, poolAbi, tokenAbi, type Phase } from './config';
import { publicClient } from './wallet';

export interface Mandate {
  maxRescueFeeBps: number;
  targetHF: bigint;
  autoAccept: boolean;
  autoAcceptHF: bigint;
  delegate: Address;
  perCommandTopUp: bigint;
}

export interface LoanRow {
  id: bigint;
  borrower: Address;
  collateral: bigint;
  debt: bigint;
  reserve: bigint;
  mandate: Mandate;
  openRoundId: bigint;
  hf: bigint;
}

export interface BidRow {
  bidder: Address;
  committedAt: number;
  feeBps: number;
  status: number;
}

export interface RoundView {
  id: bigint;
  loanId: bigint;
  kind: number;
  state: number;
  phase: Phase;
  finalized: boolean;
  maxFeeBps: number;
  openedAt: number;
  endTime: number;
  revealEnd: number;
  consentEnd: number;
  targetHF: bigint;
  bids: BidRow[];
  winner: { found: boolean; index: number; bidder: Address; feeBps: number };
}

export interface Balances {
  hbar: bigint;
  tbtc: bigint;
  tusd: bigint;
}

export interface Market {
  price: bigint;
  crashActive: boolean;
  liquidity: bigint;
  loanCount: bigint;
}

/** Generic polling hook. Keeps the last good value on a failed read. */
export function usePoll<T>(fn: (() => Promise<T>) | null, ms: number, deps: unknown[]): { data: T | null; error: string | null; refresh: () => void; loading: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(fn));
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  useLayoutEffect(() => {
    fnRef.current = fn;
  });
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // New subject (e.g. another loan id): drop the old value during render, not in an effect.
  const depsKey = deps.map(String).join('|');
  const [seenKey, setSeenKey] = useState(depsKey);
  if (seenKey !== depsKey) {
    setSeenKey(depsKey);
    setData(null);
    setError(null);
    setLoading(Boolean(fn));
  }

  useEffect(() => {
    if (!fnRef.current) {
      setLoading(false);
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const f = fnRef.current;
      if (!f) return;
      try {
        const v = await f();
        if (!stopped) {
          setData(v);
          setError(null);
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? (err as { shortMessage?: string }).shortMessage ?? err.message : 'Read failed');
      } finally {
        if (!stopped) setLoading(false);
      }
      if (!stopped && ms > 0) timer = setTimeout(run, document.visibilityState === 'visible' ? ms : ms * 4);
    };
    void run();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, ms]);

  return { data, error, refresh, loading };
}

export async function readBalances(a: Address): Promise<Balances> {
  const [hbar, tbtc, tusd] = await Promise.all([
    publicClient.getBalance({ address: a }),
    publicClient.readContract({ address: APP.tbtc, abi: tokenAbi, functionName: 'balanceOf', args: [a] }),
    publicClient.readContract({ address: APP.tusd, abi: tokenAbi, functionName: 'balanceOf', args: [a] }),
  ]);
  return { hbar, tbtc, tusd };
}

export async function readMarket(): Promise<Market> {
  const [price, crashActive, liquidity, loanCount] = await Promise.all([
    publicClient.readContract({ address: APP.feed, abi: feedAbi, functionName: 'latestPrice' }),
    publicClient.readContract({ address: APP.feed, abi: feedAbi, functionName: 'crashActive' }),
    publicClient.readContract({ address: APP.pool, abi: poolAbi, functionName: 'availableLiquidity' }),
    publicClient.readContract({ address: APP.pool, abi: poolAbi, functionName: 'loanCount' }),
  ]);
  return { price, crashActive, liquidity, loanCount };
}

/** HF from the numbers, so a closed loan (debt 0) reads as "no debt" instead of a revert. */
export function hfOf(collateral: bigint, debt: bigint, price: bigint): bigint {
  if (debt === 0n) return 0n;
  return (((collateral * price) / WAD) * LT) / debt;
}

export async function readLoan(id: bigint, price?: bigint): Promise<LoanRow> {
  const [l, p] = await Promise.all([
    publicClient.readContract({ address: APP.pool, abi: poolAbi, functionName: 'getLoan', args: [id] }),
    price !== undefined ? Promise.resolve(price) : publicClient.readContract({ address: APP.feed, abi: feedAbi, functionName: 'latestPrice' }),
  ]);
  return {
    id,
    borrower: l.borrower,
    collateral: l.collateral,
    debt: l.debt,
    reserve: l.reserve,
    mandate: { ...l.mandate },
    openRoundId: l.openRoundId,
    hf: hfOf(l.collateral, l.debt, p),
  };
}

const loanIdsCache = new Map<string, { at: bigint; ids: bigint[] }>();

/**
 * The visitor's loans: scans loan ids once (in parallel batches), then only the new ones on later polls.
 * Borrowers never change, so the id list is cached per address for the session.
 */
export async function readMyLoans(owner: Address): Promise<LoanRow[]> {
  const [price, count] = await Promise.all([
    publicClient.readContract({ address: APP.feed, abi: feedAbi, functionName: 'latestPrice' }),
    publicClient.readContract({ address: APP.pool, abi: poolAbi, functionName: 'loanCount' }),
  ]);
  const key = owner.toLowerCase();
  const cached = loanIdsCache.get(key);
  const found = cached ? [...cached.ids] : [];
  const start = cached ? cached.at + 1n : 1n;
  const pending: bigint[] = [];
  for (let i = start; i <= count; i++) pending.push(i);
  for (let k = 0; k < pending.length; k += 12) {
    const batch = pending.slice(k, k + 12);
    const loans = await Promise.all(batch.map((i) => publicClient.readContract({ address: APP.pool, abi: poolAbi, functionName: 'getLoan', args: [i] })));
    loans.forEach((l, j) => {
      if (l.borrower.toLowerCase() === key) found.push(batch[j]!);
    });
  }
  loanIdsCache.set(key, { at: count, ids: found });
  const ids = [...found].sort((a, b) => (a > b ? -1 : 1));
  return Promise.all(ids.map((id) => readLoan(id, price)));
}

export async function readRound(roundId: bigint): Promise<RoundView> {
  const [r, phase, bids, w] = await Promise.all([
    publicClient.readContract({ address: APP.pool, abi: poolAbi, functionName: 'getRound', args: [roundId] }),
    publicClient.readContract({ address: APP.pool, abi: poolAbi, functionName: 'roundPhase', args: [roundId] }),
    publicClient.readContract({ address: APP.pool, abi: poolAbi, functionName: 'getBids', args: [roundId] }),
    publicClient.readContract({ address: APP.pool, abi: poolAbi, functionName: 'winningBid', args: [roundId] }),
  ]);
  return {
    id: roundId,
    loanId: r.loanId,
    kind: r.kind,
    state: r.state,
    phase: PHASES[phase] ?? 'none',
    finalized: r.finalized,
    maxFeeBps: r.maxFeeBps,
    openedAt: Number(r.openedAt),
    endTime: Number(r.endTime),
    revealEnd: Number(r.revealEnd),
    consentEnd: Number(r.consentEnd),
    targetHF: r.targetHF,
    bids: bids.map((b) => ({ bidder: b.bidder, committedAt: Number(b.committedAt), feeBps: b.feeBps, status: b.status })),
    winner: { found: w[0], index: w[1], bidder: w[2], feeBps: w[3] },
  };
}

export interface PoolEvent {
  name: string;
  args: Record<string, unknown>;
  txHash: Hex;
  timestamp: number;
  index: string;
}

interface MirrorLog {
  data: Hex;
  topics: Hex[];
  transaction_hash: Hex;
  timestamp: string;
  index: number;
  block_number: number;
}

/** The pool's newest events from the mirror node, decoded. */
export async function poolLogs(limit = 100): Promise<PoolEvent[]> {
  const res = await fetch(`${MIRROR_URL}/api/v1/contracts/${APP.pool}/results/logs?order=desc&limit=${Math.min(100, limit)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Mirror node answered ${res.status}`);
  const body = (await res.json()) as { logs: MirrorLog[]; links?: { next?: string | null } };
  let logs = body.logs;
  let next = body.links?.next;
  while (next && logs.length < limit) {
    const more = await fetch(`${MIRROR_URL}${next}`, { cache: 'no-store' });
    if (!more.ok) break;
    const b = (await more.json()) as { logs: MirrorLog[]; links?: { next?: string | null } };
    logs = logs.concat(b.logs);
    next = b.links?.next;
  }
  const out: PoolEvent[] = [];
  for (const log of logs) {
    const topics = log.topics.filter(Boolean);
    if (!topics.length) continue;
    try {
      const ev = decodeEventLog({ abi: poolAbi, data: log.data && log.data !== '0x' ? log.data : '0x', topics: topics as [Hex, ...Hex[]], strict: false });
      out.push({ name: ev.eventName, args: (ev.args ?? {}) as Record<string, unknown>, txHash: log.transaction_hash, timestamp: Number(log.timestamp.split('.')[0]), index: `${log.block_number}-${log.index}` });
    } catch {
      // an event this app does not show
    }
  }
  return out;
}

/** Formats a WAD amount with `digits` decimals, rounded down. */
export function fmt(v: bigint, digits = 2): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const scale = 10n ** BigInt(digits);
  const scaled = (abs * scale) / WAD;
  const whole = (scaled / scale).toLocaleString('en-US');
  const frac = digits > 0 ? '.' + (scaled % scale).toString().padStart(digits, '0') : '';
  return `${neg ? '-' : ''}${whole}${frac}`;
}

/** HBAR from weibars (18 decimals on the relay). */
export const fmtHbar = (weibar: bigint, digits = 2) => fmt(weibar, digits);

export function fmtHf(hf: bigint): string {
  if (hf === 0n) return '—';
  if (hf > 100n * WAD) return '∞';
  return fmt(hf, 2);
}

/** Price at which the loan's HF hits `hf`. */
export function priceAtHf(collateral: bigint, debt: bigint, hf: bigint): bigint {
  if (collateral === 0n) return 0n;
  return (hf * debt * WAD) / (collateral * LT);
}

export type HfTone = 'safe' | 'watch' | 'danger' | 'none';
export function hfTone(hf: bigint): HfTone {
  if (hf === 0n) return 'none';
  if (hf < 105n * 10n ** 16n) return 'danger';
  if (hf < 125n * 10n ** 16n) return 'watch';
  return 'safe';
}

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function ago(unix: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - unix));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const TESTED = 'soft-landing:stress-tested:';
export function markStressTested(a: string) {
  try {
    window.localStorage.setItem(TESTED + a.toLowerCase(), '1');
  } catch {
    // ignore
  }
}
export function hasStressTested(a: string): boolean {
  try {
    return window.localStorage.getItem(TESTED + a.toLowerCase()) === '1';
  } catch {
    return false;
  }
}
