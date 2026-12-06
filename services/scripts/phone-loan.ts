// Opens a fresh testnet loan whose mandate names the Phone_Agent as delegate and turns autopilot off,
// so "land it" on the phone is the only way the rescue settles. Prints the loan id.
//   pnpm --filter @soft-landing/services exec tsx ../scripts/phone-loan.ts
import '../src/env.js';
import { WAD, hederaTestnet, lendingPoolAbi, parseDeployments, simulatedFeedAbi, testTokenAbi } from '@soft-landing/core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http, parseEventLogs, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const d = parseDeployments(JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, 'utf8')));
const rpc = process.env['HEDERA_RPC_URL'] || 'https://testnet.hashio.io/api';
const ownerKey = (process.env['EVM_PRIVATE_KEY'] || process.env['JUDGE_PRIVATE_KEY']) as Hex;
const borrowerKey = process.env['E2E_BORROWER_KEY'] as Hex;
const delegate = process.env['PHONE_AGENT_ADDRESS'] as Address;
if (!ownerKey || !borrowerKey || !delegate) throw new Error('need EVM_PRIVATE_KEY, E2E_BORROWER_KEY, PHONE_AGENT_ADDRESS');

const transport = http(rpc);
const pub = createPublicClient({ chain: hederaTestnet, transport });
const owner = createWalletClient({ account: privateKeyToAccount(ownerKey), chain: hederaTestnet, transport });
const borrower = createWalletClient({ account: privateKeyToAccount(borrowerKey), chain: hederaTestnet, transport });
const wait = async (label: string, h: Promise<Hex>) => {
  const rc = await pub.waitForTransactionReceipt({ hash: await h });
  if (rc.status !== 'success') throw new Error(`${label} reverted`);
  console.log(label, rc.transactionHash);
  await new Promise((r) => setTimeout(r, 4000)); // relay lag
  return rc;
};

const price = (await pub.readContract({ address: d.SimulatedFeed, abi: simulatedFeedAbi, functionName: 'latestPrice' as never })) as unknown as bigint | readonly [bigint, ...unknown[]];
const p = typeof price === 'bigint' ? price : price[0];
console.log('price', p / WAD);
await wait('mint 1 tBTC', owner.writeContract({ address: d.tBTC, abi: testTokenAbi, functionName: 'mint', args: [borrower.account.address, WAD] }));
await wait('approve', borrower.writeContract({ address: d.tBTC, abi: testTokenAbi, functionName: 'approve', args: [d.LendingPool, WAD] }));
// HF = collateral * price * 0.8 / debt; open at 1.25.
const debt = (p * 8n) / 10n * 100n / 125n;
const rc = await wait(
  'openLoan',
  borrower.writeContract({
    address: d.LendingPool,
    abi: lendingPoolAbi,
    functionName: 'openLoan',
    args: [WAD, debt, { maxRescueFeeBps: 500, targetHF: (125n * WAD) / 100n, autoAccept: false, autoAcceptHF: WAD, delegate, perCommandTopUp: 0n }],
  }),
);
const ev = parseEventLogs({ abi: lendingPoolAbi, logs: rc.logs, eventName: 'LoanOpened' })[0];
console.log('LOAN_ID', (ev?.args as { loanId: bigint }).loanId.toString());
