/**
 * Crash_Replay: real Dec 3, 2026 liquidations from public chain logs (Requirement 17).
 *
 * Read-only: `eth_getLogs`, `eth_getBlockByNumber` and `eth_call` against public RPCs. Nothing is
 * signed or sent. Sources:
 * - Morpho Blue `Liquidate` events on Base (Morpho singleton 0xBBBB...FFCb), filtered to the
 *   cbBTC/USDC market Sentora named.
 * - Aave v3 Pool `LiquidationCall` events on Ethereum, Base and Arbitrum.
 *
 * Dollar values: USDC/USDT/DAI-denominated repayments are taken at $1 per token (labelled as such);
 * everything else is priced with the Aave oracle and labelled an estimate unless the oracle was read
 * at the liquidation block itself.
 */
import { formatUnits, parseAbiItem, type Address, type Hex } from 'viem';

export const MORPHO_BLUE_BASE: Address = '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb';
/** Morpho Blue market id for cbBTC/USDC (86% LLTV) on Base. Verified with idToMarketParams by the script. */
export const MORPHO_CBBTC_USDC_BASE: Hex = '0x9103c3b4e834476c9a62ea009ba2c884ee42e94e6e314a26f04d312434191836';

export const MORPHO_LIQUIDATE = parseAbiItem(
  'event Liquidate(bytes32 indexed id, address indexed caller, address indexed borrower, uint256 repaidAssets, uint256 repaidShares, uint256 seizedAssets, uint256 badDebtAssets, uint256 badDebtShares)',
);
export const AAVE_LIQUIDATION_CALL = parseAbiItem(
  'event LiquidationCall(address indexed collateralAsset, address indexed debtAsset, address indexed user, uint256 debtToCover, uint256 liquidatedCollateralAmount, address liquidator, bool receiveAToken)',
);

export type ChainKey = 'base' | 'ethereum' | 'arbitrum';

export const EXPLORERS: Record<ChainKey, string> = {
  base: 'https://basescan.org',
  ethereum: 'https://etherscan.io',
  arbitrum: 'https://arbiscan.io',
};

/** Aave v3 Pool addresses (aave-address-book). The oracle is read from each Pool's ADDRESSES_PROVIDER at run time. */
export const AAVE_V3_POOL: Record<ChainKey, Address> = {
  ethereum: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2',
  base: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5',
  arbitrum: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
};

/** One liquidation, valued in USD. */
export type Liquidation = {
  chain: ChainKey;
  protocol: 'morpho' | 'aave-v3';
  market: string;
  block: number;
  timestamp: number;
  txHash: Hex;
  borrower: Address;
  /** USD value of the debt repaid. */
  repaidUsd: number;
  /** How `repaidUsd` was priced. */
  pricing: 'stablecoin-at-1usd' | 'oracle-at-block' | 'oracle-estimate';
};

export type Window = { startTs: number; endTs: number };

/** Finds the fixed-length window with the most liquidated USD. Returns the window and its liquidations. */
export function busiestWindow(items: readonly Liquidation[], lengthSec: number): Window & { totalUsd: number; count: number } {
  const sorted = [...items].sort((a, b) => a.timestamp - b.timestamp);
  let best = { startTs: 0, endTs: 0, totalUsd: 0, count: 0 };
  let j = 0;
  let sum = 0;
  for (let i = 0; i < sorted.length; i++) {
    sum += sorted[i]!.repaidUsd;
    while (sorted[i]!.timestamp - sorted[j]!.timestamp >= lengthSec) sum -= sorted[j++]!.repaidUsd;
    if (sum > best.totalUsd) best = { startTs: sorted[j]!.timestamp, endTs: sorted[j]!.timestamp + lengthSec, totalUsd: sum, count: i - j + 1 };
  }
  return best;
}

export type Summary = {
  key: string;
  label: string;
  chain: ChainKey;
  contract: Address;
  fromBlock: number;
  toBlock: number;
  count: number;
  totalUsd: number;
  /** True when any item was priced with an oracle at a block other than its own. */
  estimate: boolean;
  pricingNote: string;
  topTxs: { url: string; repaidUsd: number; timestamp: number }[];
};

/** Summarises liquidations inside a window, with explorer links to the largest ones. */
export function summarise(args: { key: string; label: string; chain: ChainKey; contract: Address; fromBlock: number; toBlock: number; items: readonly Liquidation[]; topN?: number }): Summary {
  const inRange = args.items.filter((l) => l.block >= args.fromBlock && l.block <= args.toBlock);
  const totalUsd = inRange.reduce((s, l) => s + l.repaidUsd, 0);
  const estimate = inRange.some((l) => l.pricing === 'oracle-estimate');
  const kinds = [...new Set(inRange.map((l) => l.pricing))];
  const top = [...inRange].sort((a, b) => b.repaidUsd - a.repaidUsd).slice(0, args.topN ?? 5);
  return {
    key: args.key,
    label: args.label,
    chain: args.chain,
    contract: args.contract,
    fromBlock: args.fromBlock,
    toBlock: args.toBlock,
    count: inRange.length,
    totalUsd,
    estimate,
    pricingNote: kinds.map((k) => (k === 'stablecoin-at-1usd' ? 'stablecoin debt at $1 per token' : k === 'oracle-at-block' ? 'Aave oracle price at the liquidation block' : 'Aave oracle price not at the liquidation block (estimate)')).join('; ') || 'no liquidations in range',
    topTxs: top.map((l) => ({ url: `${EXPLORERS[l.chain]}/tx/${l.txHash}`, repaidUsd: l.repaidUsd, timestamp: l.timestamp })),
  };
}

/** USD value of a stablecoin amount at $1 per token. */
export function stableUsd(amount: bigint, decimals: number): number {
  return Number(formatUnits(amount, decimals));
}

/** USD value from an Aave oracle price (8 decimals, USD base currency). */
export function oracleUsd(amount: bigint, decimals: number, price8: bigint): number {
  return Number(formatUnits(amount * price8, decimals + 8));
}
