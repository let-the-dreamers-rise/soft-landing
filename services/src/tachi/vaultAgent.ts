/**
 * Vault_Agent (Requirement 26.5 to 26.9, task 16.3). It watches the Hedera side (Mayday messages for the
 * Borrower's Loan on the Bid_Topic, and the Collateral_Asset price) and, on a trigger, proposes one RescueVault
 * action on Tachi Signet with an amount and a reason. The proposal goes to the Decision_Topic on HCS first;
 * the keccak256 of the reason is passed to the vault as `reasonHash`, so the on-chain action and the HCS
 * proposal can be matched.
 *
 * The agent cannot exceed the Vault_Mandate: the contract enforces it. The agent sizes proposals inside the
 * mandate it reads from chain, so its normal actions succeed; the demo also submits one deliberately
 * out-of-mandate action to show the contract refusing it.
 */
import { decodeFunctionResult, encodeFunctionData, keccak256, parseAbi, stringToHex, type Address, type Hex } from 'viem';

export const rescueVaultAbi = parseAbi([
  'struct Mandate { address agent; uint8 allowedActions; uint256 perActionLimit; uint256 dailyLimit; address[4] allowedDestinations; }',
  'function getMandate(address borrower) view returns (Mandate)',
  'function vaultBalance(address borrower) view returns (uint256)',
  'function movedInWindow(address borrower) view returns (uint256)',
  'function topUp(address borrower, uint256 amount, address destination, bytes32 reasonHash) returns (uint256)',
  'function rebalance(address borrower, uint256 amount, address destination, bytes32 reasonHash) returns (uint256)',
  'function deposit(uint256 amount)',
  'function setMandate(address borrower, address agent, uint8 allowedActions, uint256 perActionLimit, uint256 dailyLimit, address[4] allowedDestinations)',
  'event ActionExecuted(address indexed borrower, uint8 indexed actionType, uint256 amount, address indexed destination, uint256 movedInWindow, bytes32 reasonHash)',
  'error NotAgent(address caller)',
  'error ActionNotAllowed(uint8 actionType)',
  'error DestinationNotAllowed(address destination)',
  'error ZeroAmount()',
  'error ExceedsPerActionLimit(uint256 amount, uint256 limit)',
  'error InsufficientVaultBalance(uint256 balance, uint256 amount)',
  'error ExceedsDailyLimit(uint256 movedInWindow, uint256 amount, uint256 limit)',
  'error TooManyActionsInWindow()',
]);

export const vaultTokenAbi = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
]);

export type VaultAction = 'top_up' | 'rebalance';

export type Mandate = {
  agent: Address;
  allowedActions: number;
  perActionLimit: bigint;
  dailyLimit: bigint;
  allowedDestinations: readonly Address[];
};

export type VaultState = { mandate: Mandate; vaultBalance: bigint; movedInWindow: bigint };

/** One price observation: unix seconds and WAD price. */
export type PricePoint = { t: number; priceWad: bigint };

export type Trigger =
  | { kind: 'mayday'; roundId: string; loanId: string }
  | { kind: 'price_drop'; dropBps: number; fromWad: bigint; toWad: bigint };

export type Proposal = {
  action: VaultAction;
  amount: bigint;
  destination: Address;
  reason: string;
  reasonHash: Hex;
  trigger: Trigger;
};

/** 5 % within one hour (Requirement 26.5). */
export const PRICE_DROP_BPS = 500;
export const PRICE_WINDOW_S = 3600;

/**
 * Largest drop from any earlier price in the last hour to the latest price, in basis points, or null if it is
 * under 5 %. Uses the peak in the window, so a fall spread over several samples still counts.
 */
export function priceDropTrigger(points: PricePoint[], now: number): Trigger | null {
  const recent = points.filter((p) => now - p.t <= PRICE_WINDOW_S && p.t <= now).sort((a, b) => a.t - b.t);
  const last = recent[recent.length - 1];
  if (!last || recent.length < 2) return null;
  let peak = recent[0]!.priceWad;
  for (const p of recent) if (p.priceWad > peak) peak = p.priceWad;
  if (peak === 0n || last.priceWad >= peak) return null;
  const dropBps = Number(((peak - last.priceWad) * 10_000n) / peak);
  return dropBps >= PRICE_DROP_BPS ? { kind: 'price_drop', dropBps, fromWad: peak, toWad: last.priceWad } : null;
}

/** Room left under the mandate right now: min(per-action limit, daily limit − moved, vault balance). */
export function headroom(s: VaultState): bigint {
  const daily = s.mandate.dailyLimit > s.movedInWindow ? s.mandate.dailyLimit - s.movedInWindow : 0n;
  let h = s.mandate.perActionLimit < daily ? s.mandate.perActionLimit : daily;
  if (s.vaultBalance < h) h = s.vaultBalance;
  return h;
}

function fmt(wad: bigint): string {
  const whole = wad / 10n ** 18n;
  const frac = ((wad % 10n ** 18n) * 10_000n) / 10n ** 18n;
  return `${whole}.${frac.toString().padStart(4, '0')}`;
}

