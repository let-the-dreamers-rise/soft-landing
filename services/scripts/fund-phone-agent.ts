// Sends testnet HBAR for gas from the deployer to the Phone_Agent (its accept/topUp need gas).
//   cd services; npx tsx scripts/fund-phone-agent.ts [hbar]
import '../src/env.js';
import { hederaTestnet } from '@soft-landing/core';
import { createPublicClient, createWalletClient, http, parseEther, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const transport = http(process.env['HEDERA_RPC_URL'] || 'https://testnet.hashio.io/api');
const pub = createPublicClient({ chain: hederaTestnet, transport });
const from = privateKeyToAccount((process.env['EVM_PRIVATE_KEY'] || process.env['JUDGE_PRIVATE_KEY']) as Hex);
const w = createWalletClient({ account: from, chain: hederaTestnet, transport });
const to = process.env['PHONE_AGENT_ADDRESS'] as Address;
const hbar = process.argv[2] ?? '20';
console.log('deployer balance', (await pub.getBalance({ address: from.address })) / 10n ** 18n, 'HBAR');
const hash = await w.sendTransaction({ to, value: parseEther(hbar) });
const rc = await pub.waitForTransactionReceipt({ hash });
console.log('funded', to, hbar, 'HBAR', rc.status, hash);
console.log('agent balance', (await pub.getBalance({ address: to })) / 10n ** 18n, 'HBAR');
