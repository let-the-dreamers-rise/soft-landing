/**
 * Judge_Mode "Use my own wallet" (Requirement 24.1, 24.2; task 14.2). Pure helpers: contract addresses, loan
 * sizing, the default Rescue_Mandate, the session Agent_Delegate, and readable faucet errors. The panel in
 * components/judge/OwnWalletPanel.tsx wires them to the wallet. Every write goes to Hedera testnet (chain 296)
 * through getHederaWalletClient().
 */
import { BaseError, ContractFunctionRevertedError, getAddress, isAddress, parseAbi, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

export const WAD = 10n ** 18n;
/** Liquidation threshold LT = 0.80 (contracts/src/LendingPool.sol). */
export const LT_WAD = (80n * WAD) / 100n;
/** The pool refuses loans that open below HF 1.20. */
export const MIN_OPEN_HF_WAD = (120n * WAD) / 100n;
/** Rescue_Threshold 1.05: Target_Health_Factor must be above it. */
export const RESCUE_THRESHOLD_WAD = (105n * WAD) / 100n;
/** Max_Bonus 1000 bps: Max_Rescue_Fee must be below it. */
export const MAX_BONUS_BPS = 1000;

/** Where the visitor gets free testnet HBAR for gas. */
export const HEDERA_PORTAL_FAUCET_URL = 'https://portal.hedera.com/faucet';

/** The ABI slices the panel calls. Kept local so the web app does not depend on generated ABI exports. */
export const faucetAbi = parseAbi([
  'function claim() returns (uint256)',
  'function canClaim(address account) view returns (bool)',
  'function nextClaimAt(address account) view returns (uint256)',
  'function claimAmount() view returns (uint256)',
  'error ClaimTooSoon(uint256 nextClaimAt)',
  'error FaucetEmpty(uint256 balance, uint256 needed)',
  'error WrongChain(uint256 chainId)',
]);

export const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

export const feedAbi = parseAbi(['function latestPrice() view returns (uint256)']);

export const poolAbi = parseAbi([
  'function openLoan(uint256 collateralAmt, uint256 borrowAmt, (uint16 maxRescueFeeBps, uint256 targetHF, bool autoAccept, uint256 autoAcceptHF, address delegate, uint256 perCommandTopUp) m) returns (uint256)',
  'function loanCount() view returns (uint256)',
  'function healthFactor(uint256 loanId) view returns (uint256)',
  'event LoanOpened(uint256 indexed loanId, address indexed borrower, uint256 collateral, uint256 debt, uint256 healthFactor)',
  'error HealthFactorBelowMinimum(uint256 hf, uint256 min)',
  'error InsufficientLiquidity(uint256 available, uint256 needed)',
]);

export type OwnWalletConfig = {
  pool: Address;
  faucet: Address;
  collateral: Address;
  feed: Address;
};

/** Reads the deployed addresses from NEXT_PUBLIC_* variables. Returns the names that are missing or invalid. */
export function readOwnWalletConfig(env: Record<string, string | undefined>): { config: OwnWalletConfig | null; missing: string[] } {
  const keys = {
    pool: 'NEXT_PUBLIC_LENDING_POOL_ADDRESS',
    faucet: 'NEXT_PUBLIC_FAUCET_ADDRESS',
    collateral: 'NEXT_PUBLIC_TBTC_ADDRESS',
    feed: 'NEXT_PUBLIC_FEED_ADDRESS',
  } as const;
  const out: Partial<OwnWalletConfig> = {};
  const missing: string[] = [];
  for (const [field, name] of Object.entries(keys) as [keyof OwnWalletConfig, string][]) {
    const v = env[name];
    if (v && isAddress(v, { strict: false })) out[field] = getAddress(v);
    else missing.push(name);
  }
  return missing.length ? { config: null, missing } : { config: out as OwnWalletConfig, missing };
}

export type Mandate = {
  maxRescueFeeBps: number;
  targetHF: bigint;
  autoAccept: boolean;
  autoAcceptHF: bigint;
  delegate: Address;
  perCommandTopUp: bigint;
};

/**
 * The Rescue_Mandate a Judge_Mode loan opens with: rescue fee at most 5 %, rescue back to HF 1.15, no
 * auto-accept (the visitor consents), the session Agent_Delegate, voice top-ups up to 0.25 tBTC per command.
 */
export function defaultMandate(delegate: Address): Mandate {
  return {
    maxRescueFeeBps: 500,
    targetHF: (115n * WAD) / 100n,
    autoAccept: false,
    autoAcceptHF: 0n,
    delegate,
    perCommandTopUp: WAD / 4n,
  };
}

/** Checks the same rules the pool's _validateMandate enforces, so the UI never sends a doomed transaction. */
export function mandateProblem(m: Mandate): string | null {
  if (m.targetHF <= RESCUE_THRESHOLD_WAD) return 'Target health factor must be above 1.05.';
  if (!(Number.isInteger(m.maxRescueFeeBps) && m.maxRescueFeeBps >= 0 && m.maxRescueFeeBps < MAX_BONUS_BPS)) {
    return 'Max rescue fee must be below 10 %.';
  }
  return null;
}

/** HF = collateral × price × LT ÷ debt, all WAD. */
export function healthFactorWad(collateral: bigint, priceWad: bigint, debt: bigint): bigint {
  if (debt === 0n) return (1n << 256n) - 1n;
  return (((collateral * priceWad) / WAD) * LT_WAD) / debt;
}

/**
 * Sizes the loan: borrow as much Test_Stablecoin as keeps the opening HF at `openHfWad` (default 1.25, a
 * little above the 1.20 floor so a price tick between read and write does not revert). Rounded down to
 * whole tUSD, which only raises the HF.
 */
export function planLoan(collateral: bigint, priceWad: bigint, openHfWad: bigint = (125n * WAD) / 100n): { borrow: bigint; hf: bigint } {
  if (collateral <= 0n || priceWad <= 0n) throw new RangeError('collateral and price must be positive');
  if (openHfWad < MIN_OPEN_HF_WAD) throw new RangeError('opening HF must be at least 1.20');
  const raw = (((collateral * priceWad) / WAD) * LT_WAD) / openHfWad;
  const borrow = (raw / WAD) * WAD;
  if (borrow === 0n) throw new RangeError('collateral too small to borrow 1 tUSD');
  return { borrow, hf: healthFactorWad(collateral, priceWad, borrow) };
}

/** Minimal storage interface (window.sessionStorage in the browser). */
export type KeyStore = { getItem(k: string): string | null; setItem(k: string, v: string): void };

const DELEGATE_KEY = 'soft-landing:session-delegate';

/**
 * The session Agent_Delegate: a fresh key kept only in this tab's sessionStorage. It never holds the
 * visitor's funds; the Rescue_Mandate limits what it may do, and the visitor can replace it any time with
 * updateMandate. Closing the tab forgets it.
 */
export function sessionDelegate(store: KeyStore): { address: Address; privateKey: Hex } {
  let pk = store.getItem(DELEGATE_KEY) as Hex | null;
  if (!pk || !/^0x[0-9a-f]{64}$/i.test(pk)) {
    pk = generatePrivateKey();
    store.setItem(DELEGATE_KEY, pk);
  }
  return { address: privateKeyToAccount(pk).address, privateKey: pk };
}

/** Turns a faucet or pool revert into a sentence. `now` is unix seconds. */
export function explainWriteError(err: unknown, now: number = Math.floor(Date.now() / 1000)): string {
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError && reverted.data) {
      const { errorName, args } = reverted.data;
      const a = (args ?? []) as readonly unknown[];
      switch (errorName) {
        case 'ClaimTooSoon': {
          const next = Number(a[0] as bigint);
          const hours = Math.max(1, Math.ceil((next - now) / 3600));
          return `You already claimed test tBTC today. The faucet allows one claim per account every 24 hours; try again in about ${hours} h.`;
        }
        case 'FaucetEmpty':
          return 'The test tBTC faucet is empty. Ask the team to refill it, or use the funded Judge_Mode loan instead.';
        case 'WrongChain':
          return 'This contract only runs on Hedera testnet (chain 296).';
        case 'HealthFactorBelowMinimum':
          return 'The price moved and this loan would open below health factor 1.20. Try again.';
        case 'InsufficientLiquidity':
          return 'The pool has no tUSD left to lend right now.';
        default:
          return `The contract refused: ${errorName}.`;
      }
    }
    return err.shortMessage;
  }
  if (err && typeof err === 'object' && 'code' in err && (err as { code: unknown }).code === 4001) return 'Request cancelled in your wallet.';
  return err instanceof Error ? err.message : 'The transaction failed.';
}

/** Formats a WAD amount with `digits` decimals, rounded down. */
export function formatWad(v: bigint, digits = 2): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const scale = 10n ** BigInt(digits);
  const scaled = (abs * scale) / WAD;
  const whole = (scaled / scale).toLocaleString('en-US');
  const frac = digits > 0 ? '.' + (scaled % scale).toString().padStart(digits, '0') : '';
  return `${neg ? '-' : ''}${whole}${frac}`;
}
