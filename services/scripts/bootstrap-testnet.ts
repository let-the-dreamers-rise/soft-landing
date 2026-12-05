// One-time Hedera TESTNET setup after OPERATOR_ID / OPERATOR_KEY are in .env:
//   pnpm --filter @soft-landing/services bootstrap
// Creates the Bid_Topic and Agent_Ledger topic (if their ids are unset) and one ECDSA account per agent,
// funded with AGENT_HBAR (default 20) testnet HBAR from the operator. Prints .env lines to paste.
// Testnet only: the client is Client.forTestnet() and nothing here touches mainnet.
import '../src/env.js';
import { AccountCreateTransaction, Client, Hbar, PrivateKey } from '@hiero-ledger/sdk';
import { createTopic, hashscanTopicUrl } from '@soft-landing/core';
import { LIQUIDATOR_NAMES, RESCUER_NAMES } from '../src/config.js';

const id = process.env['OPERATOR_ID'];
const key = process.env['OPERATOR_KEY'];
if (!id || !key) {
  console.error('blocked: missing OPERATOR_ID / OPERATOR_KEY in .env (Hedera Portal testnet account)');
  process.exit(1);
}
const raw = key.startsWith('0x') ? key.slice(2) : key;
const opKey = /^[0-9a-fA-F]{64}$/.test(raw) ? PrivateKey.fromStringECDSA(raw) : PrivateKey.fromStringDer(key);
const client = Client.forTestnet().setOperator(id, opKey);
const hbar = Number(process.env['AGENT_HBAR'] ?? '20');
const lines: string[] = [];

for (const [envName, memo] of [
  ['BID_TOPIC_ID', 'soft-landing Bid_Topic'],
  ['LEDGER_TOPIC_ID', 'soft-landing Agent_Ledger'],
] as const) {
  if (process.env[envName]) continue;
  const t = await createTopic(client, memo);
  lines.push(`${envName}=${t.topicId}   # ${hashscanTopicUrl(t.topicId)}`);
}

const make = async (prefix: string, names: readonly string[]) => {
  for (let i = 0; i < names.length; i++) {
    if (process.env[`${prefix}_${i + 1}_ACCOUNT_ID`]) continue;
    const k = PrivateKey.generateECDSA();
    const tx = await new AccountCreateTransaction().setECDSAKeyWithAlias(k).setInitialBalance(new Hbar(hbar)).execute(client);
    const rc = await tx.getReceipt(client);
    lines.push(`# ${names[i]}: https://hashscan.io/testnet/account/${rc.accountId} (EVM ${k.publicKey.toEvmAddress()})`);
    lines.push(`${prefix}_${i + 1}_ACCOUNT_ID=${rc.accountId}`);
    lines.push(`${prefix}_${i + 1}_KEY=0x${k.toStringRaw()}`);
  }
};
await make('RESCUER', RESCUER_NAMES);
await make('LIQUIDATOR', LIQUIDATOR_NAMES);
client.close();
console.log('\n# Paste into .env:\n' + lines.join('\n'));
