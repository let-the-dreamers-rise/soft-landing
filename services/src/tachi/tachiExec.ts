/**
 * Sends RescueVault transactions on Tachi Bitcoin Signet through `@tachibtc/tachi-sdk-ts` (Requirement 26.9).
 * Gas is paid in signet sats: each transaction spends the sender's VTXOs, sets aside gasLimit × gasPrice, and
 * gets the unused part back as a refund VTXO. Every transaction is capped at Tachi's 1,000,000 gas.
 */
import { schnorr } from '@noble/curves/secp256k1';
import {
  EVM_CHAIN_ID,
  MAX_GAS_PER_EVM_CALL,
  MIN_GAS_PRICE,
  buildCallTx,
  buildDeployTx,
  bytesToHex,
  evmAddressFromPubKey,
  evmTxHash,
  maxGasFeeSats,
  signEVMTx,
  type EVMReceipt,
  type TachiClient,
} from '@tachibtc/tachi-sdk-ts';

export const TACHI_SIGNET_RPC_URL = 'https://rpc-signet.tachibtc.com';
export const TACHISCAN_URL = 'https://signet.tachibtcscan.com';
export const TACHI_SIGNET_CHAIN_ID = Number(EVM_CHAIN_ID);

/** The client methods the executor uses, so tests can pass a fake daemon. */
export type TachiRpc = Pick<
  TachiClient,
  'evmCall' | 'getEvmNonce' | 'getAddressVtxos' | 'sendEvmTx' | 'getEvmReceipt'
>;

export type TachiKey = { privateKey: Uint8Array; pubKey: string; address: string };

/** Derives the x-only public key and the EVM address (msg.sender) from a 32-byte hex private key. */
export function tachiKey(hexKey: string): TachiKey {
  const clean = hexKey.replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) throw new Error('Tachi private key must be 32 bytes of hex');
  const privateKey = Uint8Array.from(Buffer.from(clean, 'hex'));
  const pubKey = bytesToHex(schnorr.getPublicKey(privateKey));
  return { privateKey, pubKey, address: evmAddressFromPubKey(pubKey) };
}

export type SentTx = {
  hash: string;
  receipt: EVMReceipt;
  gasLimit: bigint;
  explorerUrl: string;
};

export class TachiTxError extends Error {
  constructor(
    message: string,
    readonly hash?: string,
    readonly receipt?: EVMReceipt,
  ) {
    super(message);
    this.name = 'TachiTxError';
  }
}

/** Tachiscan page for a transaction hash. */
export function tachiscanTx(hash: string): string {
  return `${TACHISCAN_URL}/tx/${hash.replace(/^0x/, '')}`;
}

/** Tachiscan page for an address or contract. */
export function tachiscanAddress(address: string): string {
  return `${TACHISCAN_URL}/address/${address}`;
}

/** Simulated gas plus 20 % headroom, never above the 1,000,000 cap. Throws if the simulation needs more. */
export function gasLimitFor(simulatedGas: number): bigint {
  const used = BigInt(Math.ceil(simulatedGas));
  if (used > MAX_GAS_PER_EVM_CALL) throw new TachiTxError(`needs ${used} gas, above Tachi's 1,000,000 cap`);
  const padded = (used * 12n) / 10n;
  return padded > MAX_GAS_PER_EVM_CALL ? MAX_GAS_PER_EVM_CALL : padded;
}

/** Picks unspent, unlocked VTXOs, largest first, until they cover `needed` sats. */
export function selectVtxos(
  vtxos: { id: string; amount: number; spent: boolean; locked?: boolean }[],
  needed: bigint,
): { ids: string[]; total: bigint } {
  const usable = vtxos.filter((v) => !v.spent && !v.locked).sort((a, b) => b.amount - a.amount);
  const ids: string[] = [];
  let total = 0n;
  for (const v of usable) {
    if (total >= needed) break;
    ids.push(v.id);
    total += BigInt(v.amount);
  }
  if (total < needed) throw new TachiTxError(`signet sats too low: have ${total}, need ${needed}. Fund the key from the Tachi faucet.`);
  return { ids, total };
}

