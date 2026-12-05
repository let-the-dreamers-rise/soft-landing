/**
 * Server-only Agent_Ledger logger for the Voice_Agent's Claude costs (tech steering: every LLM call
 * logs token usage x price as a cost on the Agent_Ledger).
 *
 * Posts one `ledger` HCS message per billed call when OPERATOR_ID, OPERATOR_KEY and LEDGER_TOPIC_ID
 * are set (Hedera testnet only). Without them it writes the same entry to the server log, so the
 * cost is never silently dropped.
 */
import { submitMessage, type LedgerMessage } from '@soft-landing/core';
import type { LlmCostEvent } from '@/app/api/llm/handler';


/** The ledger entry for one Claude call. Pure, so it is unit tested. */
export function llmLedgerEntry(event: LlmCostEvent, agentId: string): LedgerMessage {
  return {
    type: 'ledger',
    v: 1,
    agent: agentId,
    action: `voice_llm:${event.topic}:${event.model}`.slice(0, 64),
    revenue: '0',
    costs: event.costWei.toString(),
    txRef: event.messageId ? `anthropic:${event.messageId}` : 'anthropic:no-message-id',
  };
}

type HieroClient = Parameters<typeof submitMessage>[0];
let clientPromise: Promise<HieroClient> | null = null;

async function hieroClient(operatorId: string, operatorKey: string): Promise<HieroClient> {
  clientPromise ??= (async () => {
    const { Client, PrivateKey } = await import('@hiero-ledger/sdk');
    const key = operatorKey.startsWith('0x') || /^[0-9a-f]{64}$/i.test(operatorKey)
      ? PrivateKey.fromStringECDSA(operatorKey.replace(/^0x/, ''))
      : PrivateKey.fromStringDer(operatorKey);
    // Testnet only, by construction.
    return Client.forTestnet().setOperator(operatorId, key);
  })();
  return clientPromise;
}

/** Fire-and-forget ledger write. Never throws. */
export function logLlmCost(event: LlmCostEvent): void {
  const operatorId = process.env.OPERATOR_ID?.trim();
  // The Voice_Agent's ledger identity: its own account when set, else the operator that pays for it.
  const entry = llmLedgerEntry(event, process.env.VOICE_AGENT_ACCOUNT_ID?.trim() || operatorId || '0.0.0');
  const operatorKey = process.env.OPERATOR_KEY?.trim();
  const topic = process.env.LEDGER_TOPIC_ID?.trim();
  if (!operatorId || !operatorKey || !topic) {
    if (process.env.NODE_ENV !== 'test') console.info('[agent-ledger] (not posted: no operator or topic)', JSON.stringify(entry));
    return;
  }
  void hieroClient(operatorId, operatorKey)
    .then((client) => submitMessage(client, topic, entry))
    .catch((err: unknown) => {
      console.warn('[agent-ledger] post failed:', err instanceof Error ? err.message : String(err));
    });
}
