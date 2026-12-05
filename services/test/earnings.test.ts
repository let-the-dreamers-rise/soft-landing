import { describe, expect, it } from 'vitest';
import { WAD, lendingPoolAbi } from '@soft-landing/core';
import { encodeEventTopics, encodeAbiParameters, type Hex } from 'viem';
import { EarningsWatcher, decodeSettled, earningsEntry, tusdWeiToUsdMicros } from '../src/agents/earnings.js';
import { buildLedgerEntry, ProjectAccounts, type LedgerEntryInput } from '../src/agents/ledger.js';

const WINNER = '0x00000000000000000000000000000000000000a1';
const TX = `0x${'ab'.repeat(32)}` as Hex;

function rescueLog(roundId: bigint, repay: bigint, collateralOut: bigint) {
  const topics = encodeEventTopics({ abi: lendingPoolAbi, eventName: 'RescueSettled', args: { roundId, loanId: 1n, winner: WINNER } }) as Hex[];
  const data = encodeAbiParameters([{ type: 'uint16' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }], [30, repay, collateralOut, 0n]);
  return { data, topics, transactionHash: TX };
}
function liqLog(roundId: bigint) {
  const topics = encodeEventTopics({ abi: lendingPoolAbi, eventName: 'LiquidationSettled', args: { roundId, loanId: 1n, winner: WINNER } }) as Hex[];
  const data = encodeAbiParameters(
    [{ type: 'uint16' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
    [358, 38_400n * WAD, 9n * 10n ** 17n, 5n * 10n ** 16n, 0n],
  );
  return { data, topics, transactionHash: TX };
}

describe('earnings entries (Requirements 18.1, 18.6)', () => {
  it('rescue revenue is the fee portion: collateral value minus repay', () => {
    // repay 16,297.79 tUSD, got 0.3302 tBTC at 49,500: worth 16,346.68, so revenue ~ 48.89 USD.
    const s = decodeSettled(rescueLog(1n, 16_297_786_720_321_931_589_540n, 330_235_961_221_876_714n))!;
    expect(s.kind).toBe('rescue');
    const e = earningsEntry(s, '0.0.5001', '0x00000000000000000000000000000000000000b0', 49_500n * WAD);
    expect(e).toMatchObject({ agent: '0.0.5001', action: 'rescue_fee', costs: 0n, txRef: TX, payer: '0x00000000000000000000000000000000000000b0' });
    expect(Number(e.revenue) / 1e6).toBeCloseTo(48.89, 1);
  });
  it('liquidation revenue uses the collateral net of the Borrower_Refund', () => {
    const s = decodeSettled(liqLog(2n))!;
    expect(s).toMatchObject({ kind: 'liquidation', received: 85n * 10n ** 16n });
    const e = earningsEntry(s, '0.0.5004', '0.0.1000', 46_000n * WAD);
    expect(e.action).toBe('liquidation_discount');
    expect(e.revenue).toBe(tusdWeiToUsdMicros((85n * 10n ** 16n * 46_000n) - 38_400n * WAD)); // 700 USD
  });
  it('a loss is a cost, never negative revenue', () => {
    const s = decodeSettled(rescueLog(3n, 1_000n * WAD, 10n ** 16n))!;
    const e = earningsEntry(s, '0.0.5001', '0.0.1', 50_000n * WAD);
    expect(e.revenue).toBe(0n);
    expect(e.costs).toBe(500_000_000n);
  });
  it('a judge loan (project borrower) is Builder_Funded, a visitor loan External', () => {
    const s = decodeSettled(rescueLog(4n, 1_000n * WAD, 3n * 10n ** 16n))!;
    const projects = new ProjectAccounts(['0x00000000000000000000000000000000000000b0']);
    expect(buildLedgerEntry(earningsEntry(s, '0.0.5001', '0x00000000000000000000000000000000000000B0', 50_000n * WAD), projects).revenueKind).toBe('builder_funded');
    expect(buildLedgerEntry(earningsEntry(s, '0.0.5001', '0x00000000000000000000000000000000000000c0', 50_000n * WAD), projects).revenueKind).toBe('external');
  });
});

describe('EarningsWatcher', () => {
  it('posts once per settlement, only for our agents, and advances the block cursor', async () => {
    const posted: LedgerEntryInput[] = [];
    const froms: bigint[] = [];
    const ours = new Map([[WINNER, { accountId: '0.0.5001', post: async (e: LedgerEntryInput) => void posted.push(e) }]]);
    const otherLog = { ...rescueLog(9n, WAD, WAD), topics: encodeEventTopics({ abi: lendingPoolAbi, eventName: 'RescueSettled', args: { roundId: 9n, loanId: 1n, winner: '0x00000000000000000000000000000000000000ff' } }) as Hex[] };
    const w = new EarningsWatcher(
      {
        agents: ours,
        getLogs: async (from) => {
          froms.push(from);
          return { logs: [rescueLog(5n, WAD, 3n * 10n ** 16n), rescueLog(5n, WAD, 3n * 10n ** 16n), otherLog], toBlock: 100n };
        },
        borrowerOf: async () => '0.0.42',
        price: async () => 50_000n * WAD,
      },
      90n,
    );
    expect(await w.tick()).toBe(1);
    expect(await w.tick()).toBe(0);
    expect(froms).toEqual([90n, 101n]);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ action: 'rescue_fee', payer: '0.0.42' });
  });
});
