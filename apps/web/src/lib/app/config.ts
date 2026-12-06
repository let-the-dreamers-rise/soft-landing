/**
 * The Soft Landing app (/app): deployed addresses, ABIs and protocol constants. Hedera testnet only.
 * Addresses come from NEXT_PUBLIC_* variables and fall back to the published testnet deployment
 * (deployments/testnet.json), so the app never shows an empty product because of a missing variable.
 */
import { getAddress, isAddress, parseAbi, type Address } from 'viem';

export const MIRROR_URL = 'https://testnet.mirrornode.hedera.com';
export const HASHSCAN = 'https://hashscan.io/testnet';

const FALLBACK = {
  pool: '0xEE297b8747239fc0E9781A06156Dc7979374acDe',
  feed: '0x399A6Ae24E6515c26e70698B16D9c3Ead6567eD5',
  faucet: '0x5641e1F4069E3CD46571b5BbCd3cB2E601589df2',
  tbtc: '0xB82087273d3026d34d23b116363Ae3d445201290',
  tusd: '0x620c7a7d3579A83f9E1f1a9F8B8bAfAA892a6554',
} as const;

function clean(value: string | undefined): string {
  return (value ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

function pick(value: string | undefined, fallback: string): Address {
  const v = clean(value);
  return getAddress(v && isAddress(v, { strict: false }) ? v : fallback);
}

export const APP = {
  pool: pick(process.env.NEXT_PUBLIC_LENDING_POOL_ADDRESS || process.env.NEXT_PUBLIC_POOL_ADDRESS, FALLBACK.pool),
  feed: pick(process.env.NEXT_PUBLIC_FEED_ADDRESS, FALLBACK.feed),
  faucet: pick(process.env.NEXT_PUBLIC_FAUCET_ADDRESS, FALLBACK.faucet),
  tbtc: pick(process.env.NEXT_PUBLIC_TBTC_ADDRESS, FALLBACK.tbtc),
  tusd: pick(process.env.NEXT_PUBLIC_TUSD_ADDRESS, FALLBACK.tusd),
  bidTopic: clean(process.env.NEXT_PUBLIC_BID_TOPIC_ID) || '0.0.11756567',
};

export const WAD = 10n ** 18n;
export const LT = 8n * 10n ** 17n;
export const MIN_OPEN_HF = 12n * 10n ** 17n;
export const RESCUE_THRESHOLD = 105n * 10n ** 16n;
export const MAX_BONUS_BPS = 1000;
/** Seconds: bidding, reveal and consent windows of a rescue round (LendingPool constants). */
export const ROUND_DURATION = 30;
export const REVEAL_WINDOW = 60;
export const CONSENT_WINDOW = 30;

export const poolAbi = parseAbi([
  'struct Mandate { uint16 maxRescueFeeBps; uint256 targetHF; bool autoAccept; uint256 autoAcceptHF; address delegate; uint256 perCommandTopUp; }',
  'struct Loan { address borrower; uint256 collateral; uint256 debt; Mandate mandate; uint256 reserve; uint256 openRoundId; }',
  'struct Round { uint256 loanId; uint8 kind; uint8 state; bool finalized; uint8 bidCount; uint8 winner; uint16 maxFeeBps; uint64 openedAt; uint64 endTime; uint64 revealEnd; uint64 consentEnd; uint64 drandRound; uint256 targetHF; }',
  'struct Bid { address bidder; uint64 committedAt; uint16 feeBps; uint8 status; bytes32 commitment; }',
  'function openLoan(uint256 collateralAmt, uint256 borrowAmt, Mandate m) returns (uint256 loanId)',
  'function repay(uint256 loanId, uint256 amt)',
  'function withdraw(uint256 loanId, uint256 amt)',
  'function updateMandate(uint256 loanId, Mandate m)',
  'function depositReserve(uint256 loanId, uint256 amt)',
  'function withdrawReserve(uint256 loanId, uint256 amt)',
  'function topUp(uint256 loanId, uint256 amt)',
  'function accept(uint256 roundId) returns (bool)',
  'function loanCount() view returns (uint256)',
  'function getLoan(uint256 loanId) view returns (Loan)',
  'function healthFactor(uint256 loanId) view returns (uint256)',
  'function availableLiquidity() view returns (uint256)',
  'function getRound(uint256 roundId) view returns (Round)',
  'function getBids(uint256 roundId) view returns (Bid[])',
  'function roundPhase(uint256 roundId) view returns (uint8)',
  'function winningBid(uint256 roundId) view returns (bool found, uint8 index, address bidder, uint16 feeBps)',
  'function repayQuote(uint256 loanId, uint256 feeBps) view returns (uint256)',
  'event LoanOpened(uint256 indexed loanId, address indexed borrower, uint256 collateral, uint256 debt, uint256 healthFactor)',
  'event Repaid(uint256 indexed loanId, address indexed payer, uint256 amount, uint256 debtAfter)',
  'event Withdrawn(uint256 indexed loanId, address indexed borrower, uint256 amount, uint256 collateralAfter)',
  'event MandateUpdated(uint256 indexed loanId, Mandate mandate)',
  'event ReserveDeposited(uint256 indexed loanId, uint256 amount, uint256 reserveAfter)',
  'event ToppedUp(uint256 indexed loanId, address indexed caller, uint256 amount, uint256 reserveAfter, uint256 healthFactor)',
  'event ReserveWithdrawn(uint256 indexed loanId, uint256 amount, uint256 reserveAfter)',
  'event RoundOpened(uint256 indexed roundId, uint256 indexed loanId, uint8 kind, uint64 endTime, uint64 drandRound, uint16 maxFeeBps, uint256 targetHF)',
  'event BidCommitted(uint256 indexed roundId, address indexed bidder, uint8 index, bytes32 commitment, uint64 committedAt)',
  'event BidRevealed(uint256 indexed roundId, address indexed bidder, uint8 index, uint16 feeBps, address revealer)',
  'event WinnerSelected(uint256 indexed roundId, address indexed bidder, uint8 index, uint16 feeBps, uint64 consentEnd)',
  'event RescueSettled(uint256 indexed roundId, uint256 indexed loanId, address indexed winner, uint16 feeBps, uint256 repay, uint256 collateralOut, uint256 protocolFee)',
  'event RoundClosed(uint256 indexed roundId, uint256 indexed loanId, uint8 reason)',
  'event LiquidationOpened(uint256 indexed roundId, uint256 indexed loanId, uint64 endTime, uint64 drandRound, uint16 maxBonusBps, uint256 healthFactor)',
  'event LiquidationSettled(uint256 indexed roundId, uint256 indexed loanId, address indexed winner, uint16 discountBps, uint256 repay, uint256 seized, uint256 borrowerRefund, uint256 protocolFee)',
  'error NotBorrower(uint256 loanId, address caller)',
  'error NotBorrowerOrDelegate(uint256 loanId, address caller)',
  'error HealthFactorBelowMinimum(uint256 healthFactor, uint256 minimum)',
  'error InsufficientLiquidity(uint256 available, uint256 requested)',
  'error RepayExceedsDebt(uint256 amount, uint256 debt)',
  'error WithdrawExceedsCollateral(uint256 amount, uint256 collateral)',
  'error TargetHealthFactorTooLow(uint256 targetHF, uint256 rescueThreshold)',
  'error RescueFeeNotBelowMaxBonus(uint256 maxRescueFeeBps, uint256 maxBonusBps)',
  'error MandateLocked(uint256 loanId, uint256 openRoundId)',
  'error ExceedsReserve(uint256 amount, uint256 reserve)',
  'error NotInConsentWindow(uint256 roundId, uint256 time, uint256 revealEnd, uint256 consentEnd)',
  'error RescueBelowTarget(uint256 healthFactorAfter, uint256 targetHF)',
  'error InsufficientCollateral(uint256 needed, uint256 available)',
  'error LoanNotFound(uint256 loanId)',
  'error ZeroAmount()',
  'error WrongChain(uint256 chainId)',
]);

export const tokenAbi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

export const faucetAbi = parseAbi([
  'function claim() returns (uint256)',
  'function canClaim(address account) view returns (bool)',
  'function nextClaimAt(address account) view returns (uint256)',
  'error ClaimTooSoon(uint256 nextClaimAt)',
  'error FaucetEmpty(uint256 balance, uint256 needed)',
]);

export const feedAbi = parseAbi(['function latestPrice() view returns (uint256)', 'function crashActive() view returns (bool)']);

export const PHASES = ['none', 'bidding', 'revealing', 'consent', 'closed', 'settling'] as const;
export type Phase = (typeof PHASES)[number];
export const BID_STATUS = ['sealed', 'revealed', 'not revealed', 'over your cap', 'failed'] as const;
export const CLOSE_REASONS = ['no valid bids', 'all bids failed', 'consent window expired', 'loan recovered on its own'] as const;

export const txUrl = (hash: string) => `${HASHSCAN}/transaction/${hash}`;
export const addressUrl = (a: string) => `${HASHSCAN}/account/${a}`;
export const contractUrl = (a: string) => `${HASHSCAN}/contract/${a}`;
