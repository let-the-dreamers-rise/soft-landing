import { WAD } from '@soft-landing/core';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import { describe, expect, it } from 'vitest';
import { poolWriteAbi } from '../live/executor';
import { findLiquidationSettlement, findRescueSettlement, liquidationEventsAbi, liquidationQueryUrl, settlementQueryUrl } from './settlement';

const POOL = '0x0000000000000000000000000000000000000abc';
const WINNER = '0x00000000000000000000000000000000000000a1';
const TX = `0x${'cd'.repeat(32)}`;

function log(roundId: bigint) {
  const topics = encodeEventTopics({ abi: poolWriteAbi, eventName: 'RescueSettled', args: { roundId, loanId: 7n, winner: WINNER } });
  const data = encodeAbiParameters(
    [{ type: 'uint16' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
    [45, 5_000n * WAD, 10n ** 17n, 0n],
  );
  return { data, topics, transaction_hash: TX };
}

describe('findRescueSettlement', () => {
  it('builds a mirror logs query filtered by event and round', () => {
    const url = new URL(settlementQueryUrl('https://testnet.mirrornode.hedera.com/', POOL, 12n));
    expect(url.pathname).toBe(`/api/v1/contracts/${POOL}/results/logs`);
    expect(url.searchParams.get('topic1')).toBe(`0x${'0'.repeat(62)}0c`);
    expect(url.searchParams.get('topic0')).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('decodes the settlement for the round', async () => {
    const s = await findRescueSettlement('https://m', POOL, 12n, async () => ({ ok: true, status: 200, json: async () => ({ logs: [log(12n)] }) }));
    expect(s).toEqual({ txHash: TX, feeBps: 45, repay: 5_000n * WAD, collateralOut: 10n ** 17n, winner: WINNER });
  });

  it('returns null when there is none, skips other rounds and junk, and throws on HTTP errors', async () => {
    const reply = (logs: unknown[]) => async () => ({ ok: true, status: 200, json: async () => ({ logs }) });
    expect(await findRescueSettlement('https://m', POOL, 12n, reply([]))).toBeNull();
    expect(await findRescueSettlement('https://m', POOL, 12n, reply([log(13n), { data: '0x', topics: ['0x01'], transaction_hash: TX }]))).toBeNull();
    await expect(findRescueSettlement('https://m', POOL, 12n, async () => ({ ok: false, status: 503, json: async () => ({}) }))).rejects.toThrow('503');
  });
});

describe('findLiquidationSettlement', () => {
  const liqLog = (roundId: bigint) => {
    const topics = encodeEventTopics({ abi: liquidationEventsAbi, eventName: 'LiquidationSettled', args: { roundId, loanId: 7n, winner: WINNER } });
    const data = encodeAbiParameters(
      [{ type: 'uint16' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
      [358, 38_400n * WAD, 9n * 10n ** 17n, 5n * 10n ** 16n, 0n],
    );
    return { data, topics, transaction_hash: TX };
  };
  const backstopLog = (roundId: bigint) => {
    const topics = encodeEventTopics({ abi: liquidationEventsAbi, eventName: 'BackstopLiquidation', args: { roundId, loanId: 7n, liquidator: WINNER } });
    const data = encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }], [38_400n * WAD, 10n ** 18n, 0n]);
    return { data, topics, transaction_hash: TX };
  };

  it('decodes an auction settlement with its Borrower_Refund', async () => {
    const s = await findLiquidationSettlement('https://m', POOL, 3n, async (u) => ({
      ok: true,
      status: 200,
      json: async () => ({ logs: u.includes(liquidationQueryUrl('https://m', POOL, 3n, 'LiquidationSettled').split('?')[1]!) ? [liqLog(3n)] : [] }),
    }));
    expect(s).toEqual({ txHash: TX, backstop: false, discountBps: 358, repay: 38_400n * WAD, seized: 9n * 10n ** 17n, borrowerRefund: 5n * 10n ** 16n });
  });

  it('falls back to the backstop event, refund 0', async () => {
    const backstopQuery = liquidationQueryUrl('https://m', POOL, 3n, 'BackstopLiquidation').split('?')[1]!;
    const s = await findLiquidationSettlement('https://m', POOL, 3n, async (u) => ({
      ok: true,
      status: 200,
      json: async () => ({ logs: u.includes(backstopQuery) ? [backstopLog(3n)] : [] }),
    }));
    expect(s).toMatchObject({ backstop: true, discountBps: 1000, borrowerRefund: 0n });
    expect(await findLiquidationSettlement('https://m', POOL, 4n, async () => ({ ok: true, status: 200, json: async () => ({ logs: [] }) }))).toBeNull();
  });
});
