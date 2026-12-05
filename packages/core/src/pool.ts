/**
 * Typed viem client for the Soft Landing LendingPool on Hedera testnet (chain 296, hashio JSON-RPC).
 *
 * - ABIs come from `forge build` via `scripts/gen-abi.mjs` (see `./abi`).
 * - Addresses come from `deployments/testnet.json`, written by `contracts/script/Deploy.s.sol`
 *   ({@link parseDeployments}).
 * - Reads need no key. Writes need an account; {@link createPoolClient} refuses any chain but 296.
 *
 * Requirements 1.5, 1.6.
 *
 * @module pool
 */
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  getAddress,
  http,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { lendingPoolAbi, simulatedFeedAbi, testTokenAbi, testTokenFaucetAbi } from './abi/index.js';
import { HEDERA_TESTNET_CHAIN_ID } from './agentFleet.js';

export { lendingPoolAbi, simulatedFeedAbi, testTokenAbi, testTokenFaucetAbi };

// HEDERA_TESTNET_CHAIN_ID (296) is exported from agentFleet.ts.
export const HASHIO_RPC_URL = 'https://testnet.hashio.io/api';

/** Hedera testnet as a viem chain (HBAR has 18 decimals on the EVM side). */
export const hederaTestnet: Chain = defineChain({
  id: HEDERA_TESTNET_CHAIN_ID,
  name: 'Hedera Testnet',
  nativeCurrency: { name: 'HBAR', symbol: 'HBAR', decimals: 18 },
  rpcUrls: { default: { http: [HASHIO_RPC_URL] } },
  blockExplorers: { default: { name: 'HashScan', url: 'https://hashscan.io/testnet' } },
  testnet: true,
});

/** Addresses written by the deploy script. */
export type Deployments = {
  chainId: number;
  tBTC: Address;
  tUSD: Address;
  SimulatedFeed: Address;
  LendingPool: Address;
  TestTokenFaucet: Address;
};

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** Validates the parsed contents of `deployments/testnet.json`. Throws a descriptive Error. */
export function parseDeployments(json: unknown): Deployments {
  const root = json as { chainId?: unknown; contracts?: Record<string, unknown> } | null;
  if (!root || typeof root !== 'object' || !root.contracts) throw new Error('deployments: missing "contracts" object');
  if (root.chainId !== HEDERA_TESTNET_CHAIN_ID) {
    throw new Error(`deployments: chainId must be ${HEDERA_TESTNET_CHAIN_ID}, got ${String(root.chainId)}`);
  }
  const pick = (name: string): Address => {
    const v = root.contracts?.[name];
    if (typeof v !== 'string' || !ADDRESS_RE.test(v)) throw new Error(`deployments: contracts.${name} is not an address`);
    return getAddress(v);
  };
  return {
    chainId: HEDERA_TESTNET_CHAIN_ID,
    tBTC: pick('tBTC'),
    tUSD: pick('tUSD'),
    SimulatedFeed: pick('SimulatedFeed'),
    LendingPool: pick('LendingPool'),
    TestTokenFaucet: pick('TestTokenFaucet'),
  };
}

/** Pool enums, mirroring `LendingPool.sol` order. */
export const PoolRoundPhaseNames = ['None', 'Bidding', 'Revealing', 'Consent', 'Closed', 'Settling'] as const;
export const RoundKindName = ['Rescue', 'Liquidation'] as const;
export const RoundStateName = ['None', 'Open', 'Settled', 'Closed'] as const;
export const BidStatusName = ['Committed', 'Revealed', 'Unrevealed', 'OverMaxFee', 'Failed'] as const;

export type Mandate = {
  maxRescueFeeBps: number;
  targetHF: bigint;
  autoAccept: boolean;
  autoAcceptHF: bigint;
  delegate: Address;
  perCommandTopUp: bigint;
};

export type Loan = {
  borrower: Address;
  collateral: bigint;
  debt: bigint;
  mandate: Mandate;
  reserve: bigint;
  openRoundId: bigint;
};

export type Round = {
  loanId: bigint;
  kind: (typeof RoundKindName)[number];
  state: (typeof RoundStateName)[number];
  finalized: boolean;
  bidCount: number;
  winner: number;
  maxFeeBps: number;
  openedAt: number;
  endTime: number;
  revealEnd: number;
  consentEnd: number;
  drandRound: number;
  targetHF: bigint;
};

export type PoolBid = {
  bidder: Address;
  committedAt: number;
  feeBps: number;
  status: (typeof BidStatusName)[number];
  commitment: Hex;
};

