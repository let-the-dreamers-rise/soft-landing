/**
 * Live wiring for `pnpm phone`: Hedera testnet reads and Agent_Delegate writes (viem via hashio,
 * chain 296), HCS submits for Call_Events and Agent_Ledger costs (@hiero-ledger/sdk). Everything
 * here talks to Hedera testnet only.
 */
import { submitMessage, type CallMessage, type LedgerMessage } from '@soft-landing/core';
import { createLiveExecutor, type PoolSender } from '@soft-landing/core/voice/executor';
import { readLoanView, shortAddress, toLoanSnapshot, type ReadClient } from '@soft-landing/core/voice/poolReader';
import type { CallExecutor, LoanSnapshot } from '@soft-landing/core/voice/types';
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Chain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { BrainCost } from './brain.js';
import type { SubmitCall } from './callLog.js';
import type { PhoneConfig } from './config.js';

export const hederaTestnet: Chain = defineChain({
  id: 296,
  name: 'Hedera Testnet',
  nativeCurrency: { name: 'HBAR', symbol: 'HBAR', decimals: 18 },
  rpcUrls: { default: { http: ['https://testnet.hashio.io/api'] } },
  blockExplorers: { default: { name: 'HashScan', url: 'https://hashscan.io/testnet' } },
  testnet: true,
});

const writeAbi = parseAbi(['function topUp(uint256 loanId, uint256 amt)', 'function accept(uint256 roundId) returns (bool settled)']);

/** "Rescuer ending 3 f a 9" reads better on a call than a hex address. */
export function spokenAgentName(names: Map<string, string>, address: string): string {
  const known = names.get(address.toLowerCase());
  if (known) return known;
  const tail = address.slice(-4).toLowerCase().split('').join(' ');
  return /^0x[0-9a-f]{40}$/i.test(address) ? `Rescuer ending ${tail}` : shortAddress(address);
}

export interface LiveChain {
  agentAddress: `0x${string}`;
  readSnapshot(loanId: string): Promise<LoanSnapshot>;
  delegateOf(loanId: string): Promise<string>;
  executor(loanId: string): CallExecutor;
}

/** @param names - rescuer names by lower-case address, read on every snapshot (ENS, see ensNames.ts). */
export function createLiveChain(config: PhoneConfig, names: () => Map<string, string> = () => config.agentNames): LiveChain {
  const account = privateKeyToAccount(config.agentPrivateKey);
  const transport = http(config.chain.rpcUrl, { timeout: 8000 });
  const pub = createPublicClient({ chain: hederaTestnet, transport });
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport });
  const dep = { pool: config.chain.pool, feed: config.chain.feed };
  const client = pub as unknown as ReadClient;

  const readSnapshot = async (loanId: string) => {
    const view = await readLoanView(client, dep, loanId);
    // sender is the Phone_Agent's own address, so the Mandate_Guard checks it against the delegate honestly.
    return toLoanSnapshot(view, { sender: account.address, agentName: (a) => spokenAgentName(names(), a) });
  };

  const send: PoolSender = async ({ functionName, args }) => {
    const chainId = await pub.getChainId();
    if (chainId !== 296) throw new Error(`refusing to sign on chain ${chainId}: Hedera testnet (296) only`);
    const hash = await wallet.writeContract({
      address: config.chain.pool,
      abi: writeAbi,
      functionName,
      args: args as [bigint, bigint] & [bigint],
      account,
      chain: hederaTestnet,
    });
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
    return { hash, status: r.status, logs: r.logs };
  };

  return {
    agentAddress: account.address,
    readSnapshot,
    async delegateOf(loanId) {
      const view = await readLoanView(client, dep, loanId);
      return view.mandate.delegate;
    },
    executor(loanId) {
      return createLiveExecutor({
        loanId,
        delegate: send,
        wallet: async () => {
          throw new Error('the phone cannot open the borrower wallet; sign it in the cockpit');
        },
        readSnapshot: () => readSnapshot(loanId),
      });
    },
  };
}

type HieroClient = Parameters<typeof submitMessage>[0];

async function hieroClient(operatorId: string, operatorKey: string): Promise<HieroClient> {
  const { Client, PrivateKey } = await import('@hiero-ledger/sdk');
  const key =
    operatorKey.startsWith('0x') || /^[0-9a-f]{64}$/i.test(operatorKey)
      ? PrivateKey.fromStringECDSA(operatorKey.replace(/^0x/, ''))
      : PrivateKey.fromStringDer(operatorKey);
  return Client.forTestnet().setOperator(operatorId, key);
}

export interface LiveHcs {
  submitCall: SubmitCall | null;
  logCost: (cost: BrainCost) => void;
}

export async function createLiveHcs(config: PhoneConfig, log: (line: string) => void): Promise<LiveHcs> {
  const { operatorId, operatorKey, callTopicId, ledgerTopicId, agentAccountId } = config.hcs;
  if (!operatorId || !operatorKey) {
    log('[hcs] OPERATOR_ID / OPERATOR_KEY not set: Call_Events and LLM costs stay in this log only.');
    return { submitCall: null, logCost: (c) => log(`[agent-ledger] (not posted) ${c.provider} ${c.model} ${c.costWei} wei`) };
  }
  const client = await hieroClient(operatorId, operatorKey);
  const submitCall: SubmitCall | null = callTopicId
    ? async (msg: CallMessage) => {
        const r = await submitMessage(client, callTopicId, msg);
        return { hashscanUrl: r.hashscanUrl, sequenceNumber: r.sequenceNumber };
      }
    : null;
  if (!callTopicId) log('[hcs] CALL_TOPIC_ID (or LEDGER_TOPIC_ID) not set: run pnpm --filter @soft-landing/services phone:topic.');
  const logCost = (c: BrainCost) => {
    if (!ledgerTopicId) return log(`[agent-ledger] (no LEDGER_TOPIC_ID) ${c.provider} ${c.model} ${c.costWei} wei`);
    const entry: LedgerMessage = {
      type: 'ledger',
      v: 1,
      agent: agentAccountId ?? operatorId,
      action: `phone_llm:${c.purpose}:${c.model}`.slice(0, 64),
      revenue: '0',
      costs: c.costWei.toString(),
      txRef: `${c.provider}:${c.messageId ?? 'no-message-id'}`.slice(0, 200),
    };
    void submitMessage(client, ledgerTopicId, entry).catch((err: unknown) => log(`[agent-ledger] post failed: ${err instanceof Error ? err.message : String(err)}`));
  };
  return { submitCall, logCost };
}
