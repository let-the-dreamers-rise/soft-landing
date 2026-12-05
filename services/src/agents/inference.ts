/**
 * Agents pay for their own LLM inference (Requirement 18.5).
 *
 * Claude is billed in US dollars to the API key held by the inference desk (a Project_Account).
 * After each call the agent pays the desk the call's token cost in HBAR from its own Hedera account,
 * then posts an `llm_inference` cost to the Agent_Ledger with that transfer's transaction id. The
 * HBAR rate is the configured HBAR_USD (shown as an estimate in the UI).
 */
import type { Client } from '@hiero-ledger/sdk';
import type { TokenCost } from '@soft-landing/core';
import type { LedgerEntryInput } from './ledger.js';

/** micro-USD to tinybars at `hbarUsdMicros` per HBAR, rounded up so the desk is never underpaid. Minimum 1 tinybar. */
export function usdMicrosToTinybars(usdMicros: number | bigint, hbarUsdMicros: bigint): bigint {
  if (hbarUsdMicros <= 0n) throw new RangeError('hbarUsdMicros must be positive');
  const micros = BigInt(usdMicros);
  if (micros <= 0n) return 0n;
  const t = (micros * 100_000_000n + hbarUsdMicros - 1n) / hbarUsdMicros;
  return t < 1n ? 1n : t;
}

/** Sends HBAR from the agent's account; returns the Hedera transaction id. */
export type HbarTransfer = (to: string, tinybars: bigint, memo: string) => Promise<string>;

/** An {@link HbarTransfer} using the agent's own SDK client (its operator is the agent's account). */
export function sdkHbarTransfer(client: Client): HbarTransfer {
  return async (to, tinybars, memo) => {
    const { Hbar, HbarUnit, TransferTransaction } = await import('@hiero-ledger/sdk');
    const from = client.operatorAccountId;
    if (!from) throw new Error('Agent client has no operator account');
    const amount = Hbar.from(tinybars.toString(), HbarUnit.Tinybar);
    const response = await new TransferTransaction()
      .addHbarTransfer(from, amount.negated())
      .addHbarTransfer(to, amount)
      .setTransactionMemo(memo.slice(0, 100))
      .execute(client);
    await response.getReceipt(client);
    return response.transactionId.toString();
  };
}

/**
 * Pays the inference desk for one LLM call and returns the ledger entry. No payment and no entry
 * when the call cost nothing (for example, when no LLM was called).
 */
export async function payForInference(args: {
  agent: string;
  desk: string;
  tokenCost: TokenCost | undefined;
  hbarUsdMicros: bigint;
  roundId: bigint;
  transfer: HbarTransfer;
}): Promise<{ tinybars: bigint; transactionId: string; ledger: LedgerEntryInput } | null> {
  if (!args.tokenCost || args.tokenCost.costUsdMicros <= 0) return null;
  const tinybars = usdMicrosToTinybars(args.tokenCost.costUsdMicros, args.hbarUsdMicros);
  const transactionId = await args.transfer(args.desk, tinybars, `soft-landing llm inference round ${args.roundId}`);
  return {
    tinybars,
    transactionId,
    ledger: { agent: args.agent, action: 'llm_inference', costs: BigInt(args.tokenCost.costUsdMicros), txRef: transactionId },
  };
}
