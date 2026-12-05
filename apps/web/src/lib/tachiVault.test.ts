import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, encodeErrorResult, encodeEventTopics } from 'viem';
import { actionView, mandateView, readTachiConfig, tachiscanTx, vaultAbi } from './tachiVault';

const WAD = 10n ** 18n;
const V = '0x00000000000000000000000000000000000000f0';
const B = '0x00000000000000000000000000000000000000b0';
const D = '0x00000000000000000000000000000000000000e1';
const fmt = (v: bigint) => (v / WAD).toString();

describe('Tachi vault panel helpers', () => {
  it('needs a vault and borrower address, and accepts only 32-byte tx hashes', () => {
    expect(readTachiConfig({})).toBeNull();
    const c = readTachiConfig({
      NEXT_PUBLIC_TACHI_RESCUE_VAULT: V,
      NEXT_PUBLIC_TACHI_BORROWER: B,
      NEXT_PUBLIC_TACHI_ALLOWED_TX: 'ab'.repeat(32),
      NEXT_PUBLIC_TACHI_REJECTED_TX: 'nope',
    });
    expect(c).toEqual({ vault: V, borrower: B, allowedTx: 'ab'.repeat(32), rejectedTx: null });
    expect(tachiscanTx('0x' + 'ab'.repeat(32))).toBe(`https://signet.tachibtcscan.com/tx/${'ab'.repeat(32)}`);
  });

  it('names the allowed actions and drops empty destinations', () => {
    const m = mandateView({
      agent: V,
      allowedActions: 3,
      perActionLimit: 2n * WAD,
      dailyLimit: 3n * WAD,
      allowedDestinations: [D, '0x0000000000000000000000000000000000000000', '0x0000000000000000000000000000000000000000', '0x0000000000000000000000000000000000000000'],
    });
    expect(m.actions).toEqual(['top_up', 'rebalance']);
    expect(m.destinations).toEqual([D]);
    expect(mandateView({ ...m, allowedActions: 2, allowedDestinations: [] }).actions).toEqual(['rebalance']);
  });

  it('reads an executed action from its ActionExecuted event', () => {
    const topics = encodeEventTopics({ abi: vaultAbi, eventName: 'ActionExecuted', args: { borrower: B, actionType: 0, destination: D } });
    const data = encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }], [2n * WAD, 2n * WAD, `0x${'00'.repeat(32)}`]);
    const v = actionView({ status: 1, gas_used: 70_000, logs: [{ address: V, topics: topics as string[], data }] }, fmt);
    expect(v).toMatchObject({ kind: 'allowed', action: 'top_up', amount: 2n * WAD, movedInWindow: 2n * WAD });
  });

  it('names the violated limit of a rejected action from revert data or the error text', () => {
    const ret = encodeErrorResult({ abi: vaultAbi, errorName: 'ExceedsPerActionLimit', args: [2n * WAD + 1n, 2n * WAD] });
    expect(actionView({ status: 0, gas_used: 30_000, logs: [], return_data: ret.slice(2) }, fmt)).toMatchObject({
      kind: 'rejected',
      limit: 'per-action limit',
      detail: 'asked 1 wei more than the 2 limit',
    });
    expect(actionView({ status: 0, gas_used: 1, logs: [], error: 'execution reverted: ExceedsDailyLimit' }, fmt)).toMatchObject({
      kind: 'rejected',
      limit: '24-hour limit',
    });
  });
});
