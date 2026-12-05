import { encodeHcsMessage } from '@soft-landing/core';
import type { LedgerSink, QuoteSaleEntry } from './types.js';

/**
 * The Agent_Ledger message a quote sale produces: the core `ledger` message with the `payer` and `revenueKind`
 * fields Requirement 18.6 adds to every revenue entry. `revenueKind` carries the sale's External_Revenue or
 * Builder_Funded_Revenue flag.
 */
export type QuoteLedgerMessage = {
  type: 'ledger';
  v: 1;
  agent: string;
  action: 'rescue_quote_sale';
  revenue: string;
  costs: string;
  txRef: string;
  payer: string;
  revenueKind: 'external' | 'builder_funded';
};

/** Builds the HCS message for a sale. Key order is fixed so the bytes on HashScan are stable. */
export function toLedgerMessage(e: QuoteSaleEntry): QuoteLedgerMessage {
  return {
    type: 'ledger',
    v: 1,
    agent: e.agent,
    action: e.action,
    revenue: e.revenue,
    costs: e.costs,
    txRef: e.txRef,
    payer: e.payer,
    revenueKind: e.flag,
  };
}

/** Anything that can submit bytes to an HCS topic. Production uses {@link createHieroSubmit}. */
export type TopicSubmit = (topicId: string, message: string) => Promise<void>;

/** Posts quote sales to the Agent_Ledger HCS topic. */
export class HcsLedgerSink implements LedgerSink {
  constructor(
    private readonly topicId: string,
    private readonly submit: TopicSubmit,
  ) {
    if (!/^\d+\.\d+\.\d+$/.test(topicId)) throw new Error(`LEDGER_TOPIC_ID "${topicId}" is not a topic id`);
  }
  async post(entry: QuoteSaleEntry): Promise<void> {
    // encodeHcsMessage validates against the shared schema, so readers never skip a sale entry.
    await this.submit(this.topicId, encodeHcsMessage(toLedgerMessage(entry)));
  }
}

/**
 * Submits with `@hiero-ledger/sdk` from one agent's own account, so the HCS fee is paid by the agent that
 * earned the revenue. Testnet only.
 */
export async function createHieroSubmit(operatorId: string, operatorKey: string): Promise<TopicSubmit> {
  const { Client, PrivateKey, TopicMessageSubmitTransaction } = await import('@hiero-ledger/sdk');
  const client = Client.forTestnet().setOperator(operatorId, PrivateKey.fromString(operatorKey));
  return async (topicId, message) => {
    const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(message).execute(client);
    await tx.getReceipt(client);
  };
}
