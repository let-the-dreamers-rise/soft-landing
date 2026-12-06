// Creates an ECDSA (secp256k1) Hedera TESTNET account funded from the operator, so Foundry and viem
// can sign EVM transactions through hashio (an ED25519 operator cannot). Writes its hex key to
// EVM_PRIVATE_KEY and JUDGE_PRIVATE_KEY in the repo-root .env (gitignored). Never prints the key.
//
//   pnpm --filter @soft-landing/services exec tsx scripts/create-evm-account.ts [hbar=300] [ENV_NAME,ENV_NAME2]
//
// The default names are EVM_PRIVATE_KEY,JUDGE_PRIVATE_KEY. Idempotent: does nothing if the first name is set.
// Example for the live e2e: ... create-evm-account.ts 10 E2E_BORROWER_KEY  (and again for E2E_DELEGATE_KEY)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AccountCreateTransaction, Client, Hbar, PrivateKey } from '@hiero-ledger/sdk';
import { REPO_ROOT, loadEnv, need } from './lib.js';

loadEnv();
const envPath = resolve(REPO_ROOT, '.env');
const names = (process.argv[3] ?? 'EVM_PRIVATE_KEY,JUDGE_PRIVATE_KEY').split(',').map((s) => s.trim()).filter(Boolean);
if (process.env[names[0]!]) {
  console.log(` is already set; nothing to do.`);
  process.exit(0);
}
const hbar = Number(process.argv[2] ?? '300');
const opKeyText = need('OPERATOR_KEY');
const raw = opKeyText.startsWith('0x') ? opKeyText.slice(2) : opKeyText;
const opKey = /^[0-9a-fA-F]{64}$/.test(raw) ? PrivateKey.fromStringED25519(raw) : PrivateKey.fromString(opKeyText);
const client = Client.forTestnet().setOperator(need('OPERATOR_ID'), opKey);

const key = PrivateKey.generateECDSA();
const tx = await new AccountCreateTransaction()
  .setECDSAKeyWithAlias(key)
  .setInitialBalance(new Hbar(hbar))
  .setAccountMemo(`soft-landing ${names[0]!.toLowerCase()} (testnet)`)
  .execute(client);
const receipt = await tx.getReceipt(client);
client.close();

const hex = `0x${key.toStringRaw()}`;
const set = (text: string, name: string, value: string) =>
  new RegExp(`^${name}=.*$`, 'm').test(text) ? text.replace(new RegExp(`^${name}=.*$`, 'm'), `${name}=${value}`) : `${text.replace(/\n?$/, '\n')}${name}=${value}\n`;
let env = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
for (const n of names) env = set(env, n, hex);
writeFileSync(envPath, env, { mode: 0o600 });

console.log(`Created ${receipt.accountId} (EVM 0x${key.publicKey.toEvmAddress()}) with ${hbar} testnet HBAR.`);
console.log(`HashScan: https://hashscan.io/testnet/account/${receipt.accountId}`);
console.log(`Transaction: ${tx.transactionId.toString()}`);
console.log(`Key written to .env as ${names.join(', ')} (not printed).`);
