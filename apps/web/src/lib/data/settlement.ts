/**
 * Finds a round's RescueSettled event through the mirror node, so the Saved_Counter shows the
 * settlement tx even when another account (the Settler, auto-accept) settled it (Req 12.8).
 */
import { decodeEventLog, encodeEventTopics, numberToHex, pad, parseAbi } from 'viem';
import { poolWriteAbi } from '../live/executor';

export interface Settlement {
  txHash: `0x${string}`;
  feeBps: number;
  repay: bigint;
  collateralOut: bigint;
  winner: `0x${string}`;
}

type FetchJson = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface MirrorLog {
  data?: string;
  topics?: string[];
  transaction_hash?: string;
}

export function settlementQueryUrl(mirrorUrl: string, pool: string, roundId: bigint): string {
  const [topic0] = encodeEventTopics({ abi: poolWriteAbi, eventName: 'RescueSettled' });
  const topic1 = pad(numberToHex(roundId), { size: 32 });
  const q = new URLSearchParams({ topic0: topic0!, topic1, limit: '1', order: 'desc' });
  return `${mirrorUrl.replace(/\/$/, '')}/api/v1/contracts/${pool}/results/logs?${q.toString()}`;
}

export async function findRescueSettlement(
  mirrorUrl: string,
  pool: string,
  roundId: bigint,
  fetchJson: FetchJson = (u) => fetch(u),
): Promise<Settlement | null> {
  const res = await fetchJson(settlementQueryUrl(mirrorUrl, pool, roundId));
  if (!res.ok) throw new Error(`mirror node ${res.status}`);
  const body = (await res.json()) as { logs?: MirrorLog[] };
  for (const log of body.logs ?? []) {
    if (!log.data || !log.topics?.length || !log.transaction_hash) continue;
    try {
      const ev = decodeEventLog({
        abi: poolWriteAbi,
        data: log.data as `0x${string}`,
        topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
      });
      if (ev.eventName !== 'RescueSettled') continue;
      const a = ev.args as { roundId: bigint; winner: `0x${string}`; feeBps: number; repay: bigint; collateralOut: bigint };
      if (a.roundId !== roundId) continue;
      return { txHash: log.transaction_hash.slice(0, 66) as `0x${string}`, feeBps: Number(a.feeBps), repay: a.repay, collateralOut: a.collateralOut, winner: a.winner.toLowerCase() as `0x${string}` };
    } catch {
      // malformed log, skip
    }
  }
  return null;
}

/** A settled Liquidation_Auction (LiquidationSettled) or Backstop_Liquidation (BackstopLiquidation). */
export interface LiquidationSettlement {
  txHash: `0x${string}`;
  backstop: boolean;
  /** Winning discount in bps; Max_Bonus (1000) for a backstop. */
  discountBps: number;
  repay: bigint;
  seized: bigint;
  /** Collateral sent to the borrower in the settlement tx (Req 15.5). Always 0 for a backstop. */
  borrowerRefund: bigint;
}

export const liquidationEventsAbi = parseAbi([
  'event LiquidationSettled(uint256 indexed roundId, uint256 indexed loanId, address indexed winner, uint16 discountBps, uint256 repay, uint256 seized, uint256 borrowerRefund, uint256 protocolFee)',
  'event BackstopLiquidation(uint256 indexed roundId, uint256 indexed loanId, address indexed liquidator, uint256 repay, uint256 seized, uint256 borrowerRefund)',
]);

/** Mirror-node log query for one liquidation event of a round. */
export function liquidationQueryUrl(mirrorUrl: string, pool: string, roundId: bigint, eventName: 'LiquidationSettled' | 'BackstopLiquidation'): string {
  const [topic0] = encodeEventTopics({ abi: liquidationEventsAbi, eventName });
  const topic1 = pad(numberToHex(roundId), { size: 32 });
  const q = new URLSearchParams({ topic0: topic0!, topic1, limit: '1', order: 'desc' });
  return `${mirrorUrl.replace(/\/$/, '')}/api/v1/contracts/${pool}/results/logs?${q.toString()}`;
}

/** Finds how a Liquidation_Auction ended: auction settlement first, then the backstop. Null if neither yet. */
export async function findLiquidationSettlement(
  mirrorUrl: string,
  pool: string,
  roundId: bigint,
  fetchJson: FetchJson = (u) => fetch(u),
): Promise<LiquidationSettlement | null> {
  for (const eventName of ['LiquidationSettled', 'BackstopLiquidation'] as const) {
    const res = await fetchJson(liquidationQueryUrl(mirrorUrl, pool, roundId, eventName));
    if (!res.ok) throw new Error(`mirror node ${res.status}`);
    const body = (await res.json()) as { logs?: MirrorLog[] };
    for (const log of body.logs ?? []) {
      if (!log.data || !log.topics?.length || !log.transaction_hash) continue;
      try {
        const ev = decodeEventLog({ abi: liquidationEventsAbi, data: log.data as `0x${string}`, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] });
        const a = ev.args as { roundId: bigint; repay: bigint; seized: bigint; borrowerRefund: bigint; discountBps?: number };
        if (a.roundId !== roundId) continue;
        const backstop = ev.eventName === 'BackstopLiquidation';
        return {
          txHash: log.transaction_hash.slice(0, 66) as `0x${string}`,
          backstop,
          discountBps: backstop ? 1000 : Number(a.discountBps),
          repay: a.repay,
          seized: a.seized,
          borrowerRefund: a.borrowerRefund,
        };
      } catch {
        // malformed log, skip
      }
    }
  }
  return null;
}
