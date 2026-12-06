/**
 * Tops up agent accounts with testnet HBAR from the operator (Hedera testnet only).
 * Usage: tsx scripts/topup-agents.ts <hbarEach> <account> [account...]
 */
import { AccountId, Client, Hbar, PrivateKey, TransferTransaction } from '@hiero-ledger/sdk';

const [amountArg, ...accounts] = process.argv.slice(2);
const amount = Number(amountArg);
if (!Number.isFinite(amount) || amount <= 0 || amount > 50 || accounts.length === 0) {
  console.error('Usage: tsx scripts/topup-agents.ts <hbarEach, max 50> <account> [account...]');
  process.exit(1);
}
const operatorId = process.env['OPERATOR_ID'];
const operatorKey = process.env['OPERATOR_KEY'];
if (!operatorId || !operatorKey) {
  console.error('Set OPERATOR_ID and OPERATOR_KEY in .env');
  process.exit(1);
}
const key = operatorKey.startsWith('302') ? PrivateKey.fromStringDer(operatorKey) : PrivateKey.fromStringED25519(operatorKey);
const client = Client.forTestnet().setOperator(AccountId.fromString(operatorId), key);

for (const a of accounts) {
  const id = AccountId.fromString(a);
  const tx = await new TransferTransaction()
    .addHbarTransfer(AccountId.fromString(operatorId), new Hbar(-amount))
    .addHbarTransfer(id, new Hbar(amount))
    .setTransactionMemo('soft-landing agent top-up (testnet)')
    .execute(client);
  const receipt = await tx.getReceipt(client);
  console.log(`${a}: ${receipt.status.toString()} +${amount} HBAR https://hashscan.io/testnet/transaction/${tx.transactionId.toString()}`);
}
client.close();
