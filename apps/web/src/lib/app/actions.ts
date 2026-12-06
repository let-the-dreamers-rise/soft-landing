'use client';

/**
 * Every write the app makes, on Hedera testnet only. Each step waits for its receipt and returns the
 * transaction hash, so the UI can show a HashScan link for every action the visitor takes.
 */
import { BaseError, ContractFunctionRevertedError, decodeEventLog, maxUint256, type Address, type Hex, type WalletClient } from 'viem';
import { HEDERA_TESTNET_CHAIN_ID, hederaTestnet } from '../chain';
import { APP, faucetAbi, poolAbi, tokenAbi } from './config';
import type { Mandate } from './data';
import { publicClient } from './wallet';

export interface Step {
  label: string;
  hash: Hex;
}
export type OnStep = (s: { label: string; status: 'signing' | 'pending' | 'done'; hash?: Hex }) => void;

type WriteArgs = {
  address: Address;
  abi: typeof poolAbi | typeof tokenAbi | typeof faucetAbi;
  functionName: string;
  args?: readonly unknown[];
};

async function send(signer: WalletClient, label: string, req: WriteArgs, onStep?: OnStep): Promise<{ step: Step; logs: readonly { address: Address; data: Hex; topics: Hex[] }[] }> {
  const account = signer.account;
  if (!account) throw new Error('No account on this wallet.');
  const chainId = await signer.getChainId();
  if (chainId !== HEDERA_TESTNET_CHAIN_ID) throw new Error('Switch your wallet to Hedera testnet (chain 296).');
  onStep?.({ label, status: 'signing' });
  // Simulate first: a revert becomes a readable sentence before the visitor signs anything.
  const call = req as unknown as Record<string, unknown>;
  // Hedera's JSON-RPC relay reads state from the mirror node, which trails consensus by a few seconds.
  // A step that depends on the previous one (approve -> openLoan -> depositReserve) can see stale state,
  // so a failed simulation is retried a few times before it is reported.
  for (let attempt = 0; ; attempt++) {
    try {
      await publicClient.simulateContract({ ...call, account: account.address } as never);
      break;
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  const hash = await signer.writeContract({ ...call, account, chain: hederaTestnet } as never);
  onStep?.({ label, status: 'pending', hash });
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== 'success') throw new Error(`${label} failed on chain. See ${hash}.`);
  onStep?.({ label, status: 'done', hash });
  return { step: { label, hash }, logs: receipt.logs as never };
}

async function ensureAllowance(signer: WalletClient, token: Address, owner: Address, need: bigint, label: string, onStep?: OnStep): Promise<Step[]> {
  const allowance = await publicClient.readContract({ address: token, abi: tokenAbi, functionName: 'allowance', args: [owner, APP.pool] });
  if (allowance >= need) return [];
  const { step } = await send(signer, label, { address: token, abi: tokenAbi, functionName: 'approve', args: [APP.pool, maxUint256] }, onStep);
  return [step];
}

export async function claimFaucet(signer: WalletClient, onStep?: OnStep): Promise<Step[]> {
  const { step } = await send(signer, 'Claim 1 test tBTC', { address: APP.faucet, abi: faucetAbi, functionName: 'claim' }, onStep);
  return [step];
}

export async function openLoan(
  signer: WalletClient,
  p: { collateral: bigint; borrow: bigint; reserve: bigint; mandate: Mandate },
  onStep?: OnStep,
): Promise<{ loanId: bigint; steps: Step[] }> {
  const owner = signer.account!.address;
  const steps = await ensureAllowance(signer, APP.tbtc, owner, p.collateral + p.reserve, 'Allow the pool to hold your tBTC', onStep);
  const opened = await send(signer, 'Open the loan', { address: APP.pool, abi: poolAbi, functionName: 'openLoan', args: [p.collateral, p.borrow, p.mandate] }, onStep);
  steps.push(opened.step);
  let loanId: bigint | null = null;
  for (const log of opened.logs) {
    if (log.address.toLowerCase() !== APP.pool.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: poolAbi, data: log.data, topics: log.topics as [Hex, ...Hex[]], strict: false });
      if (ev.eventName === 'LoanOpened') loanId = (ev.args as { loanId: bigint }).loanId;
    } catch {
      // another event
    }
  }
  if (loanId === null) throw new Error('The loan opened but its id was not in the receipt. Refresh My loans.');
  if (p.reserve > 0n) {
    // The loan already exists at this point: a failed reserve deposit must not hide it from the visitor.
    try {
      const r = await send(signer, 'Fund the safety reserve', { address: APP.pool, abi: poolAbi, functionName: 'depositReserve', args: [loanId, p.reserve] }, onStep);
      steps.push(r.step);
    } catch {
      onStep?.({ label: 'Safety reserve skipped: add it later from the loan page', status: 'done' });
    }
  }
  return { loanId, steps };
}

export async function repay(signer: WalletClient, loanId: bigint, amount: bigint, onStep?: OnStep): Promise<Step[]> {
  const owner = signer.account!.address;
  const steps = await ensureAllowance(signer, APP.tusd, owner, amount, 'Allow the pool to take your tUSD', onStep);
  steps.push((await send(signer, 'Repay', { address: APP.pool, abi: poolAbi, functionName: 'repay', args: [loanId, amount] }, onStep)).step);
  return steps;
}

export async function withdraw(signer: WalletClient, loanId: bigint, amount: bigint, onStep?: OnStep): Promise<Step[]> {
  return [(await send(signer, 'Withdraw collateral', { address: APP.pool, abi: poolAbi, functionName: 'withdraw', args: [loanId, amount] }, onStep)).step];
}

