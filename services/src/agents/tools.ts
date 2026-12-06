/**
 * Hedera Agent Kit V4 tools for Soft Landing bidders (Requirements 5.3, 5.4, 6.5, 15.3).
 *
 * Each tool extends `BaseTool` from `@hashgraph/hedera-agent-kit`, so it runs through the kit's
 * hook pipeline (`preToolExecutionHook` ... `postToolExecutionHook`) and returns the kit's
 * `{ raw, humanMessage }` envelope with `raw.status`. They are bundled as a kit `Plugin`
 * ({@link softLandingPlugin}) so any Agent Kit toolkit (LangChain, AI SDK, MCP) can load them.
 *
 * - `soft_landing_approve_repay`: approve the LendingPool to pull the tUSD repay.
 * - `soft_landing_seal_and_post_bid`: build a Bid_Payload with a fresh salt, tlock-seal it to the
 *   round's drand quicknet round, and post it to the Bid_Topic from the agent's own Hedera account.
 * - `soft_landing_commit_bid`: post the keccak256 Bid_Commitment to the pool.
 *
 * The tools hold the agent's own pool client and HCS client, so every payment comes from the
 * agent's own accounts.
 */
import { BaseTool, type Context, type Plugin } from '@hashgraph/hedera-agent-kit';
import type { Client } from '@hiero-ledger/sdk';
import { commitment, encodeBid, sealBid, type PoolClient } from '@soft-landing/core';
import type { ChainClient } from 'tlock-js';
import { bytesToHex, type Address, type Hex } from 'viem';
import { z } from 'zod';
import type { Bus } from '../bus.js';
import { errMsg } from '../watcher.js';

export type ToolDeps = {
  /** The agent's pool client, signing with the agent's EVM key. */
  pool: Pick<PoolClient, 'approve' | 'commit' | 'waitFor'>;
  /** The agent's EVM address (the bidder inside its Bid_Payloads). */
  bidder: Address;
  bus: Bus;
  /** The agent's own Hedera client, which pays for its HCS messages. Omit to use the bus default. */
  hcsClient?: Client;
  drand?: ChainClient;
  /** Random 32-byte salt. Injectable for tests. */
  randomSalt?: () => Hex;
};

export type ToolOutput<R> = { raw: R & { status?: string }; humanMessage: string };

const decimal = z.string().regex(/^(0|[1-9][0-9]{0,77})$/, 'must be a non-negative integer decimal string');

