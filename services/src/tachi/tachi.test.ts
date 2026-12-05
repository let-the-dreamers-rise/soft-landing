import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { schnorr } from '@noble/curves/secp256k1';
import { evmSigHash, MAX_GAS_PER_EVM_CALL, type EVMReceipt, type EVMTx } from '@tachibtc/tachi-sdk-ts';
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  keccak256,
  stringToHex,
  type Address,
  type Hex,
} from 'viem';
import { createTachiExecutor, gasLimitFor, selectVtxos, tachiKey, tachiscanTx, type TachiRpc } from './tachiExec.js';
import {
  decide,
  headroom,
  outOfMandate,
  priceDropTrigger,
  readVaultState,
  rescueVaultAbi,
  type Mandate,
  type VaultState,
} from './vaultAgent.js';
import { DEFAULT_SETUP, buildResult, deployVault, runAgentOnce, type TxRecord } from './runVault.js';

const WAD = 10n ** 18n;
const KEY_A = '11'.repeat(32);
const KEY_B = '22'.repeat(32);
const ESCROW = '0x00000000000000000000000000000000000000e1' as Address;
const SAFE = '0x00000000000000000000000000000000000000e2' as Address;
const ZERO = '0x0000000000000000000000000000000000000000' as Address;

function mandate(over: Partial<Mandate> = {}): Mandate {
  return {
    agent: '0x00000000000000000000000000000000000000a9',
    allowedActions: 3,
    perActionLimit: 2n * WAD,
    dailyLimit: 3n * WAD,
    allowedDestinations: [ESCROW, SAFE, ZERO, ZERO],
    ...over,
  };
}
const state = (over: Partial<VaultState> = {}, m: Partial<Mandate> = {}): VaultState => ({
  mandate: mandate(m),
  vaultBalance: 10n * WAD,
  movedInWindow: 0n,
  ...over,
});

// ---------------------------------------------------------------------------------------------------------
// Fake Tachi daemon: records signed transactions and answers with scripted receipts.
// ---------------------------------------------------------------------------------------------------------
class FakeRpc implements TachiRpc {
  sent: EVMTx[] = [];
  nonce = 7n;
  simulate: (req: { from?: string; to?: string; data: string }) => { status: 0 | 1; gas_used: number; return_data?: string; error?: string } = () => ({
    status: 1,
    gas_used: 100_000,
  });
  receiptFor: (tx: EVMTx) => EVMReceipt = () => ({ status: 1, gas_used: 90_000, logs: [] });
  receipts = new Map<string, EVMReceipt>();

  evmCall = (async (req: { from?: string; to?: string; data: string }) => ({ logs: [], ...this.simulate(req) })) as TachiRpc['evmCall'];
  getEvmNonce = (async () => this.nonce) as TachiRpc['getEvmNonce'];
  getAddressVtxos = (async (pubkey: string) => ({
    pubkey,
    count: 3,
    vtxos: [
      { id: 'aa'.repeat(32), owner: pubkey, amount: 500, script: '', height: 1, spent: false, locked: false },
      { id: 'bb'.repeat(32), owner: pubkey, amount: 5_000, script: '', height: 1, spent: false, locked: false },
      { id: 'cc'.repeat(32), owner: pubkey, amount: 9_999_999, script: '', height: 1, spent: true, locked: false },
    ],
  })) as TachiRpc['getAddressVtxos'];
  sendEvmTx = (async (tx: EVMTx) => {
    this.sent.push(tx);
    this.nonce += 1n;
    const { evmTxHash } = await import('@tachibtc/tachi-sdk-ts');
    this.receipts.set(await evmTxHash(tx), this.receiptFor(tx));
    return { id: 1, jsonrpc: '2.0', result: { code: 0 } };
  }) as TachiRpc['sendEvmTx'];
  getEvmReceipt = (async (hash: string) => {
    const r = this.receipts.get(hash);
    if (!r) throw new Error('not found');
    return r;
  }) as TachiRpc['getEvmReceipt'];
}

