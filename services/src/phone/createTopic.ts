/**
 * `pnpm --filter @soft-landing/services phone:topic`: creates the Call_Topic on Hedera testnet
 * with OPERATOR_ID / OPERATOR_KEY and prints the id to put in CALL_TOPIC_ID and
 * NEXT_PUBLIC_CALL_TOPIC_ID. Costs a fraction of a testnet HBAR (free from the Portal faucet).
 */
import { createTopic } from '@soft-landing/core';

const operatorId = process.env['OPERATOR_ID']?.trim();
const operatorKey = process.env['OPERATOR_KEY']?.trim();
if (!operatorId || !operatorKey) {
  console.error('Set OPERATOR_ID and OPERATOR_KEY (Hedera testnet account from portal.hedera.com) in .env first.');
  process.exit(1);
}
const { Client, PrivateKey } = await import('@hiero-ledger/sdk');
const key =
  operatorKey.startsWith('0x') || /^[0-9a-f]{64}$/i.test(operatorKey)
    ? PrivateKey.fromStringECDSA(operatorKey.replace(/^0x/, ''))
    : PrivateKey.fromStringDer(operatorKey);
const client = Client.forTestnet().setOperator(operatorId, key);
const r = await createTopic(client, 'Soft Landing Call_Topic: phone-call events (testnet)');
console.info(`Call_Topic created: ${r.topicId}`);
console.info(`  HashScan: ${r.hashscanUrl}`);
console.info(`Add to .env:\n  CALL_TOPIC_ID=${r.topicId}\n  NEXT_PUBLIC_CALL_TOPIC_ID=${r.topicId}`);
client.close();
