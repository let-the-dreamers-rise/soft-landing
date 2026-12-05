'use client';

/**
 * viem signers for the live executor: the session Agent_Delegate key (Judge_Mode) and the
 * Borrower's injected wallet. Both only ever talk to Hedera testnet (chain 296).
 */
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from '../chain';
import { getHederaWalletClient } from '../wallet';
import { poolWriteAbi, type PoolSender, type SentTx } from './executor';

type Pub = ReturnType<typeof createPublicClient>;

async function receipt(pub: Pub, hash: `0x${string}`): Promise<SentTx> {
  const r = await pub.waitForTransactionReceipt({ hash });
  return { hash, status: r.status, logs: r.logs };
}

export function delegateSender(privateKey: `0x${string}`, pool: `0x${string}`, rpcUrl: string): PoolSender {
  const account = privateKeyToAccount(privateKey);
  const transport = http(rpcUrl);
  const pub = createPublicClient({ chain: hederaTestnet, transport });
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport });
  return async ({ functionName, args }) => {
    const hash = await wallet.writeContract({
      address: pool,
      abi: poolWriteAbi,
      functionName,
      args: args as [bigint, bigint] & [bigint],
      account,
      chain: hederaTestnet,
    });
    return receipt(pub, hash);
  };
}

export async function walletSender(pool: `0x${string}`, rpcUrl: string): Promise<{ address: string; send: PoolSender }> {
  const wallet = await getHederaWalletClient(); // throws unless the wallet is on chain 296
  const pub = createPublicClient({ chain: hederaTestnet, transport: http(rpcUrl) });
  return {
    address: wallet.account.address,
    send: async ({ functionName, args }) => {
      const hash = await wallet.writeContract({
        address: pool,
        abi: poolWriteAbi,
        functionName,
        args: args as [bigint, bigint] & [bigint],
        account: wallet.account,
        chain: hederaTestnet,
      });
      return receipt(pub, hash);
    },
  };
}
