import { WAD } from '@soft-landing/core';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import type { CallEffect, LoanSnapshot } from '../voice/types';
import { createLiveExecutor, poolWriteAbi, revertReason, type PoolSender, type SentTx } from './executor';

const BORROWER = '0x00000000000000000000000000000000000000b0';
const POOL = '0x0000000000000000000000000000000000000001';
const HASH = `0x${'ab'.repeat(32)}` as const;

const snap = (over: Partial<LoanSnapshot> = {}): LoanSnapshot => ({
  loanId: '7',
  price: 60_000n * WAD,
  hf: 103n * 10n ** 16n,
  collateral: WAD,
  debt: 36_000n * WAD,
  maxBonusBps: 1000,
  mandate: { perCommandTopUp: WAD / 20n, reserveRemaining: WAD / 5n, delegate: '0xd1' },
  borrower: BORROWER,
  sender: '0xd1',
  round: { id: '12', phase: 'consent', endTime: 1, sealedCount: 3, drandRound: 2 },
  ...over,
});

function settledLog(): SentTx['logs'][number] {
  const topics = encodeEventTopics({ abi: poolWriteAbi, eventName: 'RescueSettled', args: { roundId: 12n, loanId: 7n, winner: '0x00000000000000000000000000000000000000a1' } });
  const data = encodeAbiParameters(
    [{ type: 'uint16' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
    [45, 5_000n * WAD, 10n ** 17n, 10n ** 14n],
  );
  return { address: POOL, data, topics: topics as `0x${string}`[] };
}

const ok = (logs: SentTx['logs'] = []): SentTx => ({ hash: HASH, status: 'success', logs });

const execute = (intent: 'add_collateral' | 'land_it', amountWei: bigint | null): Extract<CallEffect, { type: 'execute' }> => ({
  type: 'execute',
  intent: intent === 'land_it' ? { type: 'land_it' } : { type: 'add_collateral', amount: 0.05, asset: 'tBTC' },
  amountWei,
});

describe('live executor', () => {
  it('tops up through the delegate and returns the HashScan link and fresh state', async () => {
    const send = vi.fn<PoolSender>(async () => ok());
    const ex = createLiveExecutor({ loanId: '7', delegate: send, wallet: vi.fn(), readSnapshot: async () => snap() });
    const r = await ex.execute(execute('add_collateral', WAD / 20n));
    expect(send).toHaveBeenCalledWith({ functionName: 'topUp', args: [7n, WAD / 20n] });
    expect(r).toMatchObject({ ok: true, txId: HASH, hashscanUrl: `https://hashscan.io/testnet/transaction/${HASH}` });
    expect(r.ok && r.snapshot?.loanId).toBe('7');
  });

  it('accepts the current round and reports the settlement', async () => {
    const send = vi.fn<PoolSender>(async () => ok([settledLog()]));
    const onSettled = vi.fn();
    const ex = createLiveExecutor({ loanId: '7', delegate: send, wallet: vi.fn(), readSnapshot: async () => snap(), onSettled });
    const r = await ex.execute(execute('land_it', null));
    expect(send).toHaveBeenCalledWith({ functionName: 'accept', args: [12n] });
    expect(r.ok).toBe(true);
    expect(onSettled).toHaveBeenCalledWith({ txHash: HASH, repay: 5_000n * WAD, feeBps: 45, collateralOut: 10n ** 17n });
  });

  it('says why when accept did not settle', async () => {
    const ex = createLiveExecutor({ loanId: '7', delegate: async () => ok(), wallet: vi.fn(), readSnapshot: async () => snap() });
    const r = await ex.execute(execute('land_it', null));
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.reason).toMatch(/did not settle/);
  });

  it('refuses land it with no open round, and any write with no delegate', async () => {
    const ex = createLiveExecutor({ loanId: '7', delegate: async () => ok(), wallet: vi.fn(), readSnapshot: async () => snap({ round: undefined }) });
    expect(await ex.execute(execute('land_it', null))).toEqual({ ok: false, reason: 'there is no open rescue round' });
    const none = createLiveExecutor({ loanId: '7', delegate: null, wallet: vi.fn(), readSnapshot: async () => snap() });
    expect((await none.execute(execute('add_collateral', 1n))).ok).toBe(false);
  });

  it('turns a contract revert into a speakable reason', async () => {
    const err = Object.assign(new Error('reverted'), { cause: { data: { errorName: 'TopUpExceedsPerCommandLimit' } } });
    const ex = createLiveExecutor({ loanId: '7', delegate: async () => Promise.reject(err), wallet: vi.fn(), readSnapshot: async () => snap() });
    expect(await ex.execute(execute('add_collateral', WAD))).toEqual({ ok: false, reason: 'the amount is over the per-command voice limit' });
    expect(revertReason(new Error('User rejected the request.'))).toBe('the request was cancelled in the wallet');
    expect(revertReason({ shortMessage: 'execution reverted: NotInConsentWindow(1,2,3,4)' })).toBe('the consent window is not open');
  });

  it('wallet signing only works from the borrower wallet', async () => {
    const send = vi.fn<PoolSender>(async () => ok());
    const other = createLiveExecutor({ loanId: '7', delegate: null, wallet: async () => ({ address: '0x00000000000000000000000000000000000000cc', send }), readSnapshot: async () => snap() });
    const effect = { type: 'walletSign', intent: { type: 'add_collateral', amount: 1, asset: 'tBTC' }, amountWei: WAD, reason: 'over_per_command', limitWei: WAD / 20n } as const;
    expect((await other.requestWalletSignature(effect)).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
    const mine = createLiveExecutor({ loanId: '7', delegate: null, wallet: async () => ({ address: BORROWER.toUpperCase().replace('0X', '0x'), send }), readSnapshot: async () => snap() });
    expect((await mine.requestWalletSignature(effect)).ok).toBe(true);
    expect(send).toHaveBeenCalledWith({ functionName: 'topUp', args: [7n, WAD] });
  });
});