describe('Tachi executor (via @tachibtc/tachi-sdk-ts)', () => {
  it('derives an x-only key and an EVM address', () => {
    const k = tachiKey(KEY_A);
    expect(k.pubKey).toMatch(/^[0-9a-f]{64}$/);
    expect(k.address).toMatch(/^0x[0-9a-f]{40}$/);
    expect(() => tachiKey('xyz')).toThrow();
  });

  it('caps every gas limit at 1,000,000 and refuses work that needs more', () => {
    expect(gasLimitFor(100_000)).toBe(120_000n);
    expect(gasLimitFor(900_000)).toBe(MAX_GAS_PER_EVM_CALL);
    expect(() => gasLimitFor(1_000_001)).toThrow(/cap/);
    fc.assert(fc.property(fc.nat(1_000_000), (g) => void expect(gasLimitFor(g) <= MAX_GAS_PER_EVM_CALL).toBe(true)));
  });

  it('spends only unspent VTXOs and fails clearly when sats are short', () => {
    const v = [
      { id: 'a', amount: 3, spent: false },
      { id: 'b', amount: 10, spent: false },
      { id: 'c', amount: 100, spent: true },
    ];
    expect(selectVtxos(v, 5n)).toEqual({ ids: ['b'], total: 10n });
    expect(() => selectVtxos(v, 50n)).toThrow(/signet sats too low/);
  });

  it('builds, BIP-340 signs and sends a call with change and the right nonce', async () => {
    const rpc = new FakeRpc();
    const key = tachiKey(KEY_A);
    const ex = createTachiExecutor(rpc, key, { sleep: async () => {} });
    const sent = await ex.call('0x00000000000000000000000000000000000000c0', '0x1234');
    const tx = rpc.sent[0]!;
    expect(tx.nonce).toBe(7n);
    expect(tx.gasLimit).toBe(120_000n);
    expect(tx.gasLimit <= MAX_GAS_PER_EVM_CALL).toBe(true);
    // 120,000 gas at 1 millisat per gas is 120 sats; the largest unspent VTXO (5,000 sats) covers it alone.
    expect(tx.inputs).toHaveLength(1);
    expect(tx.outputs[0]!.amount).toBe(5_000n - 120n);
    const ok = schnorr.verify(tx.signature!, await evmSigHash({ ...tx, signature: undefined }), Buffer.from(key.pubKey, 'hex'));
    expect(ok).toBe(true);
    expect(sent.explorerUrl).toBe(tachiscanTx(sent.hash));
  });

  it('refuses to send a call whose simulation reverts, unless the revert is the point', async () => {
    const rpc = new FakeRpc();
    rpc.simulate = () => ({ status: 0, gas_used: 30_000, error: 'execution reverted' });
    rpc.receiptFor = () => ({ status: 0, gas_used: 31_000, logs: [], error: 'execution reverted' });
    const ex = createTachiExecutor(rpc, tachiKey(KEY_A), { sleep: async () => {} });
    await expect(ex.call(ESCROW, '0x00')).rejects.toThrow(/simulation reverted/);
    expect(rpc.sent).toHaveLength(0);
    const t = await ex.call(ESCROW, '0x00', { expectRevert: true });
    expect(t.receipt.status).toBe(0);
    expect(rpc.sent[0]!.gasLimit).toBe(200_000n);
  });

  it('deploys and returns the contract address from the receipt', async () => {
    const rpc = new FakeRpc();
    rpc.receiptFor = () => ({ status: 1, gas_used: 900_000, logs: [], contract_address: '0x00000000000000000000000000000000000000d1' });
    rpc.simulate = () => ({ status: 1, gas_used: 800_000 });
    const ex = createTachiExecutor(rpc, tachiKey(KEY_A), { sleep: async () => {} });
    const d = await ex.deploy('0x6000');
    expect(d.contractAddress).toBe('0x00000000000000000000000000000000000000d1');
    expect(rpc.sent[0]!.gasLimit).toBe(960_000n);
  });
});