export type PoolClient = {
  deployments: Deployments;
  publicClient: PublicClient;
  walletClient: WalletClient | undefined;
  account: Account | undefined;
  // reads
  loanCount(): Promise<bigint>;
  getLoan(loanId: bigint): Promise<Loan>;
  healthFactor(loanId: bigint): Promise<bigint>;
  getRound(roundId: bigint): Promise<Round>;
  getBids(roundId: bigint): Promise<PoolBid[]>;
  PoolRoundPhaseNames(roundId: bigint): Promise<(typeof PoolRoundPhaseNames)[number]>;
  price(): Promise<bigint>;
  feedIsSimulated(): Promise<boolean>;
  crashActive(): Promise<boolean>;
  balanceOf(token: 'tBTC' | 'tUSD', owner: Address): Promise<bigint>;
  repayQuote(loanId: bigint, feeBps: number): Promise<bigint>;
  bidCommitment(roundId: bigint, bidder: Address, feeBps: number, salt: Hex): Promise<Hex>;
  drandRoundForEndTime(endTime: bigint): Promise<bigint>;
  // writes (throw if no account)
  openRescueRound(loanId: bigint): Promise<Hex>;
  openLiquidation(loanId: bigint): Promise<Hex>;
  commit(roundId: bigint, commitment: Hex): Promise<Hex>;
  reveal(roundId: bigint, bidder: Address, feeBps: number, salt: Hex): Promise<Hex>;
  finalize(roundId: bigint): Promise<Hex>;
  accept(roundId: bigint): Promise<Hex>;
  settleAuto(roundId: bigint): Promise<Hex>;
  settleLiquidation(roundId: bigint): Promise<Hex>;
  backstopLiquidation(roundId: bigint): Promise<Hex>;
  closeRound(roundId: bigint): Promise<Hex>;
  approve(token: 'tBTC' | 'tUSD', amount: bigint): Promise<Hex>;
  /** Feed owner only: set a flat simulated price. */
  setPrice(priceWad: bigint): Promise<Hex>;
  /** Feed owner only: labelled crash simulation, linear from start to target over duration seconds. */
  startCrash(startPriceWad: bigint, targetPriceWad: bigint, durationSec: number): Promise<Hex>;
  waitFor(hash: Hex): Promise<{ status: 'success' | 'reverted'; blockNumber: bigint; gasUsed: bigint }>;
};

export type PoolClientOptions = {
  deployments: Deployments;
  rpcUrl?: string;
  /** 0x-prefixed ECDSA key. Omit for a read-only client. */
  privateKey?: Hex;
};

/** Builds a typed client for the pool. Throws if the RPC reports a chain other than 296. */
export function createPoolClient(opts: PoolClientOptions): PoolClient {
  const transport = http(opts.rpcUrl ?? HASHIO_RPC_URL);
  const publicClient = createPublicClient({ chain: hederaTestnet, transport }) as PublicClient;
  const account = opts.privateKey ? privateKeyToAccount(opts.privateKey) : undefined;
  const walletClient = account ? createWalletClient({ account, chain: hederaTestnet, transport }) : undefined;
  const d = opts.deployments;
  const pool = d.LendingPool;

  const read = <T>(fn: string, args: readonly unknown[] = []) =>
    publicClient.readContract({ address: pool, abi: lendingPoolAbi, functionName: fn as never, args: args as never }) as Promise<T>;

  const write = async (fn: string, args: readonly unknown[]): Promise<Hex> => {
    if (!walletClient || !account) throw new Error('pool client is read-only: pass privateKey (EVM_PRIVATE_KEY) to write');
    return walletClient.writeContract({
      address: pool,
      abi: lendingPoolAbi,
      functionName: fn as never,
      args: args as never,
      account,
      chain: hederaTestnet,
    });
  };

  const feedWrite = async (fn: string, args: readonly unknown[]): Promise<Hex> => {
    if (!walletClient || !account) throw new Error('pool client is read-only');
    return walletClient.writeContract({ address: d.SimulatedFeed, abi: simulatedFeedAbi, functionName: fn as never, args: args as never, account, chain: hederaTestnet });
  };

  const tokenAddr = (t: 'tBTC' | 'tUSD') => (t === 'tBTC' ? d.tBTC : d.tUSD);

  return {
    deployments: d,
    publicClient,
    walletClient,
    account,
    loanCount: () => read<bigint>('loanCount'),
    async getLoan(loanId) {
      return normalizeLoan(await read('getLoan', [loanId]));
    },
    healthFactor: (id) => read<bigint>('healthFactor', [id]),
    async getRound(roundId) {
      return normalizeRound(await read('getRound', [roundId]));
    },
    async getBids(roundId) {
      const bids = await read<readonly Record<string, unknown>[]>('getBids', [roundId]);
      return bids.map(normalizeBid);
    },
    async PoolRoundPhaseNames(roundId) {
      const n = Number(await read<number>('PoolRoundPhaseNames', [roundId]));
      return PoolRoundPhaseNames[n] ?? 'None';
    },
    async price() {
      const r = await publicClient.readContract({ address: d.SimulatedFeed, abi: simulatedFeedAbi, functionName: 'latestPrice' as never });
      return r as bigint;
    },
    async feedIsSimulated() {
      return (await publicClient.readContract({ address: d.SimulatedFeed, abi: simulatedFeedAbi, functionName: 'isSimulated' as never })) as boolean;
    },
    async crashActive() {
      return (await publicClient.readContract({ address: d.SimulatedFeed, abi: simulatedFeedAbi, functionName: 'crashActive' as never })) as boolean;
    },
    async balanceOf(token, owner) {
      return (await publicClient.readContract({ address: tokenAddr(token), abi: testTokenAbi, functionName: 'balanceOf', args: [owner] })) as bigint;
    },
    repayQuote: (loanId, feeBps) => read<bigint>('repayQuote', [loanId, feeBps]),
    bidCommitment: (roundId, bidder, feeBps, salt) => read<Hex>('bidCommitment', [roundId, bidder, feeBps, salt]),
    drandRoundForEndTime: (t) => read<bigint>('drandRoundForEndTime', [t]),
    openRescueRound: (id) => write('openRescueRound', [id]),
    openLiquidation: (id) => write('openLiquidation', [id]),
    commit: (roundId, c) => write('commit', [roundId, c]),
    reveal: (roundId, bidder, feeBps, salt) => write('reveal', [roundId, bidder, feeBps, salt]),
    finalize: (id) => write('finalize', [id]),
    accept: (id) => write('accept', [id]),
    settleAuto: (id) => write('settleAuto', [id]),
    settleLiquidation: (id) => write('settleLiquidation', [id]),
    backstopLiquidation: (id) => write('backstopLiquidation', [id]),
    closeRound: (id) => write('closeRound', [id]),
    async approve(token, amount) {
      if (!walletClient || !account) throw new Error('pool client is read-only');
      return walletClient.writeContract({
        address: tokenAddr(token),
        abi: testTokenAbi,
        functionName: 'approve',
        args: [pool, amount],
        account,
        chain: hederaTestnet,
      });
    },
    async setPrice(p) {
      return feedWrite('setPrice', [p]);
    },
    async startCrash(s, t, dur) {
      return feedWrite('startCrash', [s, t, BigInt(dur)]);
    },
    async waitFor(hash) {
      const r = await publicClient.waitForTransactionReceipt({ hash });
      return { status: r.status, blockNumber: r.blockNumber, gasUsed: r.gasUsed };
    },
  };
}

