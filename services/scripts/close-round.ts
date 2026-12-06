// Closes a stuck Rescue_Round whose consent window is over (anyone may call closeRound).
//   cd services; npx tsx scripts/close-round.ts <roundId>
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
const roundId = BigInt(process.argv[2] ?? '0');
const h = await w.writeContract({ address: d.LendingPool, abi: lendingPoolAbi, functionName: 'closeRound' as never, args: [roundId] as never });
const rc = await pub.waitForTransactionReceipt({ hash: h });
console.log('closeRound', roundId.toString(), rc.status, h);