describe('Vault_Agent decisions', () => {
  const t0 = 1_800_000_000;
  it('fires on a 5 % drop within an hour, not on 4.9 %, not on older moves', () => {
    expect(priceDropTrigger([{ t: t0, priceWad: 100n * WAD }, { t: t0 + 1800, priceWad: 95n * WAD }], t0 + 1800)).toMatchObject({
      kind: 'price_drop',
      dropBps: 500,
    });
    expect(priceDropTrigger([{ t: t0, priceWad: 1000n * WAD }, { t: t0 + 60, priceWad: 951n * WAD }], t0 + 60)).toBeNull();
    expect(priceDropTrigger([{ t: t0, priceWad: 100n * WAD }, { t: t0 + 3700, priceWad: 50n * WAD }], t0 + 3700)).toBeNull();
    expect(priceDropTrigger([{ t: t0, priceWad: 100n * WAD }], t0)).toBeNull();
  });

  it('a Mayday tops up the Hedera-loan escrow with the full headroom', () => {
    const p = decide(state(), { kind: 'mayday', roundId: '4', loanId: '9' })!;
    expect(p).toMatchObject({ action: 'top_up', amount: 2n * WAD, destination: ESCROW });
    expect(p.reason).toMatch(/Mayday on Hedera loan 9/);
    expect(p.reasonHash).toBe(keccak256(stringToHex(p.reason)));
  });

  it('a price drop rebalances half the headroom to the safe sub-vault', () => {
    const p = decide(state(), { kind: 'price_drop', dropBps: 620, fromWad: 100n * WAD, toWad: 93_8n * WAD / 10n })!;
    expect(p).toMatchObject({ action: 'rebalance', amount: WAD, destination: SAFE });
  });

  it('falls back to the only allowed action type, and does nothing with no room or no trigger', () => {
    expect(decide(state({}, { allowedActions: 1 }), { kind: 'price_drop', dropBps: 900, fromWad: 1n, toWad: 0n })!.action).toBe('top_up');
    expect(decide(state({}, { allowedActions: 2 }), { kind: 'mayday', roundId: '1', loanId: '1' })!.action).toBe('rebalance');
    expect(decide(state({}, { allowedActions: 0 }), { kind: 'mayday', roundId: '1', loanId: '1' })).toBeNull();
    expect(decide(state({ movedInWindow: 3n * WAD }), { kind: 'mayday', roundId: '1', loanId: '1' })).toBeNull();
    expect(decide(state(), null)).toBeNull();
  });

  it('property: a proposal never exceeds the per-action limit, the 24 h remainder or the balance, and pays only listed destinations', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n * WAD }),
        fc.bigInt({ min: 1n, max: 20n * WAD }),
        fc.bigInt({ min: 0n, max: 20n * WAD }),
        fc.bigInt({ min: 0n, max: 20n * WAD }),
        fc.integer({ min: 0, max: 3 }),
        fc.boolean(),
        (per, daily, moved, bal, acts, mayday) => {
          const s = state({ movedInWindow: moved, vaultBalance: bal }, { perActionLimit: per, dailyLimit: daily, allowedActions: acts });
          const p = decide(s, mayday ? { kind: 'mayday', roundId: '1', loanId: '1' } : { kind: 'price_drop', dropBps: 600, fromWad: 1n, toWad: 0n });
          if (!p) return;
          expect(p.amount > 0n).toBe(true);
          expect(p.amount <= headroom(s)).toBe(true);
          expect(p.amount <= per && p.amount <= bal && moved + p.amount <= daily).toBe(true);
          expect([ESCROW, SAFE]).toContain(p.destination);
          expect(acts & (p.action === 'top_up' ? 1 : 2)).not.toBe(0);
        },
      ),
    );
  });

  it('the demo out-of-mandate action is one wei over the per-action limit', () => {
    expect(outOfMandate(state(), ESCROW).amount).toBe(2n * WAD + 1n);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A fake vault that enforces the mandate the way RescueVault.sol does, behind a fake executor.
// ---------------------------------------------------------------------------------------------------------
function fakeVaultExecutor(keyHex: string, s: VaultState, borrower: Address, vault: Address, log: string[]) {
  const key = tachiKey(keyHex);
  let n = 0;
  const receipt = (status: 0 | 1, logs: EVMReceipt['logs'] = [], error?: string): EVMReceipt => ({ status, gas_used: 60_000, logs, ...(error ? { error } : {}) });
  return {
    key,
    deploy: async () => {
      throw new Error('unused');
    },
    read: async (_to: string, data: Hex) => {
      const { functionName } = decodeFunctionData({ abi: rescueVaultAbi, data });
      if (functionName === 'getMandate') return encodeFunctionResult({ abi: rescueVaultAbi, functionName, result: { ...s.mandate, allowedActions: s.mandate.allowedActions, allowedDestinations: s.mandate.allowedDestinations as [Address, Address, Address, Address] } });
      if (functionName === 'vaultBalance') return encodeFunctionResult({ abi: rescueVaultAbi, functionName, result: s.vaultBalance });
      return encodeFunctionResult({ abi: rescueVaultAbi, functionName: 'movedInWindow', result: s.movedInWindow });
    },
    call: async (to: string, data: Hex, opts: { expectRevert?: boolean } = {}) => {
      const hash = `0x${(++n).toString(16).padStart(64, '0')}`;
      const { functionName, args } = decodeFunctionData({ abi: rescueVaultAbi, data });
      log.push(`call:${functionName}`);
      const [b, amount, dest, reasonHash] = args as [Address, bigint, Address, Hex];
      const ok =
        to.toLowerCase() === vault.toLowerCase() &&
        b.toLowerCase() === borrower.toLowerCase() &&
        key.address.toLowerCase() === s.mandate.agent.toLowerCase() &&
        amount > 0n &&
        amount <= s.mandate.perActionLimit &&
        amount <= s.vaultBalance &&
        s.movedInWindow + amount <= s.mandate.dailyLimit &&
        s.mandate.allowedDestinations.some((d) => d.toLowerCase() === dest.toLowerCase());
      let r: EVMReceipt;
      if (ok) {
        s.vaultBalance -= amount;
        s.movedInWindow += amount;
        const topics = encodeEventTopics({ abi: rescueVaultAbi, eventName: 'ActionExecuted', args: { borrower, actionType: functionName === 'topUp' ? 0 : 1, destination: dest } });
        const evData = encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }], [amount, s.movedInWindow, reasonHash]);
        r = receipt(1, [{ address: vault, topics: topics as string[], data: evData }]);
      } else {
        if (!opts.expectRevert) throw new Error('simulation reverted');
        r = receipt(0, [], 'execution reverted: ExceedsPerActionLimit');
      }
      return { hash, receipt: r, gasLimit: 200_000n, explorerUrl: tachiscanTx(hash) };
    },
  };
}

