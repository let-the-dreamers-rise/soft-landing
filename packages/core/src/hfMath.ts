/**
 * Bigint mirror of `contracts/src/lib/HFMath.sol`: Health_Factor, the rescue repay that lands a loan
 * on its Target_Health_Factor, the collateral paid to a rescuer, and the liquidation split that
 * refunds the unused bonus. Every function copies the Solidity integer steps (same roundings, the
 * same 1-wei margin in {@link rescueRepay}, the same uint256 bounds and the same errors), so the
 * Cockpit_UI, Voice_Agent and agents compute exactly what the Lending_Pool will compute.
 * Shared vectors: the top of `contracts/test/HFMath.t.sol`.
 *
 * Units: WAD (1e18) fixed point for prices, HF, LT and T; raw 18-decimal amounts for collateral
 * and debt; basis points (BPS = 10000 is 100 %) for fees, bonuses and discounts. Prices are debt
 * units per whole collateral unit, WAD scaled (60,000 tUSD per tBTC is 60_000n * WAD).
 *
 * The off-chain helpers {@link savingsEstimate} and {@link priceDropToHF1} have no Solidity
 * counterpart; they feed the Saved counter and the Voice_Agent (Requirements 10.2, 10.3).
 *
 * Requirements 8.5, 10.2 and 10.3.
 *
 * @module hfMath
 */

/** 1.0 in 18-decimal fixed point. */
export const WAD = 10n ** 18n;
/** 100 % in basis points. */
export const BPS = 10_000n;
/** type(uint256).max: healthFactor of a loan with no debt. */
export const MAX_UINT256 = (1n << 256n) - 1n;

// ---------------------------------------------------------------------------------------------
// Errors (one class per Solidity custom error, plus checked-arithmetic overflow)
// ---------------------------------------------------------------------------------------------

/** Base class for every error that mirrors an HFMath revert. `solidity` is the on-chain error name. */
export class HFMathError extends Error {
  readonly solidity: string;

  constructor(solidity: string, message: string) {
    super(message);
    this.name = `${solidity}Error`;
    this.solidity = solidity;
  }
}

/** Solidity `DivisionByZero()`: mulDiv was asked to divide by zero. */
export class DivisionByZeroError extends HFMathError {
  constructor() {
    super('DivisionByZero', 'mulDiv division by zero');
  }
}

/** Solidity `MulDivOverflow()`: the mulDiv result does not fit in uint256. */
export class MulDivOverflowError extends HFMathError {
  constructor() {
    super('MulDivOverflow', 'mulDiv result does not fit in uint256');
  }
}

/** Solidity `ZeroPrice()`: a zero price was supplied where collateral must be priced. */
export class ZeroPriceError extends HFMathError {
  constructor() {
    super('ZeroPrice', 'price is zero');
  }
}

/** Solidity `InfeasibleTarget(targetHf, feeBps, lt)`: T ≤ (1 + fee) · LT, so no repay reaches T. */
export class InfeasibleTargetError extends HFMathError {
  constructor(
    readonly targetHf: bigint,
    readonly feeBps: bigint,
    readonly lt: bigint,
  ) {
    super('InfeasibleTarget', `target HF ${targetHf} is unreachable for fee ${feeBps} bps at LT ${lt}`);
  }
}

/** Solidity `DiscountAboveMaxBonus(discountBps, maxBonusBps)`. */
export class DiscountAboveMaxBonusError extends HFMathError {
  constructor(
    readonly discountBps: bigint,
    readonly maxBonusBps: bigint,
  ) {
    super('DiscountAboveMaxBonus', `discount ${discountBps} bps is above Max_Bonus ${maxBonusBps} bps`);
  }
}

/** Solidity 0.8 checked arithmetic, `Panic(0x11)`: a product or difference left the uint256 range. */
export class ArithmeticOverflowError extends HFMathError {
  constructor(op: string) {
    super('Panic(0x11)', `arithmetic overflow or underflow in ${op}`);
  }
}

// ---------------------------------------------------------------------------------------------
// uint256 helpers
// ---------------------------------------------------------------------------------------------

function uint(name: string, x: bigint): bigint {
  if (typeof x !== 'bigint' || x < 0n || x > MAX_UINT256) {
    throw new RangeError(`${name} must be a uint256 bigint, got ${String(x)}`);
  }
  return x;
}

/** Checked uint256 multiply, like Solidity 0.8 `a * b`. */
function mul(a: bigint, b: bigint, op: string): bigint {
  const z = a * b;
  if (z > MAX_UINT256) throw new ArithmeticOverflowError(op);
  return z;
}

