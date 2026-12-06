// After a services restart: close the loan's open round (opened by the old process, so no settler
// tracks it) as soon as the pool allows, so the watcher opens a fresh, tracked round.
//   cd services; npx tsx scripts/unstick.ts <loanId>
import '../src/env.js';
import { hederaTestnet, lendingPoolAbi, parseDeployments } from '@soft-landing/core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const d = parseDeployments(JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, 'utf8')));
const transport = http(process.env['HEDERA_RPC_URL'] || 'https://testnet.hashio.io/api');
const pub = createPublicClient({ chain: hederaTestnet, transport });
const w = createWalletClient({ account: privateKeyToAccount((process.env['EVM_PRIVATE_KEY'] || process.env['JUDGE_PRIVATE_KEY']) as Hex), chain: hederaTestnet, transport });
const loanId = BigInt(process.argv[2] ?? '9');
const t0 = Date.now();
while (Date.now() - t0 < 150_000) {
  const loan = (await pub.readContract({ address: d.LendingPool, abi: lendingPoolAbi, functionName: 'getLoan' as never, args: [loanId] as never })) as { openRoundId: bigint };
  const rid = loan.openRoundId;
  if (rid === 0n) { console.log('no open round'); process.exit(0); }
  try {
    await pub.simulateContract({ address: d.LendingPool, abi: lendingPoolAbi, functionName: 'closeRound' as never, args: [rid] as never, account: w.account });
    const h = await w.writeContract({ address: d.LendingPool, abi: lendingPoolAbi, functionName: 'closeRound' as never, args: [rid] as never });
    console.log('closed', rid.toString(), (await pub.waitForTransactionReceipt({ hash: h })).status);
    process.exit(0);
  } catch {
    console.log(((Date.now() - t0) / 1000).toFixed(0) + 's round', rid.toString(), 'not closable yet');
  }
  await new Promise((r) => setTimeout(r, 4000));
}
console.log('TIMEOUT');