describe('Vault_Agent run', () => {
  const borrower = '0x00000000000000000000000000000000000000b0' as Address;
  const vault = '0x00000000000000000000000000000000000000f0' as Address;

  it('posts the proposal before acting, executes the in-mandate action and records the rejected one', async () => {
    const agentKey = tachiKey(KEY_B);
    const s = state({}, { agent: agentKey.address as Address });
    const log: string[] = [];
    const agent = fakeVaultExecutor(KEY_B, s, borrower, vault, log);
    const posted: Record<string, unknown>[] = [];
    const run = await runAgentOnce({
      agent,
      vault,
      borrower,
      trigger: { kind: 'mayday', roundId: '3', loanId: '12' },
      postDecision: async (m) => {
        log.push(`post:${String(m['action'])}`);
        posted.push(m);
      },
    });
    expect(log).toEqual(['post:top_up', 'call:topUp', 'post:top_up', 'call:topUp']);
    expect(run.allowed).toMatchObject({ status: 1, movedInWindow: (2n * WAD).toString() });
    expect(run.rejected).toMatchObject({ status: 0 });
    expect(posted[0]).toMatchObject({ type: 'vault_proposal', chain: 'tachi-signet', amount: (2n * WAD).toString(), borrower, vault });
    expect(s.vaultBalance).toBe(8n * WAD); // the rejected action moved nothing

    const result = buildResult({
      token: '0x00000000000000000000000000000000000000d0',
      vault,
      borrower,
      agent: agentKey.address as Address,
      setupRecords: [],
      setup: { ...DEFAULT_SETUP, escrow: ESCROW, safeVault: SAFE },
      run,
      chainId: 1413695561,
    });
    expect(result.links.RescueVault).toBe(`https://signet.tachibtcscan.com/address/${vault}`);
    expect(result.allowedAction?.url).toMatch(/^https:\/\/signet\.tachibtcscan\.com\/tx\//);
    expect(result.rejectedAction?.url).toMatch(/^https:\/\/signet\.tachibtcscan\.com\/tx\//);
    expect(result.vaultCollateral).toMatch(/Test tBTC on Tachi Signet/);
  });

  it('refuses to act with a key that is not the mandated Vault_Agent', async () => {
    const s = state(); // mandate names a different agent
    const agent = fakeVaultExecutor(KEY_B, s, borrower, vault, []);
    await expect(runAgentOnce({ agent, vault, borrower, trigger: null, postDecision: async () => {} })).rejects.toThrow(/not the Vault_Agent/);
  });

  it('stops loudly if an out-of-mandate action ever succeeds', async () => {
    const agentKey = tachiKey(KEY_B);
    const s = state({}, { agent: agentKey.address as Address, perActionLimit: 2n * WAD });
    const agent = fakeVaultExecutor(KEY_B, s, borrower, vault, []);
    const broken = { ...agent, call: async (to: string, data: Hex) => agent.call(to, data, { expectRevert: true }).then((t) => ({ ...t, receipt: { ...t.receipt, status: 1 as const } })) };
    await expect(runAgentOnce({ agent: broken, vault, borrower, trigger: null, postDecision: async () => {} })).rejects.toThrow(/NOT rejected/);
  });

  it('reads the mandate through readVaultState', async () => {
    const s = state();
    const agent = fakeVaultExecutor(KEY_B, s, borrower, vault, []);
    const read = await readVaultState(agent.read, vault, borrower);
    expect(read.mandate.perActionLimit).toBe(2n * WAD);
    expect(read.vaultBalance).toBe(10n * WAD);
  });
});

describe('deployVault', () => {
  it('deploys token then vault (token address appended as constructor arg), funds it and sets the mandate', async () => {
    const calls: string[] = [];
    let deploys = 0;
    const borrowerKey = tachiKey(KEY_A);
    const ex = {
      key: borrowerKey,
      read: async () => '0x' as Hex,
      deploy: async (init: Hex) => {
        deploys++;
        calls.push(`deploy:${init.slice(-40)}`);
        const addr = deploys === 1 ? '0x00000000000000000000000000000000000000d0' : '0x00000000000000000000000000000000000000f0';
        return { hash: '0x01', receipt: { status: 1 as const, gas_used: 900_000, logs: [] }, gasLimit: 1_000_000n, explorerUrl: 'x', contractAddress: addr };
      },
      call: async (to: string) => {
        calls.push(`call:${to.slice(-2)}`);
        return { hash: '0x02', receipt: { status: 1 as const, gas_used: 50_000, logs: [] }, gasLimit: 60_000n, explorerUrl: 'x' };
      },
    };
    const r = await deployVault(ex, '0x00000000000000000000000000000000000000a9', { vaultToken: '0x6000', rescueVault: '0x6001' }, { ...DEFAULT_SETUP, escrow: ESCROW, safeVault: SAFE });
    expect(calls).toEqual(['deploy:0x6000', `deploy:${'00000000000000000000000000000000000000d0'}`, 'call:d0', 'call:d0', 'call:f0', 'call:f0']);
    expect(r.records.map((x: TxRecord) => x.label)).toEqual([
      'Deploy VaultToken',
      'Deploy RescueVault',
      'Mint test tBTC to borrower',
      'Approve vault',
      'Deposit to vault',
      'Borrower sets Vault_Mandate',
    ]);
    expect(r.records.every((x: TxRecord) => BigInt(x.gasLimit) <= 1_000_000n)).toBe(true);
  });
});