export async function depositReserve(signer: WalletClient, loanId: bigint, amount: bigint, onStep?: OnStep): Promise<Step[]> {
  const owner = signer.account!.address;
  const steps = await ensureAllowance(signer, APP.tbtc, owner, amount, 'Allow the pool to hold your tBTC', onStep);
  steps.push((await send(signer, 'Add to the safety reserve', { address: APP.pool, abi: poolAbi, functionName: 'depositReserve', args: [loanId, amount] }, onStep)).step);
  return steps;
}

export async function withdrawReserve(signer: WalletClient, loanId: bigint, amount: bigint, onStep?: OnStep): Promise<Step[]> {
  return [(await send(signer, 'Take back reserve', { address: APP.pool, abi: poolAbi, functionName: 'withdrawReserve', args: [loanId, amount] }, onStep)).step];
}

export async function topUp(signer: WalletClient, loanId: bigint, amount: bigint, onStep?: OnStep): Promise<Step[]> {
  return [(await send(signer, 'Move reserve into the loan', { address: APP.pool, abi: poolAbi, functionName: 'topUp', args: [loanId, amount] }, onStep)).step];
}

export async function updateMandate(signer: WalletClient, loanId: bigint, m: Mandate, onStep?: OnStep): Promise<Step[]> {
  return [(await send(signer, 'Save protection settings', { address: APP.pool, abi: poolAbi, functionName: 'updateMandate', args: [loanId, m] }, onStep)).step];
}

export async function acceptRescue(signer: WalletClient, roundId: bigint, onStep?: OnStep): Promise<Step[]> {
  return [(await send(signer, 'Accept the rescue', { address: APP.pool, abi: poolAbi, functionName: 'accept', args: [roundId] }, onStep)).step];
}

/** Server: sends free testnet HBAR for gas to a new wallet (rate-limited). */
export async function requestGas(address: Address): Promise<{ hash?: Hex; message: string; ok: boolean }> {
  const res = await fetch('/api/app/fund', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address }) });
  const data = (await res.json().catch(() => ({}))) as { hash?: Hex; message?: string };
  return { ok: res.ok, hash: data.hash, message: data.message ?? (res.ok ? 'Sent.' : 'The gas faucet is unavailable right now.') };
}

/** Server: runs the price-crash stress test down to where this loan needs rescue (shared test feed). */
export async function stressTest(loanId: bigint): Promise<{ ok: boolean; message: string; hash?: Hex }> {
  const res = await fetch('/api/judge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'crash', loanId: loanId.toString(), mode: 'own-wallet' }) });
  const data = (await res.json().catch(() => ({}))) as { message?: string; txs?: { hash: Hex }[] };
  return { ok: res.ok, message: data.message ?? (res.ok ? 'Crash started. The price falls for 20 seconds.' : 'The stress test is unavailable right now.'), hash: data.txs?.[0]?.hash };
}

const ERRORS: Record<string, (a: readonly unknown[]) => string> = {
  ClaimTooSoon: () => 'You already claimed test tBTC in the last 24 hours. One claim per wallet per day.',
  FaucetEmpty: () => 'The test tBTC faucet is empty right now.',
  HealthFactorBelowMinimum: () => 'That would put the loan below health 1.20, the minimum to open or withdraw. Borrow less or add collateral.',
  InsufficientLiquidity: () => 'The pool does not have that much tUSD to lend right now. Borrow less.',
  RepayExceedsDebt: () => 'That is more than the loan owes.',
  WithdrawExceedsCollateral: () => 'That is more collateral than the loan holds.',
  TargetHealthFactorTooLow: () => 'The rescue target must be above health 1.05.',
  RescueFeeNotBelowMaxBonus: () => 'The fee cap must be below 10 %, the liquidation bonus it replaces.',
  MandateLocked: () => 'A rescue round is open, so protection settings are locked until it ends.',
  ExceedsReserve: () => 'That is more than the safety reserve holds.',
  NotInConsentWindow: () => 'The window to accept this rescue is not open (it opens after bids are revealed and lasts 30 seconds).',
  RescueBelowTarget: () => 'This rescue would not reach your target health any more, because the price moved.',
  InsufficientCollateral: () => 'The loan no longer has enough collateral for this rescue.',
  NotBorrower: () => 'Only the borrower can do that.',
  NotBorrowerOrDelegate: () => 'Only the borrower or the loan’s delegate can accept.',
  ZeroAmount: () => 'Enter an amount above zero.',
  WrongChain: () => 'This contract only runs on Hedera testnet.',
};

/** Turns any wallet or contract error into one plain sentence. */
export function explain(err: unknown): string {
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName) {
      const f = ERRORS[reverted.data.errorName];
      return f ? f(reverted.data.args ?? []) : `The contract refused: ${reverted.data.errorName}.`;
    }
    const details = `${err.shortMessage} ${err.details ?? ''}`;
    if (/insufficient (funds|balance)|INSUFFICIENT_PAYER_BALANCE|INSUFFICIENT_ACCOUNT_BALANCE/i.test(details)) return 'Not enough testnet HBAR for gas. Use “Get free test HBAR” in Wallet.';
    if (/User (rejected|denied)|4001/i.test(details)) return 'You cancelled the request in your wallet.';
    return err.shortMessage;
  }
  if (err && typeof err === 'object' && 'code' in err && (err as { code: unknown }).code === 4001) return 'You cancelled the request in your wallet.';
  return err instanceof Error ? err.message : 'Something went wrong.';
}