// ---------------------------------------------------------------------------
// Normalizers (viem returns tuples as objects for named outputs)
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;

export function normalizeMandate(m: Raw): Mandate {
  return {
    maxRescueFeeBps: Number(m['maxRescueFeeBps']),
    targetHF: m['targetHF'] as bigint,
    autoAccept: Boolean(m['autoAccept']),
    autoAcceptHF: m['autoAcceptHF'] as bigint,
    delegate: m['delegate'] as Address,
    perCommandTopUp: m['perCommandTopUp'] as bigint,
  };
}

export function normalizeLoan(l: unknown): Loan {
  const r = l as Raw;
  return {
    borrower: r['borrower'] as Address,
    collateral: r['collateral'] as bigint,
    debt: r['debt'] as bigint,
    mandate: normalizeMandate(r['mandate'] as Raw),
    reserve: r['reserve'] as bigint,
    openRoundId: r['openRoundId'] as bigint,
  };
}

export function normalizeRound(x: unknown): Round {
  const r = x as Raw;
  return {
    loanId: r['loanId'] as bigint,
    kind: RoundKindName[Number(r['kind'])] ?? 'Rescue',
    state: RoundStateName[Number(r['state'])] ?? 'None',
    finalized: Boolean(r['finalized']),
    bidCount: Number(r['bidCount']),
    winner: Number(r['winner']),
    maxFeeBps: Number(r['maxFeeBps']),
    openedAt: Number(r['openedAt']),
    endTime: Number(r['endTime']),
    revealEnd: Number(r['revealEnd']),
    consentEnd: Number(r['consentEnd']),
    drandRound: Number(r['drandRound']),
    targetHF: r['targetHF'] as bigint,
  };
}

export function normalizeBid(x: unknown): PoolBid {
  const r = x as Raw;
  return {
    bidder: r['bidder'] as Address,
    committedAt: Number(r['committedAt']),
    feeBps: Number(r['feeBps']),
    status: BidStatusName[Number(r['status'])] ?? 'Committed',
    commitment: r['commitment'] as Hex,
  };
}

/** HashScan link for an EVM transaction hash on Hedera testnet (HashScan resolves 0x hashes). */
export function hashscanEvmTxUrl(hash: Hex): string {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new TypeError(`not an EVM tx hash: ${hash}`);
  return `https://hashscan.io/testnet/transaction/${hash}`;
}

/** HashScan link for an EVM address (account or contract) on Hedera testnet. */
export function hashscanAddressUrl(address: Address): string {
  return `https://hashscan.io/testnet/account/${address}`;
}
