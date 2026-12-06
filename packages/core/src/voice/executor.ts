/**
 * Live {@link CallExecutor} (Req 11.5 to 11.12): carries out a confirmed, Mandate_Guard-checked
 * Fund_Moving_Intent on Hedera testnet.
 *
 * - `execute` signs with the session Agent_Delegate key: `topUp(loanId, amount)` for add_collateral,
 *   `accept(roundId)` for land_it. The pool enforces the same limits again on-chain.
 * - `requestWalletSignature` asks the Borrower's own wallet (chain 296 only) for amounts over the
 *   voice limit.
 * The result carries the HashScan link and, on failure, the reason the agent speaks.
 */
import { decodeEventLog, parseAbi } from 'viem';
import { HASHSCAN_TESTNET as HASHSCAN_TESTNET_URL } from '../hcs.js';
import type { CallExecutor, ExecutionResult, LoanSnapshot } from './types.js';

export const poolWriteAbi = parseAbi([
  'function topUp(uint256 loanId, uint256 amt)',
  'function accept(uint256 roundId) returns (bool settled)',
  'event RescueSettled(uint256 indexed roundId, uint256 indexed loanId, address indexed winner, uint16 feeBps, uint256 repay, uint256 collateralOut, uint256 protocolFee)',
  'event RoundClosed(uint256 indexed roundId, uint256 indexed loanId, uint8 reason)',
  'event WinnerSelected(uint256 indexed roundId, address indexed bidder, uint8 index, uint16 feeBps, uint64 consentEnd)',
  'error TopUpExceedsPerCommandLimit(uint256 amount, uint256 limit)',
  'error ExceedsReserve(uint256 amount, uint256 reserve)',
  'error NotBorrowerOrDelegate(uint256 loanId, address caller)',
  'error NotInConsentWindow(uint256 roundId, uint256 nowTs, uint256 revealEnd, uint256 consentEnd)',
  'error RescueBelowTarget(uint256 hfAfter, uint256 targetHF)',
  'error ZeroAmount()',
]);

export interface SentTx {
  hash: `0x${string}`;
  status: 'success' | 'reverted';
  logs: readonly { address: string; data: `0x${string}`; topics: readonly `0x${string}`[] }[];
}

/** Sends one pool call and waits for the receipt. */
export type PoolSender = (call: { functionName: 'topUp' | 'accept'; args: readonly bigint[] }) => Promise<SentTx>;

export interface LiveExecutorOptions {
  loanId: string;
  /** Session Agent_Delegate signer, or null when this device has none. */
  delegate: PoolSender | null;
  /** Borrower's wallet signer, created on demand (it prompts the wallet). */
  wallet: () => Promise<{ address: string; send: PoolSender }>;
  /** Fresh read of the loan, for the round id and the spoken result. */
  readSnapshot: () => Promise<LoanSnapshot>;
  /** Called with the settlement tx when a rescue settles, so the Saved_Counter can roll up. */
  onSettled?: (settlement: { txHash: `0x${string}`; repay: bigint; feeBps: number; collateralOut: bigint }) => void;
}

export const txUrl = (hash: string) => `${HASHSCAN_TESTNET_URL}/transaction/${hash}`;

/** A short, speakable reason for a failed write. */
export function revertReason(err: unknown): string {
  const e = err as { shortMessage?: unknown; message?: unknown; cause?: { data?: { errorName?: unknown } } } | null;
  const name = e?.cause?.data?.errorName;
  const known: Record<string, string> = {
    TopUpExceedsPerCommandLimit: 'the amount is over the per-command voice limit',
    ExceedsReserve: 'the amount is more than the top-up reserve',
    NotBorrowerOrDelegate: 'this device is not the loan’s agent delegate',
    NotInConsentWindow: 'the consent window is not open',
    RescueBelowTarget: 'the rescue would not reach the target health factor',
    ZeroAmount: 'the amount is zero',
  };
  if (typeof name === 'string' && known[name]) return known[name];
  const text = typeof e?.shortMessage === 'string' ? e.shortMessage : typeof e?.message === 'string' ? e.message : '';
  for (const [k, v] of Object.entries(known)) if (text.includes(k)) return v;
  if (/rejected|denied/i.test(text)) return 'the request was cancelled in the wallet';
  if (/insufficient (funds|balance)|INSUFFICIENT_PAYER_BALANCE/i.test(text)) return 'the signer is out of testnet HBAR for gas';
  return text ? text.split('\n')[0]!.slice(0, 160) : 'the transaction failed';
}

function settlementIn(tx: SentTx) {
  for (const log of tx.logs) {
    try {
      const ev = decodeEventLog({ abi: poolWriteAbi, data: log.data, topics: [...log.topics] as [`0x${string}`, ...`0x${string}`[]], strict: false });
      if (ev.eventName === 'RescueSettled') {
        const a = ev.args as { repay?: bigint; feeBps?: number; collateralOut?: bigint };
        return { repay: a.repay ?? 0n, feeBps: Number(a.feeBps ?? 0), collateralOut: a.collateralOut ?? 0n };
      }
    } catch {
      // not a pool event we know
    }
  }
  return null;
}

export function createLiveExecutor(opts: LiveExecutorOptions): CallExecutor {
  const loanId = BigInt(opts.loanId);

  async function run(send: PoolSender, intent: 'add_collateral' | 'land_it', amountWei: bigint | null): Promise<ExecutionResult> {
    let tx: SentTx;
    try {
      if (intent === 'add_collateral') {
        if (amountWei === null || amountWei <= 0n) return { ok: false, reason: 'the amount is zero' };
        tx = await send({ functionName: 'topUp', args: [loanId, amountWei] });
      } else {
        const snap = await opts.readSnapshot();
        const roundId = snap.round?.id;
        if (!roundId || !/^\d+$/.test(roundId)) return { ok: false, reason: 'there is no open rescue round' };
        tx = await send({ functionName: 'accept', args: [BigInt(roundId)] });
      }
    } catch (err) {
      return { ok: false, reason: revertReason(err) };
    }
    if (tx.status !== 'success') return { ok: false, reason: `the transaction reverted, see ${txUrl(tx.hash)}` };
    if (intent === 'land_it') {
      const settled = settlementIn(tx);
      if (!settled) {
        // accept() returns false without reverting when the round closed or the winner's repay failed.
        return { ok: false, reason: 'the rescue did not settle: the round closed or the winning rescuer could not pay, so the next bid is offered' };
      }
      opts.onSettled?.({ txHash: tx.hash, ...settled });
    }
    let snapshot: LoanSnapshot | undefined;
    try {
      snapshot = await opts.readSnapshot();
    } catch {
      snapshot = undefined;
    }
    return { ok: true, txId: tx.hash, hashscanUrl: txUrl(tx.hash), snapshot };
  }

  return {
    async execute(effect) {
      if (!opts.delegate) {
        return { ok: false, reason: 'this device has no agent delegate for the loan; open a judge loan or connect the borrower wallet' };
      }
      return run(opts.delegate, effect.intent.type, effect.amountWei);
    },
    async requestWalletSignature(effect) {
      let wallet: { address: string; send: PoolSender };
      try {
        wallet = await opts.wallet();
      } catch (err) {
        return { ok: false, reason: revertReason(err) };
      }
      const snap = await opts.readSnapshot().catch(() => null);
      if (snap && snap.borrower.toLowerCase() !== wallet.address.toLowerCase()) {
        return { ok: false, reason: 'the connected wallet is not this loan’s borrower, so it cannot sign over the voice limit' };
      }
      return run(wallet.send, effect.intent.type, effect.amountWei);
    },
  };
}