export type TachiExecutor = {
  key: TachiKey;
  /** Deploys `initCode` and returns the contract address. */
  deploy(initCode: `0x${string}`): Promise<SentTx & { contractAddress: string }>;
  /** Calls `to` with `data`. With `expectRevert`, a failed simulation is still sent so it is recorded on chain. */
  call(to: string, data: `0x${string}`, opts?: { expectRevert?: boolean }): Promise<SentTx>;
  /** Read-only call. */
  read(to: string, data: `0x${string}`): Promise<`0x${string}`>;
};

export function createTachiExecutor(
  rpc: TachiRpc,
  key: TachiKey,
  opts: { pollMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): TachiExecutor {
  const pollMs = opts.pollMs ?? 1500;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const signer = (h: Uint8Array) => schnorr.sign(h, key.privateKey);

  async function waitReceipt(hash: string): Promise<EVMReceipt> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        return await rpc.getEvmReceipt(hash);
      } catch (err) {
        if (Date.now() > deadline) throw new TachiTxError(`no receipt for ${hash} after ${timeoutMs} ms`, hash);
        void err;
        await sleep(pollMs);
      }
    }
  }

  async function send(kind: 'deploy' | 'call', to: string | undefined, data: `0x${string}`, gasLimit: bigint) {
    const fee = maxGasFeeSats({ gasLimit, gasPrice: MIN_GAS_PRICE });
    const { vtxos } = await rpc.getAddressVtxos(key.pubKey);
    const { ids, total } = selectVtxos(vtxos, fee);
    const change = total - fee;
    const nonce = await rpc.getEvmNonce(key.pubKey);
    const common = {
      inputs: ids,
      outputs: change > 0n ? [{ owner: key.pubKey, amount: change }] : [],
      pubKey: key.pubKey,
      nonce,
      gasLimit,
      gasPrice: MIN_GAS_PRICE,
    };
    const tx = kind === 'deploy' ? buildDeployTx({ ...common, initCode: data }) : buildCallTx({ ...common, to: to!, data });
    const signed = await signEVMTx(tx, signer);
    await rpc.sendEvmTx(signed);
    const hash = await evmTxHash(signed);
    const receipt = await waitReceipt(hash);
    return { hash, receipt, gasLimit, explorerUrl: tachiscanTx(hash) };
  }

  return {
    key,
    async deploy(initCode) {
      const sim = await rpc.evmCall({ from: key.address, data: initCode });
      if (sim.status !== 1) throw new TachiTxError(`deploy simulation failed: ${sim.error ?? 'reverted'}`);
      const sent = await send('deploy', undefined, initCode, gasLimitFor(sim.gas_used));
      if (sent.receipt.status !== 1 || !sent.receipt.contract_address) {
        throw new TachiTxError(`deploy failed: ${sent.receipt.error ?? 'status 0'}`, sent.hash, sent.receipt);
      }
      return { ...sent, contractAddress: sent.receipt.contract_address };
    },
    async call(to, data, callOpts = {}) {
      const sim = await rpc.evmCall({ from: key.address, to, data });
      if (sim.status !== 1 && !callOpts.expectRevert) {
        throw new TachiTxError(`call simulation reverted: ${sim.error ?? sim.return_data ?? 'reverted'}`);
      }
      // A reverting call stops early, so its simulated gas is small; 200,000 gives the guards room to run.
      const gas = sim.status === 1 ? gasLimitFor(sim.gas_used) : 200_000n;
      const sent = await send('call', to, data, gas);
      if (!callOpts.expectRevert && sent.receipt.status !== 1) {
        throw new TachiTxError(`call failed: ${sent.receipt.error ?? 'status 0'}`, sent.hash, sent.receipt);
      }
      return sent;
    },
    async read(to, data) {
      const res = await rpc.evmCall({ from: key.address, to, data });
      if (res.status !== 1) throw new TachiTxError(`read reverted: ${res.error ?? 'reverted'}`);
      const hex = (res.return_data ?? '').replace(/^0x/, '');
      return `0x${hex}`;
    },
  };
}
