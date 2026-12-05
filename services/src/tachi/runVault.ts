/**
 * Deploys the RescueVault on Tachi Signet and runs the Vault_Agent once (task 16.3): one allowed action and
 * one out-of-mandate action, both real transactions through `@tachibtc/tachi-sdk-ts`, both written with
 * Tachiscan links to deployments/tachi-signet.json.
 */
import { decodeEventLog, encodeFunctionData, maxUint256, type Address, type Hex } from 'viem';
import { tachiscanAddress, type SentTx, type TachiExecutor } from './tachiExec.js';
import {
  actionCalldata,
  decide,
  outOfMandate,
  proposalMessage,
  readVaultState,
  rescueVaultAbi,
  vaultTokenAbi,
  type Proposal,
  type Trigger,
} from './vaultAgent.js';

export type Artifacts = { vaultToken: Hex; rescueVault: Hex };

export type VaultSetup = {
  /** Vault_Collateral the borrower mints and deposits (test tBTC, no value). */
  deposit: bigint;
  perActionLimit: bigint;
  dailyLimit: bigint;
  /** Destination 0: escrow that stands for collateral sent to the Hedera loan. Destination 1: safer sub-vault. */
  escrow: Address;
  safeVault: Address;
};

export const DEFAULT_SETUP: Omit<VaultSetup, 'escrow' | 'safeVault'> = {
  deposit: 10n * 10n ** 18n,
  perActionLimit: 2n * 10n ** 18n,
  dailyLimit: 3n * 10n ** 18n,
};

export type TxRecord = { label: string; hash: string; status: 0 | 1; gasUsed: number; gasLimit: string; url: string; error?: string };

export type VaultRunResult = {
  network: 'tachi-signet';
  chainId: number;
  explorer: string;
  vaultCollateral: string;
  contracts: { VaultToken: string; RescueVault: string };
  links: { VaultToken: string; RescueVault: string };
  borrower: string;
  vaultAgent: string;
  mandate: { allowedActions: number; perActionLimit: string; dailyLimit: string; allowedDestinations: string[] };
  setup: TxRecord[];
  proposal: ReturnType<typeof proposalMessage> | null;
  allowedAction: (TxRecord & { movedInWindow?: string }) | null;
  rejectedAction: TxRecord | null;
  offChainLink: string;
};

export type DecisionSink = (message: Record<string, unknown>) => Promise<{ sequenceNumber?: number; url?: string } | void>;

function rec(label: string, t: SentTx): TxRecord {
  return {
    label,
    hash: t.hash,
    status: t.receipt.status,
    gasUsed: t.receipt.gas_used,
    gasLimit: t.gasLimit.toString(),
    url: t.explorerUrl,
    ...(t.receipt.error ? { error: t.receipt.error } : {}),
  };
}

/** Deploys VaultToken and RescueVault from the borrower key, funds the vault and writes the Vault_Mandate. */
export async function deployVault(borrower: TachiExecutor, agent: Address, art: Artifacts, setup: VaultSetup) {
  const records: TxRecord[] = [];
  const tokenTx = await borrower.deploy(art.vaultToken);
  records.push(rec('Deploy VaultToken', tokenTx));
  const token = tokenTx.contractAddress as Address;
  // RescueVault's only constructor argument is the token address: append it ABI-encoded to the bytecode.
  const init = (art.rescueVault + token.slice(2).toLowerCase().padStart(64, '0')) as Hex;
  const vaultTx = await borrower.deploy(init);
  records.push(rec('Deploy RescueVault', vaultTx));
  const vault = vaultTx.contractAddress as Address;
  const me = borrower.key.address as Address;

  const steps: [string, string, Hex][] = [
    ['Mint test tBTC to borrower', token, encodeFunctionData({ abi: vaultTokenAbi, functionName: 'mint', args: [me, setup.deposit] })],
    ['Approve vault', token, encodeFunctionData({ abi: vaultTokenAbi, functionName: 'approve', args: [vault, maxUint256] })],
    ['Deposit to vault', vault, encodeFunctionData({ abi: rescueVaultAbi, functionName: 'deposit', args: [setup.deposit] })],
    [
      'Borrower sets Vault_Mandate',
      vault,
      encodeFunctionData({
        abi: rescueVaultAbi,
        functionName: 'setMandate',
        args: [
          me,
          agent,
          3,
          setup.perActionLimit,
          setup.dailyLimit,
          [setup.escrow, setup.safeVault, '0x0000000000000000000000000000000000000000', '0x0000000000000000000000000000000000000000'],
        ],
      }),
    ],
  ];
  for (const [label, to, data] of steps) records.push(rec(label, await borrower.call(to, data)));
  return { token, vault, records };
}