/**
 * Decides what to do. A Mayday asks for a top_up to the escrow that backs the Hedera loan (destination 0); a
 * price drop alone asks for a rebalance to the safer sub-vault (destination 1) when the mandate allows it,
 * else a top_up. The amount is the full headroom for a Mayday and half of it for a price drop. Returns null
 * when nothing triggered or the mandate leaves no room.
 */
export function decide(s: VaultState, trigger: Trigger | null): Proposal | null {
  if (!trigger) return null;
  const room = headroom(s);
  if (room === 0n) return null;
  const canTop = (s.mandate.allowedActions & 1) === 1;
  const canRebalance = (s.mandate.allowedActions & 2) === 2;
  const dests = s.mandate.allowedDestinations.filter((d) => d !== '0x0000000000000000000000000000000000000000');
  if (dests.length === 0) return null;

  if (!canTop && !canRebalance) return null;
  const prefer: VaultAction = trigger.kind === 'mayday' ? 'top_up' : 'rebalance';
  const action: VaultAction = prefer === 'top_up' ? (canTop ? 'top_up' : 'rebalance') : canRebalance ? 'rebalance' : 'top_up';

  const destination = action === 'rebalance' && dests[1] ? dests[1] : dests[0]!;
  const amount = trigger.kind === 'mayday' ? room : room / 2n || room;
  const why =
    trigger.kind === 'mayday'
      ? `Mayday on Hedera loan ${trigger.loanId} (round ${trigger.roundId})`
      : `Collateral price fell ${(trigger.dropBps / 100).toFixed(2)} % in 1 h (${fmt(trigger.fromWad)} to ${fmt(trigger.toWad)})`;
  const reason = `${why}: ${action} ${fmt(amount)} tBTC to ${destination}, inside the Vault_Mandate.`.slice(0, 280);
  return { action, amount, destination, reason, reasonHash: keccak256(stringToHex(reason)), trigger };
}

/** The Decision_Topic message for a proposal (an HCS message; the vault itself never trusts it). */
export function proposalMessage(p: Proposal, agent: Address, borrower: Address, vault: Address) {
  return {
    type: 'vault_proposal' as const,
    v: 1 as const,
    agent,
    chain: 'tachi-signet' as const,
    vault,
    borrower,
    action: p.action,
    amount: p.amount.toString(),
    destination: p.destination,
    reasonHash: p.reasonHash,
    reason: p.reason,
    trigger: p.trigger.kind,
  };
}

export function actionCalldata(borrower: Address, p: Pick<Proposal, 'action' | 'amount' | 'destination' | 'reasonHash'>): Hex {
  return encodeFunctionData({
    abi: rescueVaultAbi,
    functionName: p.action === 'top_up' ? 'topUp' : 'rebalance',
    args: [borrower, p.amount, p.destination, p.reasonHash],
  });
}

/** Reads the mandate, vault balance and 24 h window through any `read(to, data)` function. */
export async function readVaultState(read: (to: string, data: Hex) => Promise<Hex>, vault: Address, borrower: Address): Promise<VaultState> {
  const enc = (fn: 'getMandate' | 'vaultBalance' | 'movedInWindow') =>
    read(vault, encodeFunctionData({ abi: rescueVaultAbi, functionName: fn, args: [borrower] }));
  const [mRaw, balRaw, movedRaw] = await Promise.all([enc('getMandate'), enc('vaultBalance'), enc('movedInWindow')]);
  const mm = decodeFunctionResult({ abi: rescueVaultAbi, functionName: 'getMandate', data: mRaw });
  const bal = decodeFunctionResult({ abi: rescueVaultAbi, functionName: 'vaultBalance', data: balRaw });
  const moved = decodeFunctionResult({ abi: rescueVaultAbi, functionName: 'movedInWindow', data: movedRaw });
  return {
    mandate: {
      agent: mm.agent,
      allowedActions: Number(mm.allowedActions),
      perActionLimit: mm.perActionLimit,
      dailyLimit: mm.dailyLimit,
      allowedDestinations: mm.allowedDestinations,
    },
    vaultBalance: bal,
    movedInWindow: moved,
  };
}

/**
 * An action the mandate forbids, for the demo: one wei above the per-action limit (or, if the vault balance is
 * the binding limit, above that). The contract rejects it with ExceedsPerActionLimit and moves nothing.
 */
export function outOfMandate(s: VaultState, borrower: Address): Proposal {
  const amount = s.mandate.perActionLimit + 1n;
  const destination = s.mandate.allowedDestinations[0]!;
  const reason = `Demo of the guard: top_up ${fmt(amount)} tBTC, one wei over the per-action limit ${fmt(s.mandate.perActionLimit)}. The vault must refuse.`;
  void borrower;
  return {
    action: 'top_up',
    amount,
    destination,
    reason,
    reasonHash: keccak256(stringToHex(reason)),
    trigger: { kind: 'mayday', roundId: 'demo', loanId: 'demo' },
  };
}
