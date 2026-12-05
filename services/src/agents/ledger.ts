/**
 * Agent_Ledger (Requirements 18.1, 18.4, 18.5, 18.6, 24.4).
 *
 * Every agent posts one HCS message per settlement, bid, data purchase or inference to the
 * Agent_Ledger topic, signed and paid for by the agent's own Hedera account. Amounts are integers
 * in micro-US-dollars ({@link LEDGER_UNIT}), so revenue and costs paid in different assets add up.
 *
 * Revenue entries carry the payer account and a flag: `external` when the payer is not a
 * Project_Account, `builder_funded` when it is. The Project_Account list comes from config
 * (`PROJECT_ACCOUNTS` or `deployments/project-accounts.json`), never from the agent's own judgement.
 */
import { readFileSync } from 'node:fs';
import { submitMessage, type LedgerMessage, type RevenueKind, type SubmitResult } from '@soft-landing/core';
import type { Client } from '@hiero-ledger/sdk';

/** Unit of every Agent_Ledger amount: millionths of a US dollar. */
export const LEDGER_UNIT = 'usd_micros';

/** Ledger action types. */
export type LedgerAction =
  | 'rescue_fee'
  | 'liquidation_discount'
  | 'quote_sale'
  | 'bid_cost'
  | 'gas'
  | 'data_purchase'
  | 'llm_inference'
  | 'repaid_capital';

/**
 * The set of Project_Accounts: accounts controlled by the Soft Landing team. Matching is
 * case-insensitive so an EVM address and its checksummed form compare equal.
 */
export class ProjectAccounts {
  private readonly set: Set<string>;
  constructor(accounts: Iterable<string>) {
    this.set = new Set([...accounts].map((a) => a.trim().toLowerCase()).filter((a) => a.length > 0));
  }
  has(account: string): boolean {
    return this.set.has(account.trim().toLowerCase());
  }
  list(): string[] {
    return [...this.set].sort();
  }
  /** `builder_funded` when the payer is a Project_Account, otherwise `external` (Requirement 18.6). */
  classify(payer: string): RevenueKind {
    return this.has(payer) ? 'builder_funded' : 'external';
  }

  /**
   * Loads the list from `PROJECT_ACCOUNTS` (comma separated) and, if present, a JSON file with
   * `{ "accounts": [{ "id": "0.0.123", "role": "operator" }, ...] }`.
   */
  static fromConfig(env: Record<string, string | undefined> = process.env, file = 'deployments/project-accounts.json'): ProjectAccounts {
    const ids = (env['PROJECT_ACCOUNTS'] ?? '').split(',');
    try {
      const json = JSON.parse(readFileSync(file, 'utf8')) as { accounts?: { id?: string }[] };
      for (const a of json.accounts ?? []) if (typeof a.id === 'string') ids.push(a.id);
    } catch {
      // No file yet: the env list alone applies.
    }
    return new ProjectAccounts(ids);
  }
}

/** Input for one ledger entry. Revenue entries must name the payer. */
export type LedgerEntryInput = {
  agent: string;
  action: LedgerAction;
  /** micro-USD earned, default 0. */
  revenue?: bigint;
  /** micro-USD spent, default 0. */
  costs?: bigint;
  /** Hedera transaction id or 0x hash that proves the entry. */
  txRef: string;
  /** Account that paid the revenue. Required when revenue > 0. */
  payer?: string;
};

/**
 * Builds a validated Agent_Ledger message. The revenue flag is computed from the payer and the
 * Project_Account list; callers cannot set it.
 *
 * @throws TypeError for negative amounts or revenue without a payer.
 */
export function buildLedgerEntry(input: LedgerEntryInput, projects: ProjectAccounts): LedgerMessage {
  const revenue = input.revenue ?? 0n;
  const costs = input.costs ?? 0n;
  if (revenue < 0n || costs < 0n) throw new TypeError('Ledger amounts must not be negative');
  const msg: LedgerMessage = {
    type: 'ledger',
    v: 1,
    agent: input.agent,
    action: input.action,
    revenue: revenue.toString(),
    costs: costs.toString(),
    txRef: input.txRef,
  };
  if (revenue > 0n) {
    if (!input.payer) throw new TypeError('A revenue entry must name its payer (Requirement 18.6)');
    msg.payer = input.payer;
    msg.revenueKind = projects.classify(input.payer);
  } else if (input.payer) {
    msg.payer = input.payer;
  }
  return msg;
}

/** Converts tinybars to micro-USD at an HBAR price in micro-USD per HBAR. Rounds up so costs are never understated. */
export function tinybarsToUsdMicros(tinybars: bigint, hbarUsdMicros: bigint): bigint {
  if (tinybars <= 0n) return 0n;
  const num = tinybars * hbarUsdMicros;
  return (num + 99_999_999n) / 100_000_000n;
}

/** Converts an 18-decimal token amount to micro-USD at a WAD price (USD per whole token). Rounds down. */
export function tokenToUsdMicros(amount: bigint, priceWad: bigint): bigint {
  return (amount * priceWad) / 10n ** 30n;
}

/** Posts ledger entries from the agent's own account. */
export class AgentLedger {
  constructor(
    /** An SDK client whose operator is the agent's own account, so the agent pays the HCS fee. */
    private readonly client: Client,
    private readonly topicId: string,
    private readonly projects: ProjectAccounts,
    private readonly submit: typeof submitMessage = submitMessage,
  ) {}

  async post(input: LedgerEntryInput): Promise<SubmitResult & { message: LedgerMessage }> {
    const message = buildLedgerEntry(input, this.projects);
    const result = await this.submit(this.client, this.topicId, message);
    return { ...result, message };
  }
}