/**
 * One agent pass: read the mandate from chain, decide from the trigger, post the proposal to the
 * Decision_Topic, then submit it. Then submit one out-of-mandate action, which the vault must reject.
 */
export async function runAgentOnce(opts: {
  agent: TachiExecutor;
  vault: Address;
  borrower: Address;
  trigger: Trigger | null;
  postDecision: DecisionSink;
  demoRejected?: boolean;
}) {
  const state = await readVaultState((to, data) => opts.agent.read(to, data), opts.vault, opts.borrower);
  if (state.mandate.agent.toLowerCase() !== opts.agent.key.address.toLowerCase()) {
    throw new Error(`this key (${opts.agent.key.address}) is not the Vault_Agent in the mandate (${state.mandate.agent})`);
  }
  const proposal = decide(state, opts.trigger);
  let allowed: (TxRecord & { movedInWindow?: string }) | null = null;
  let posted: ReturnType<typeof proposalMessage> | null = null;
  if (proposal) {
    posted = proposalMessage(proposal, opts.agent.key.address as Address, opts.borrower, opts.vault);
    await opts.postDecision(posted);
    const tx = await opts.agent.call(opts.vault, actionCalldata(opts.borrower, proposal));
    allowed = { ...rec(`Vault_Agent ${proposal.action} (in mandate)`, tx), ...movedFrom(tx) };
  }
  let rejected: TxRecord | null = null;
  if (opts.demoRejected !== false) {
    const bad: Proposal = outOfMandate(state, opts.borrower);
    await opts.postDecision(proposalMessage(bad, opts.agent.key.address as Address, opts.borrower, opts.vault));
    const tx = await opts.agent.call(opts.vault, actionCalldata(opts.borrower, bad), { expectRevert: true });
    if (tx.receipt.status === 1) throw new Error('the out-of-mandate action was NOT rejected: stop and investigate');
    rejected = rec('Vault_Agent top_up over per-action limit (rejected)', tx);
  }
  return { state, proposal: posted, allowed, rejected };
}

function movedFrom(tx: SentTx): { movedInWindow?: string } {
  for (const log of tx.receipt.logs) {
    try {
      const ev = decodeEventLog({ abi: rescueVaultAbi, data: log.data as Hex, topics: log.topics as [Hex, ...Hex[]] });
      if (ev.eventName === 'ActionExecuted') return { movedInWindow: (ev.args as { movedInWindow: bigint }).movedInWindow.toString() };
    } catch {
      /* not ours */
    }
  }
  return {};
}

export function buildResult(args: {
  token: Address;
  vault: Address;
  borrower: Address;
  agent: Address;
  setupRecords: TxRecord[];
  setup: VaultSetup;
  run: Awaited<ReturnType<typeof runAgentOnce>>;
  chainId: number;
}): VaultRunResult {
  return {
    network: 'tachi-signet',
    chainId: args.chainId,
    explorer: 'https://signet.tachibtcscan.com',
    vaultCollateral: 'Test tBTC on Tachi Signet: a test token with no real value.',
    contracts: { VaultToken: args.token, RescueVault: args.vault },
    links: { VaultToken: tachiscanAddress(args.token), RescueVault: tachiscanAddress(args.vault) },
    borrower: args.borrower,
    vaultAgent: args.agent,
    mandate: {
      allowedActions: 3,
      perActionLimit: args.setup.perActionLimit.toString(),
      dailyLimit: args.setup.dailyLimit.toString(),
      allowedDestinations: [args.setup.escrow, args.setup.safeVault],
    },
    setup: args.setupRecords,
    proposal: args.run.proposal,
    allowedAction: args.run.allowed,
    rejectedAction: args.run.rejected,
    offChainLink:
      'The Vault_Agent links this vault to the Hedera Lending_Pool off-chain: it reads Mayday messages and the price on Hedera testnet and acts here. The escrow destination stands for collateral sent to the Hedera loan; no bridge moves it.',
  };
}
