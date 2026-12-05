// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title HFMath
/// @notice Pure fixed-point maths for Soft Landing: Health_Factor, the rescue repay that lands a loan
///         on its Target_Health_Factor, the collateral paid to a rescuer, and the liquidation split
///         that refunds the unused bonus to the borrower (Requirements 1.5, 8.5, 15.6, 15.7).
/// @dev Units, used everywhere in this file:
///      - WAD = 1e18 fixed point for prices, Health_Factor (HF), Liquidation threshold (LT) and
///        Target_Health_Factor (T). HF 1.20 is 1.2e18.
///      - Prices `p` are debt-token units per 1 whole collateral unit, WAD scaled
///        (60,000 tUSD per tBTC is 60_000e18). Collateral `C` and debt `D` are raw 18-decimal amounts.
///      - Fees, bonuses and discounts are basis points: BPS = 10_000 is 100 %.
///
///      Rounding always favours the protocol invariant, then the borrower:
///      - healthFactor rounds DOWN, so a loan never looks safer than it is.
///      - rescueRepay rounds UP and keeps a 1-wei value margin, so the post-rescue HF computed by
///        healthFactor() itself is at or above T (proved in the rescueRepay NatSpec, fuzzed in
///        test/HFMath.t.sol).
///      - collateralOut and liquidationSplit round DOWN, so collateral leaving the loan is never
///        over-counted.
///
///      Every product that is followed by a division goes through mulDiv, a 512-bit
///      multiply-then-divide, so x * y may exceed 2^256 as long as the final result fits.
///      Remaining products are checked Solidity 0.8 arithmetic and revert (never wrap) outside the
///      documented domain, which is many orders of magnitude above any token supply.
///
///      The TypeScript mirror (packages/core/hfMath.ts, bigint) must replicate these exact integer
///      steps, including the 1-wei margin, to match on-chain results bit for bit. Shared vectors live
///      at the top of test/HFMath.t.sol.
library HFMath {
    // ---------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------

    /// @notice 1.0 in 18-decimal fixed point.
    uint256 internal constant WAD = 1e18;
    /// @notice 100 % in basis points.
    uint256 internal constant BPS = 10_000;

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    /// @notice mulDiv was asked to divide by zero.
    error DivisionByZero();
    /// @notice mulDiv's result does not fit in uint256.
    error MulDivOverflow();
    /// @notice A zero price was supplied where collateral must be priced.
    error ZeroPrice();
    /// @notice No repay amount can reach the target: each repaid unit removes at least as much
    ///         LT-weighted collateral as it lifts the HF, because T ≤ (1 + fee) · LT.
    /// @param targetHf Requested Target_Health_Factor, WAD.
    /// @param feeBps Rescue fee in bps.
    /// @param lt Liquidation threshold, WAD.
    error InfeasibleTarget(uint256 targetHf, uint256 feeBps, uint256 lt);
    /// @notice A liquidation discount above Max_Bonus was supplied.
    /// @param discountBps Requested discount in bps.
    /// @param maxBonusBps Max_Bonus in bps.
    error DiscountAboveMaxBonus(uint256 discountBps, uint256 maxBonusBps);

    // ---------------------------------------------------------------------
    // Health factor
    // ---------------------------------------------------------------------

    /// @notice HF = C · p · LT / D, in WAD. Returns type(uint256).max when D == 0 (no debt, no risk).
    /// @dev Integer steps: V = floor(C · p / WAD) is the collateral value in debt units;
    ///      HF = floor(V · LT / D). Both roundings are down, so HF never overstates safety, and
    ///      HF ≥ T (T an integer) holds exactly when V · LT ≥ T · D.
    /// @param collateral C, collateral amount (18 decimals).
    /// @param priceWad p, debt units per collateral unit, WAD.
    /// @param debt D, debt amount (18 decimals).
    /// @param ltWad LT, liquidation threshold, WAD (0.8e18 for 80 %).
    /// @return hfWad Health_Factor, WAD.
    function healthFactor(uint256 collateral, uint256 priceWad, uint256 debt, uint256 ltWad)
        internal
        pure
        returns (uint256 hfWad)
    {
        if (debt == 0) return type(uint256).max;
        return mulDiv(collateralValue(collateral, priceWad), ltWad, debt);
    }

    /// @notice V = C · p / WAD: collateral value in debt units, rounded down.
    /// @param collateral C, collateral amount (18 decimals).
    /// @param priceWad p, debt units per collateral unit, WAD.
    /// @return value V, in debt units.
    function collateralValue(uint256 collateral, uint256 priceWad) internal pure returns (uint256 value) {
        return mulDiv(collateral, priceWad, WAD);
    }

    // ---------------------------------------------------------------------
    // Rescue
    // ---------------------------------------------------------------------

    /// @notice r = (T · D − C · p · LT) / (T − (1 + f) · LT), rounded UP: the debt a rescuer repays so
    ///         the loan lands at or above Target_Health_Factor T after the rescuer takes
    ///         r · (1 + f) of collateral value.
    /// @dev Returns 0 if HF ≥ T. Reverts InfeasibleTarget if T ≤ (1 + f) · LT. Capped at D (a full
    ///      repay leaves no debt, so HF = max).
    ///
    ///      Derivation: after repaying r and paying out r · (1 + f) of value,
    ///      HF' = (V − r(1 + f)) · LT / (D − r) ≥ T  ⇔  r · (T − (1 + f) · LT) ≥ T · D − V · LT.
    ///
    ///      Exact integer steps (scaled by BPS so (1 + f) is exact):
    ///        V    = floor(C · p / WAD)
    ///        num  = (T · D − (V − 1) · LT) · BPS        (V − 1 is the 1-wei margin; 0 if V == 0)
    ///        den  = T · BPS − (BPS + f) · LT
    ///        r    = min(D, ceil(num / den))
    ///
    ///      Why the margin: collateralOut and the post-rescue V each floor, losing < 1 wei of value in
    ///      total. With y = r(1 + f) and V'' the post-rescue value, V'' > V − y − 1, and the choice of
    ///      r gives (V − 1 − y) · LT ≥ T · (D − r). So V'' · LT ≥ T · (D − r), i.e.
    ///      healthFactor(C − collateralOut(r, f, p), p, D − r, LT) ≥ T whenever r < D. The margin
    ///      adds at most ceil(LT · BPS / den) wei of debt to r.
    ///
    ///      Domain: reverts on overflow if T · D or V · LT exceeds 2^256 (D > 5e58 at T = 2e18).
    /// @param collateral C, collateral amount (18 decimals).
    /// @param priceWad p, debt units per collateral unit, WAD.
    /// @param debt D, debt amount (18 decimals).
    /// @param ltWad LT, liquidation threshold, WAD.
    /// @param targetHfWad T, Target_Health_Factor, WAD.
    /// @param feeBps f, rescue fee in bps.
    /// @return repay r, debt units the rescuer repays.
    function rescueRepay(
        uint256 collateral,
        uint256 priceWad,
        uint256 debt,
        uint256 ltWad,
        uint256 targetHfWad,
        uint256 feeBps
    ) internal pure returns (uint256 repay) {
        if (debt == 0) return 0;
        uint256 value = collateralValue(collateral, priceWad);
        // HF ≥ T ⇔ V · LT ≥ T · D (see healthFactor). Checked here without the HF division.
        uint256 weighted = value * ltWad;
        uint256 required = targetHfWad * debt;
        if (weighted >= required) return 0;

        uint256 lifted = targetHfWad * BPS;
        uint256 drained = (BPS + feeBps) * ltWad;
        if (lifted <= drained) revert InfeasibleTarget(targetHfWad, feeBps, ltWad);

        // weighted < required, and (V − 1) · LT ≤ V · LT, so the subtraction cannot underflow.
        uint256 margined = value == 0 ? 0 : (value - 1) * ltWad;
        repay = mulDivUp(required - margined, BPS, lifted - drained);
        if (repay > debt) repay = debt;
    }

    /// @notice collateralOut = r · (1 + f) / p, rounded DOWN: collateral paid to a rescuer that repays
    ///         r for fee f.
    /// @dev Integer step: floor(r · (BPS + f) · WAD / (BPS · p)), one rounding.
    ///      Reverts ZeroPrice if p == 0.
    /// @param repay r, debt units repaid.
    /// @param feeBps f, fee (or bonus) in bps.
    /// @param priceWad p, debt units per collateral unit, WAD.
    /// @return collateralAmount Collateral units (18 decimals).
    function collateralOut(uint256 repay, uint256 feeBps, uint256 priceWad)
        internal
        pure
        returns (uint256 collateralAmount)
    {
        if (priceWad == 0) revert ZeroPrice();
        return mulDiv(repay, (BPS + feeBps) * WAD, BPS * priceWad);
    }

    // ---------------------------------------------------------------------
    // Liquidation
    // ---------------------------------------------------------------------

    /// @notice seized = min(C, R · (1 + MaxBonus) / p); toLiquidator = min(seized, R · (1 + d) / p);
    ///         refund = seized − toLiquidator. Requires d ≤ MaxBonus.
    /// @dev The borrower loses `seized` and gets `refund` back, so the liquidator's net take is
    ///      R · (1 + d) and the unused bonus (MaxBonus − d) returns to the borrower (Requirement 15.6).
    ///      seized == toLiquidator + refund exactly and refund ≥ 0 (Requirement 15.7).
    ///      Both quotients use collateralOut, so each rounds down once.
    ///      Reverts DiscountAboveMaxBonus if d > MaxBonus, ZeroPrice if p == 0.
    /// @param collateral C, collateral in the loan (18 decimals).
    /// @param priceWad p, debt units per collateral unit, WAD.
    /// @param repaid R, debt units the liquidator repays.
    /// @param maxBonusBps MaxBonus, the pool's maximum liquidation bonus in bps.
    /// @param discountBps d, the winning liquidation discount in bps.
    /// @return seized Collateral removed from the loan.
    /// @return toLiquidator Collateral sent to the liquidator.
    /// @return refund Collateral returned to the borrower.
    function liquidationSplit(
        uint256 collateral,
        uint256 priceWad,
        uint256 repaid,
        uint256 maxBonusBps,
        uint256 discountBps
    ) internal pure returns (uint256 seized, uint256 toLiquidator, uint256 refund) {
        if (discountBps > maxBonusBps) revert DiscountAboveMaxBonus(discountBps, maxBonusBps);
        seized = _min(collateral, collateralOut(repaid, maxBonusBps, priceWad));
        toLiquidator = _min(seized, collateralOut(repaid, discountBps, priceWad));
        refund = seized - toLiquidator;
    }

    // ---------------------------------------------------------------------
    // Full-precision multiply-then-divide
    // ---------------------------------------------------------------------

    /// @notice floor(x · y / d) with a 512-bit intermediate product. Reverts DivisionByZero if d == 0
    ///         and MulDivOverflow if the result does not fit in uint256.
    /// @dev Algorithm by Remco Bloemen ("Mathemagic: full multiply", MIT): split x · y into
    ///      hi · 2^256 + lo, subtract the remainder so the division is exact, remove d's factors of two,
    ///      then multiply by d's inverse mod 2^256 found by Newton-Raphson.
    function mulDiv(uint256 x, uint256 y, uint256 d) internal pure returns (uint256 z) {
        if (d == 0) revert DivisionByZero();
        unchecked {
            uint256 lo; // low 256 bits of x · y
            uint256 hi; // high 256 bits of x · y
            assembly ("memory-safe") {
                let mm := mulmod(x, y, not(0))
                lo := mul(x, y)
                hi := sub(sub(mm, lo), lt(mm, lo))
            }

            // Fast path: the product fits in 256 bits.
            if (hi == 0) return lo / d;

            // The quotient fits in 256 bits only if hi < d.
            if (hi >= d) revert MulDivOverflow();

            // Make [hi lo] divisible by d by subtracting the remainder.
            uint256 rem;
            assembly ("memory-safe") {
                rem := mulmod(x, y, d)
                hi := sub(hi, gt(rem, lo))
                lo := sub(lo, rem)
            }

            // Divide out the largest power of two that divides d (d & -d), from d and from [hi lo].
            uint256 twos = d & (~d + 1);
            assembly ("memory-safe") {
                d := div(d, twos)
                lo := div(lo, twos)
                // twos becomes 2^256 / twos (0 - twos wraps to 2^256 - twos).
                twos := add(div(sub(0, twos), twos), 1)
            }
            lo |= hi * twos;

            // d is now odd, so it has an inverse mod 2^256. Seed correct to 4 bits, then six
            // Newton-Raphson steps double the correct bits each time: 8, 16, 32, 64, 128, 256.
            uint256 inv = (3 * d) ^ 2;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;

            // The division is exact, so multiplying by the inverse gives the quotient mod 2^256,
            // which is the true quotient because hi < d guaranteed it fits.
            z = lo * inv;
        }
    }

    /// @notice ceil(x · y / d) with a 512-bit intermediate product. Same reverts as mulDiv.
    function mulDivUp(uint256 x, uint256 y, uint256 d) internal pure returns (uint256 z) {
        z = mulDiv(x, y, d);
        if (mulmod(x, y, d) != 0) {
            if (z == type(uint256).max) revert MulDivOverflow();
            unchecked {
                z += 1;
            }
        }
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }
}