/** Checked uint256 add, like Solidity 0.8 `a + b`. */
function add(a: bigint, b: bigint, op: string): bigint {
  const z = a + b;
  if (z > MAX_UINT256) throw new ArithmeticOverflowError(op);
  return z;
}

/** Checked uint256 subtract, like Solidity 0.8 `a - b`. */
function sub(a: bigint, b: bigint, op: string): bigint {
  if (b > a) throw new ArithmeticOverflowError(op);
  return a - b;
}

const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);

// ---------------------------------------------------------------------------------------------
// Full-precision multiply-then-divide
// ---------------------------------------------------------------------------------------------

/** floor(x · y / d) with an unbounded intermediate. Throws DivisionByZero and MulDivOverflow like Solidity. */
export function mulDiv(x: bigint, y: bigint, d: bigint): bigint {
  uint('x', x);
  uint('y', y);
  uint('d', d);
  if (d === 0n) throw new DivisionByZeroError();
  const z = (x * y) / d;
  if (z > MAX_UINT256) throw new MulDivOverflowError();
  return z;
}

/** ceil(x · y / d). Same errors as {@link mulDiv}. */
export function mulDivUp(x: bigint, y: bigint, d: bigint): bigint {
  const z = mulDiv(x, y, d);
  if ((x * y) % d !== 0n) {
    if (z === MAX_UINT256) throw new MulDivOverflowError();
    return z + 1n;
  }
  return z;
}

// ---------------------------------------------------------------------------------------------
// Health factor
// ---------------------------------------------------------------------------------------------

/** V = floor(C · p / WAD): collateral value in debt units. */
export function collateralValue(collateral: bigint, priceWad: bigint): bigint {
  return mulDiv(collateral, priceWad, WAD);
}

/**
 * HF = floor(floor(C · p / WAD) · LT / D), WAD. Returns {@link MAX_UINT256} when D == 0.
 * Rounds down, so a loan never looks safer than it is.
 */
export function healthFactor(collateral: bigint, priceWad: bigint, debt: bigint, ltWad: bigint): bigint {
  uint('collateral', collateral);
  uint('priceWad', priceWad);
  uint('ltWad', ltWad);
  if (uint('debt', debt) === 0n) return MAX_UINT256;
  return mulDiv(collateralValue(collateral, priceWad), ltWad, debt);
}

// ---------------------------------------------------------------------------------------------
// Rescue
// ---------------------------------------------------------------------------------------------

/**
 * The debt a rescuer repays so the loan lands at or above T after taking r · (1 + f) of collateral:
 *
 * ```
 * V   = floor(C · p / WAD)
 * num = (T · D − (V − 1) · LT) · BPS     (V − 1 is the 1-wei margin; 0 if V == 0)
 * den = T · BPS − (BPS + f) · LT
 * r   = min(D, ceil(num / den))
 * ```
 *
 * Returns 0 if D == 0 or HF ≥ T (checked as V · LT ≥ T · D, before the feasibility check).
 *
 * @throws InfeasibleTargetError if T · BPS ≤ (BPS + f) · LT.
 */
export function rescueRepay(
  collateral: bigint,
  priceWad: bigint,
  debt: bigint,
  ltWad: bigint,
  targetHfWad: bigint,
  feeBps: bigint,
): bigint {
  uint('collateral', collateral);
  uint('priceWad', priceWad);
  uint('ltWad', ltWad);
  uint('targetHfWad', targetHfWad);
  uint('feeBps', feeBps);
  if (uint('debt', debt) === 0n) return 0n;
  const value = collateralValue(collateral, priceWad);
  const weighted = mul(value, ltWad, 'value * ltWad');
  const required = mul(targetHfWad, debt, 'targetHfWad * debt');
  if (weighted >= required) return 0n;

  const lifted = mul(targetHfWad, BPS, 'targetHfWad * BPS');
  const drained = mul(add(BPS, feeBps, 'BPS + feeBps'), ltWad, '(BPS + feeBps) * ltWad');
  if (lifted <= drained) throw new InfeasibleTargetError(targetHfWad, feeBps, ltWad);

  const margined = value === 0n ? 0n : (value - 1n) * ltWad;
  const repay = mulDivUp(sub(required, margined, 'required - margined'), BPS, lifted - drained);
  return repay > debt ? debt : repay;
}

