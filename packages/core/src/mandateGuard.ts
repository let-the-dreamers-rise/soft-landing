/**
 * Mandate_Guard: the off-chain pre-flight check that runs after the Borrower
 * says "confirm" and before the Agent_Delegate submits any transaction
 * (Requirement 11.7). It compares a confirmed Fund_Moving_Intent with the
 * on-chain Rescue_Mandate and the current round state.
 *
 * The Lending_Pool enforces the same limits on-chain (Requirement 11.9).
 * This guard exists so the Voice_Agent can refuse early, say why, and offer
 * a wallet signing request when an amount is over the mandate
 * (Requirement 11.8), instead of sending a transaction that reverts.
 *
 * Pure and deterministic. Never throws. Fails closed: any input it cannot
 * check (bad address, bad amount, bad limit) is blocked.
 *
 * Requirements 11.7 and 11.8.
 *
 * @module mandateGuard
 */
import { formatAmount, isFundMoving, type Intent } from './intent.js';

/** Rescue_Round phase as read from the Lending_Pool. */
export type RoundPhase = 'none' | 'bidding' | 'revealing' | 'consent' | 'closed';

/** The on-chain facts the guard checks against. Read fresh from the Lending_Pool before each check. */
export interface MandateState {
  /** EVM address that would sign the transaction (the voice session's signer). */
  sender: string;
  /** Agent_Delegate address stored in the Rescue_Mandate. */
  delegate: string;
  /** Borrower address that owns the Loan. */
  borrower: string;
  /** Per-command voice top-up limit, in the collateral token's smallest unit. */
  perCommandTopUp: bigint;
  /** Top_Up_Reserve still available to the Agent_Delegate, in the smallest unit. */
  reserveRemaining: bigint;
  /** Phase of the Loan's current Rescue_Round. */
  roundPhase: RoundPhase;
  /** True if the Reveal_Window selected a winning Rescue_Bid. */
  hasWinner: boolean;
}

/** Why the guard blocked an Intent. */
export type GuardReason =
  | 'not_fund_moving'
  | 'not_authorised'
  | 'invalid_amount'
  | 'over_per_command'
  | 'over_reserve'
  | 'no_winner'
  | 'wrong_phase';

/** Result of {@link checkIntent}. `amountWei` is set for add_collateral. */
export type GuardResult =
  | { allowed: true; amountWei?: bigint }
  | { allowed: false; reason: GuardReason; needsWalletSignature: boolean };

/** ERC-20 and HTS decimals fit in a uint8. */
const MAX_DECIMALS = 255;

const EVM_ADDRESS = /^0x[0-9a-f]{40}$/;
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

/** Lowercase EVM address, or null if `value` is not a non-zero 20-byte hex address. */
function normaliseAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const a = value.trim().toLowerCase();
  return EVM_ADDRESS.test(a) && a !== ZERO_ADDRESS ? a : null;
}

/** A limit that is not a non-negative bigint counts as zero, so nothing passes it. */
function limitOf(value: unknown): bigint {
  return typeof value === 'bigint' && value > 0n ? value : 0n;
}

/**
 * Converts a token amount to its smallest unit with exact decimal-string
 * arithmetic: the shortest decimal string that identifies the number (the
 * same digits the Intent_Printer reads back) is shifted by `decimals` places.
 * No float multiplication, so 0.1 tBTC is exactly 100000000000000000 wei.
 *
 * Returns null, never a rounded value, if `amount` is not a finite number
 * above zero, if it has more fractional digits than `decimals`, or if
 * `decimals` is not an integer from 0 to 255.
 *
 * @example amountToWei(0.5)     // 500000000000000000n
 * @example amountToWei(1.25, 2) // 125n
 * @example amountToWei(0.001, 2) // null (would need rounding)
 */
export function amountToWei(amount: number, decimals = 18): bigint | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return null;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) return null;
  const m = /^(\d+)(?:\.(\d+))?$/.exec(formatAmount(amount));
  if (!m) return null;
  const whole = m[1] ?? '0';
  const fraction = m[2] ?? '';
  if (fraction.length > decimals) return null;
  const wei = BigInt(whole + fraction.padEnd(decimals, '0'));
  return wei > 0n ? wei : null;
}

function block(reason: GuardReason): GuardResult {
  return {
    allowed: false,
    reason,
    needsWalletSignature: reason === 'over_per_command' || reason === 'over_reserve',
  };
}

/**
 * Checks a confirmed Intent against the Rescue_Mandate. Checks run in this
 * order and the first failure is returned:
 *
 * 1. The Intent is a Fund_Moving_Intent (add_collateral or land_it), else `not_fund_moving`.
 * 2. `sender` is the Agent_Delegate, both are valid non-zero addresses and the
 *    Borrower address is valid, else `not_authorised`. The Borrower's own
 *    wallet is not a voice signer: the Borrower signs directly.
 * 3. add_collateral: the amount converts to a whole number of smallest units
 *    (else `invalid_amount`), is at or below the per-command limit (else
 *    `over_per_command`) and at or below the remaining reserve (else
 *    `over_reserve`). Both over-limit results set `needsWalletSignature`.
 * 4. land_it: the round is in the consent phase (else `wrong_phase`) and has
 *    a winner (else `no_winner`).
 *
 * Never throws; unexpected input is blocked.
 */
export function checkIntent(intent: Intent, state: MandateState, decimals = 18): GuardResult {
  try {
    if (!isFundMoving(intent)) return block('not_fund_moving');

    const sender = normaliseAddress(state?.sender);
    const delegate = normaliseAddress(state?.delegate);
    const borrower = normaliseAddress(state?.borrower);
    if (sender === null || delegate === null || borrower === null || sender !== delegate) {
      return block('not_authorised');
    }

    if (intent.type === 'add_collateral') {
      if (intent.asset !== 'tBTC') return block('invalid_amount');
      const amountWei = amountToWei(intent.amount, decimals);
      if (amountWei === null) return block('invalid_amount');
      if (amountWei > limitOf(state.perCommandTopUp)) return block('over_per_command');
      if (amountWei > limitOf(state.reserveRemaining)) return block('over_reserve');
      return { allowed: true, amountWei };
    }

    if (state.roundPhase !== 'consent') return block('wrong_phase');
    if (state.hasWinner !== true) return block('no_winner');
    return { allowed: true };
  } catch {
    return block('not_authorised');
  }
}