function defaultSalt(): Hex {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

abstract class SoftLandingTool<P, N> extends BaseTool<P, N> {
  constructor(protected readonly deps: ToolDeps) {
    super();
  }
  override async shouldSecondaryAction(): Promise<boolean> {
    return false;
  }
  override async handleError(error: unknown): Promise<ToolOutput<{ error: string }>> {
    return { raw: { status: 'ERROR', error: errMsg(error) }, humanMessage: `${this.name} failed: ${errMsg(error)}` };
  }
}

// ---------------------------------------------------------------------------

const approveParams = z.object({
  amount: decimal.describe('tUSD amount in wei (18 decimals) the pool may pull for the repay'),
});
type ApproveParams = z.infer<typeof approveParams>;
export type ApproveRaw = { txHash: Hex; amount: string };

export class ApproveRepayTool extends SoftLandingTool<ApproveParams, { amount: bigint }> {
  method = 'soft_landing_approve_repay';
  name = 'Approve rescue repay';
  description = 'Approves the Soft Landing LendingPool to pull the tUSD this agent would repay if its bid wins.';
  parameters = approveParams;
  async normalizeParams(params: ApproveParams) {
    return { amount: BigInt(approveParams.parse(params).amount) };
  }
  async coreAction(p: { amount: bigint }): Promise<ToolOutput<ApproveRaw>> {
    // One allowance serves every round this agent is bidding in at once: an exact-amount approve for
    // a later round on a smaller loan would otherwise overwrite it and make an earlier win unpayable.
    const txHash = await this.deps.pool.approve('tUSD', p.amount * 1000n);
    const rc = await this.deps.pool.waitFor(txHash);
    if (rc.status !== 'success') throw new Error(`approve reverted (tx ${txHash})`);
    return { raw: { txHash, amount: p.amount.toString() }, humanMessage: `Approved ${p.amount} tUSD wei for the pool (tx ${txHash}).` };
  }
}

// ---------------------------------------------------------------------------

const sealParams = z.object({
  kind: z.enum(['rescue', 'liquidation']),
  roundId: decimal,
  bps: z.number().int().min(0).max(10_000).describe('rescue fee or liquidation discount in basis points'),
  drandRound: z.number().int().positive().describe('drand quicknet round recorded for the round end time'),
});
type SealParams = z.infer<typeof sealParams>;
export type SealRaw = { salt: Hex; commitment: Hex; ciphertextPrefix: string; hashscanUrl: string; consensusTimestamp: string };

export class SealAndPostBidTool extends SoftLandingTool<SealParams, SealParams & { roundIdBig: bigint }> {
  method = 'soft_landing_seal_and_post_bid';
  name = 'Seal and post bid';
  description =
    'Encrypts a bid with tlock to the round end (drand quicknet) and posts the ciphertext to the Bid_Topic. Nobody, including this agent, can read it before the round ends.';
  parameters = sealParams;
  async normalizeParams(params: SealParams) {
    const p = sealParams.parse(params);
    return { ...p, roundIdBig: BigInt(p.roundId) };
  }
  async coreAction(p: SealParams & { roundIdBig: bigint }): Promise<ToolOutput<SealRaw>> {
    const salt = (this.deps.randomSalt ?? defaultSalt)();
    const bid = { kind: p.kind, roundId: p.roundIdBig, bidder: this.deps.bidder, bps: p.bps, salt } as const;
    const ct = await sealBid(encodeBid(bid), p.drandRound, this.deps.drand);
    const pub = await this.deps.bus.publish({ type: 'bid', v: 1, roundId: p.roundId, bidder: this.deps.bidder, ct }, this.deps.hcsClient);
    return {
      raw: { salt, commitment: commitment(bid), ciphertextPrefix: ct.slice(0, 24), hashscanUrl: pub.hashscanUrl, consensusTimestamp: pub.consensusTimestamp },
      humanMessage: `Posted sealed bid for round ${p.roundId} (${pub.hashscanUrl}).`,
    };
  }
}

// ---------------------------------------------------------------------------

const commitParams = z.object({
  roundId: decimal,
  commitment: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
});
type CommitParams = z.infer<typeof commitParams>;
export type CommitRaw = { txHash: Hex };

export class CommitBidTool extends SoftLandingTool<CommitParams, { roundId: bigint; commitment: Hex }> {
  method = 'soft_landing_commit_bid';
  name = 'Commit bid';
  description = 'Posts the keccak256 Bid_Commitment for a sealed bid to the LendingPool before the round end.';
  parameters = commitParams;
  async normalizeParams(params: CommitParams) {
    const p = commitParams.parse(params);
    return { roundId: BigInt(p.roundId), commitment: p.commitment as Hex };
  }
  async coreAction(p: { roundId: bigint; commitment: Hex }): Promise<ToolOutput<CommitRaw>> {
    const txHash = await this.deps.pool.commit(p.roundId, p.commitment);
    const rc = await this.deps.pool.waitFor(txHash);
    if (rc.status !== 'success') throw new Error(`commit reverted (tx ${txHash})`);
    return { raw: { txHash }, humanMessage: `Committed bid for round ${p.roundId} (tx ${txHash}).` };
  }
}

// ---------------------------------------------------------------------------

export type SoftLandingTools = { approve: ApproveRepayTool; seal: SealAndPostBidTool; commit: CommitBidTool };

export function createTools(deps: ToolDeps): SoftLandingTools {
  return { approve: new ApproveRepayTool(deps), seal: new SealAndPostBidTool(deps), commit: new CommitBidTool(deps) };
}

/** The tools as an Agent Kit plugin, so a kit toolkit can register them next to the core Hedera tools. */
export function softLandingPlugin(deps: ToolDeps): Plugin {
  const t = createTools(deps);
  return {
    name: 'soft-landing',
    version: '0.1.0',
    description: 'Sealed-bid loan rescue and liquidation auctions on Hedera testnet',
    tools: (_context: Context) => [t.approve, t.seal, t.commit],
  };
}

/** Runs a tool through the Agent Kit pipeline and unwraps its result, throwing on `raw.status === 'ERROR'`. */
export async function runTool<R>(tool: BaseTool, client: Client, context: Context, params: unknown): Promise<R> {
  const out = (await tool.execute(client as never, context, params)) as ToolOutput<R & { error?: string }>;
  if (!out || out.raw.status === 'ERROR') throw new Error(out?.raw.error ?? `${tool.method} failed`);
  return out.raw;
}