/**
 * Collateral paid to a rescuer that repays r for fee f: floor(r · (BPS + f) · WAD / (BPS · p)).
 *
 * @throws ZeroPriceError if p == 0.
 */
export function collateralOut(repay: bigint, feeBps: bigint, priceWad: bigint): bigint {
  uint('repay', repay);
  uint('feeBps', feeBps);
  if (uint('priceWad', priceWad) === 0n) throw new ZeroPriceError();
  return mulDiv(
    repay,
    mul(add(BPS, feeBps, 'BPS + feeBps'), WAD, '(BPS + feeBps) * WAD'),
    mul(BPS, priceWad, 'BPS * priceWad'),
  );
}

// ---------------------------------------------------------------------------------------------
// Liquidation
// ---------------------------------------------------------------------------------------------

/** Result of {@link liquidationSplit}. `seized === toLiquidator + refund` always. */
export interface LiquidationSplit {
  /** Collateral removed from the loan. */
  seized: bigint;
  /** Collateral sent to the liquidator. */
  toLiquidator: bigint;
  /** Collateral returned to the borrower: the unused bonus (MaxBonus − d). */
  refund: bigint;
}

/**
 * seized = min(C, collateralOut(R, MaxBonus, p)); toLiquidator = min(seized, collateralOut(R, d, p));
 * refund = seized − toLiquidator.
 *
 * @throws DiscountAboveMaxBonusError if d > MaxBonus, ZeroPriceError if p == 0.
 */
export function liquidationSplit(
  collateral: bigint,
  priceWad: bigint,
  repaid: bigint,
  maxBonusBps: bigint,
  discountBps: bigint,
): LiquidationSplit {
  uint('collateral', collateral);
  uint('maxBonusBps', maxBonusBps);
  uint('discountBps', discountBps);
  if (discountBps > maxBonusBps) throw new DiscountAboveMaxBonusError(discountBps, maxBonusBps);
  const seized = min(collateral, collateralOut(repaid, maxBonusBps, priceWad));
  const toLiquidator = min(seized, collateralOut(repaid, discountBps, priceWad));
  return { seized, toLiquidator, refund: seized - toLiquidator };
}

// ---------------------------------------------------------------------------------------------
// Off-chain estimates (Saved counter, Voice_Agent)
// ---------------------------------------------------------------------------------------------

/**
 * Estimated Savings of a rescue versus liquidation at Max_Bonus, in debt units:
 * `floor(D · MaxBonus / BPS) − floor(r · f / BPS)`.
 *
 * The first term is the bonus a fixed-bonus liquidation of the whole debt would take; the second is
 * the rescue fee the borrower pays. Negative if the fee would cost more than that bonus.
 *
 * @param debt - D, the loan's debt.
 * @param repay - r, from {@link rescueRepay}.
 * @param feeBps - f, the winning rescue fee.
 * @param maxBonusBps - the pool's Max_Bonus.
 */
export function savingsEstimate(debt: bigint, repay: bigint, feeBps: bigint, maxBonusBps: bigint): bigint {
  return mulDiv(debt, maxBonusBps, BPS) - mulDiv(repay, feeBps, BPS);
}

/**
 * The fractional price drop that sets the Health_Factor to 1, for the Voice_Agent's "a 3.8 percent
 * drop liquidates you" answer (Requirement 10.2). HF is linear in price, so the price at HF 1 is
 * p₁ = D · WAD² / (C · LT) and the drop is 1 − p₁ / p.
 *
 * The ratio p₁ / p is rounded up to the nearest 1e-18, so the drop is rounded down (never overstates
 * the buffer). Returns 0 if HF ≤ 1 already (or there is no collateral value), and 1 if D == 0
 * (only a price of zero could liquidate a loan without debt).
 *
 * @returns A number in [0, 1], for example 0.0384615... for HF 1.04.
 */
export function priceDropToHF1(collateral: bigint, priceWad: bigint, debt: bigint, ltWad: bigint): number {
  uint('collateral', collateral);
  uint('priceWad', priceWad);
  uint('debt', debt);
  uint('ltWad', ltWad);
  if (debt === 0n) return 1;
  const denominator = collateral * ltWad * priceWad;
  if (denominator === 0n) return 0;
  const numerator = debt * WAD * WAD * WAD;
  const ratioWad = (numerator + denominator - 1n) / denominator; // ceil(p₁ / p · WAD)
  if (ratioWad >= WAD) return 0;
  return Number(WAD - ratioWad) / 1e18;
}
