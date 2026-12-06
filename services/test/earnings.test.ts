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
  it('rescue revenue is repay x fee at the settlement price, independent of later prices', () => {
    // The live testnet rescue: repay 16,294.51 tUSD at 29 bps (rescueLog encodes feeBps 30 here).
    const s = decodeSettled(rescueLog(1n, 16_294_508_147_254_073_627_039n, 330_136_610_522_850_715n))!;
    expect(s.kind).toBe('rescue');
    const e = earningsEntry(s, '0.0.5001', '0x00000000000000000000000000000000000000b0');
    expect(e).toMatchObject({ agent: '0.0.5001', action: 'rescue_fee', costs: 0n, txRef: TX, payer: '0x00000000000000000000000000000000000000b0' });
    expect(e.revenue).toBe(48_883_524n); // 16,294.508 x 0.30 % = 48.88 USD
  });
  it('liquidation revenue uses the collateral net of the Borrower_Refund', () => {
    const s = decodeSettled(liqLog(2n))!;
    expect(s).toMatchObject({ kind: 'liquidation', seized: 9n * 10n ** 17n, received: 85n * 10n ** 16n });
    const e = earningsEntry(s, '0.0.5004', '0.0.1000');
    expect(e.action).toBe('liquidation_discount');
    // Settlement price = 38,400 x 1.1 / 0.9 = 46,933.33; 0.85 tBTC is worth 39,893.33; minus 38,400 repaid.
    expect(e.revenue).toBe(tusdWeiToUsdMicros((85n * 10n ** 16n * 38_400n * WAD * 11_000n) / (9n * 10n ** 17n * 10_000n) - 38_400n * WAD));
    expect(Number(e.revenue) / 1e6).toBeCloseTo(1493.33, 1);
  });
  it('a liquidation that received less than it repaid books a cost, never negative revenue', () => {
    const s = { kind: 'liquidation' as const, roundId: 3n, loanId: 1n, winner: WINNER as Hex, repay: 1_000n * WAD, seized: 10n ** 18n, received: 5n * 10n ** 17n, txHash: TX };
    const e = earningsEntry(s, '0.0.5001', '0.0.1');
    expect(e.revenue).toBe(0n);
    expect(e.costs).toBe(450_000_000n); // 0.5 tBTC at 1,100 = 550 tUSD, minus 1,000 repaid
  });
  it('a judge loan (project borrower) is Builder_Funded, a visitor loan External', () => {
    const s = decodeSettled(rescueLog(4n, 1_000n * WAD, 3n * 10n ** 16n))!;
    const projects = new ProjectAccounts(['0x00000000000000000000000000000000000000b0']);
    expect(buildLedgerEntry(earningsEntry(s, '0.0.5001', '0x00000000000000000000000000000000000000B0'), projects).revenueKind).toBe('builder_funded');
    expect(buildLedgerEntry(earningsEntry(s, '0.0.5001', '0x00000000000000000000000000000000000000c0'), projects).revenueKind).toBe('external');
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
