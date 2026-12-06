// Shows each rescuer's tUSD balance and pool allowance; with "mint" tops each up from the deployer.
import '../src/env.js';
import { hederaTestnet, parseDeployments, testTokenAbi } from '@soft-landing/core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const d = parseDeployments(JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, 'utf8')));
const transport = http(process.env['HEDERA_RPC_URL'] || 'https://testnet.hashio.io/api');
const pub = createPublicClient({ chain: hederaTestnet, transport });
const owner = createWalletClient({ account: privateKeyToAccount((process.env['EVM_PRIVATE_KEY'] || process.env['JUDGE_PRIVATE_KEY']) as Hex), chain: hederaTestnet, transport });
const rescuers: Address[] = ['0x56cbdf1Fe16062551860C3589b7257Cd1bf587f5', '0x678F17519F4f0C1bfd3782001ae993424914b563', '0x72Fb6362dC99774e1dD316dc7696C357f316630E'];
const E = 10n ** 18n;
for (const r of rescuers) {
  const bal = (await pub.readContract({ address: d.tUSD, abi: testTokenAbi, functionName: 'balanceOf', args: [r] })) as bigint;
  const allw = (await pub.readContract({ address: d.tUSD, abi: testTokenAbi, functionName: 'allowance', args: [r, d.LendingPool] })) as bigint;
  console.log(r, 'tUSD', bal / E, 'allowance', allw / E);
  if (process.argv[2] === 'mint' && bal < 200_000n * E) {
    const h = await owner.writeContract({ address: d.tUSD, abi: testTokenAbi, functionName: 'mint', args: [r, 500_000n * E] });
    console.log('  minted', (await pub.waitForTransactionReceipt({ hash: h })).status);
  }
}
