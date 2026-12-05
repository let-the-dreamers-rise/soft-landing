// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {HFMath} from "../src/lib/HFMath.sol";

// =====================================================================================================
// SHARED VECTORS (inputs -> outputs). packages/core/hfMath.ts must reproduce these bit for bit (task 6.6).
// Units: WAD = 1e18, fees in bps (10000 = 100 %), LT = 0.8e18 in every vector.
//
// V1  healthFactor
//     C = 1e18, p = 60000e18, D = 40000e18
//     -> HF = 1200000000000000000                                  (1.20)
//     rescueRepay(..., T = 1.2e18, f = 200) -> 0                    (HF >= T already)
//
// V2  rescueRepay + collateralOut (loan in the rescue zone, HF 1.04, land at T = 1.20 for a 2 % fee)
//     C = 1e18, p = 52000e18, D = 40000e18, T = 1.2e18, f = 200
//     -> HF before        = 1040000000000000000                   (1.04)
//     -> r                = 16666666666666666666669               (~16,666.67 tUSD, rounded up + 1-wei margin)
//     -> collateralOut    = 326923076923076923                    (~0.3269 tBTC = r * 1.02 / 52000)
//     -> HF after         = 1200000000000000000                   (C - out, D - r: exactly 1.20)
//
// V3  liquidationSplit (HF 0.96, liquidator repays half, MaxBonus 10 %, winning discount 3 %)
//     C = 1e18, p = 48000e18, R = 20000e18, MaxBonus = 1000, d = 300
//     -> seized           = 458333333333333333                    (20000 * 1.10 / 48000)
//     -> toLiquidator     = 429166666666666666                    (20000 * 1.03 / 48000)
//     -> refund           = 29166666666666667                     (7 % unused bonus back to the borrower)
// =====================================================================================================

/// @dev External wrapper so reverts from the internal library can be caught with vm.expectRevert.
contract HFMathHarness {
    function healthFactor(uint256 c, uint256 p, uint256 d, uint256 lt) external pure returns (uint256) {
        return HFMath.healthFactor(c, p, d, lt);
    }

    function rescueRepay(uint256 c, uint256 p, uint256 d, uint256 lt, uint256 t, uint256 f)
        external
        pure
        returns (uint256)
    {
        return HFMath.rescueRepay(c, p, d, lt, t, f);
    }

    function collateralOut(uint256 r, uint256 f, uint256 p) external pure returns (uint256) {
        return HFMath.collateralOut(r, f, p);
    }

    function liquidationSplit(uint256 c, uint256 p, uint256 r, uint256 maxBonus, uint256 d)
        external
        pure
        returns (uint256, uint256, uint256)
    {
        return HFMath.liquidationSplit(c, p, r, maxBonus, d);
    }

    function mulDiv(uint256 x, uint256 y, uint256 d) external pure returns (uint256) {
        return HFMath.mulDiv(x, y, d);
    }

    function mulDivUp(uint256 x, uint256 y, uint256 d) external pure returns (uint256) {
        return HFMath.mulDivUp(x, y, d);
    }
}

/// @notice Unit, vector and fuzz tests for HFMath (Requirements 1.5, 8.5; liquidation split for 15.6, 15.7).
contract HFMathTest is Test {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant LT = 0.8e18;
    uint256 internal constant MAX_BONUS = 1000;

    // Fuzz domain from the task: price 1e15..1e24, amounts up to 1e30, T in (1.05, 2], fee 0..999 bps.
    uint256 internal constant P_MIN = 1e15;
    uint256 internal constant P_MAX = 1e24;
    uint256 internal constant AMT_MAX = 1e30;
    uint256 internal constant T_MIN = 1.05e18 + 1;
    uint256 internal constant T_MAX = 2e18;
    uint256 internal constant FEE_MAX = 999;

    HFMathHarness internal h;

    function setUp() public {
        h = new HFMathHarness();
    }

    // ------------------------------------------------------------------
    // Shared vectors
    // ------------------------------------------------------------------

    function test_V1_HealthFactor() public pure {
        assertEq(HFMath.healthFactor(1e18, 60_000e18, 40_000e18, LT), 1.2e18);
        // HF == T counts as landed.
        assertEq(HFMath.rescueRepay(1e18, 60_000e18, 40_000e18, LT, 1.2e18, 200), 0);
    }

    function test_V2_RescueRepayAndCollateralOut() public pure {
        uint256 c = 1e18;
        uint256 p = 52_000e18;
        uint256 d = 40_000e18;
        assertEq(HFMath.healthFactor(c, p, d, LT), 1.04e18);

        uint256 r = HFMath.rescueRepay(c, p, d, LT, 1.2e18, 200);
        assertEq(r, 16_666_666_666_666_666_666_669);

        uint256 out = HFMath.collateralOut(r, 200, p);
        assertEq(out, 326_923_076_923_076_923);

        assertEq(HFMath.healthFactor(c - out, p, d - r, LT), 1.2e18);
    }

    function test_V3_LiquidationSplit() public pure {
        (uint256 seized, uint256 toLiq, uint256 refund) =
            HFMath.liquidationSplit(1e18, 48_000e18, 20_000e18, MAX_BONUS, 300);
        assertEq(seized, 458_333_333_333_333_333);
        assertEq(toLiq, 429_166_666_666_666_666);
        assertEq(refund, 29_166_666_666_666_667);
        assertEq(seized, toLiq + refund);
    }

    // ------------------------------------------------------------------
    // Edge cases and errors
    // ------------------------------------------------------------------

    function test_HealthFactor_NoDebtIsMax() public pure {
        assertEq(HFMath.healthFactor(1e18, 60_000e18, 0, LT), type(uint256).max);
        assertEq(HFMath.healthFactor(0, 60_000e18, 0, LT), type(uint256).max);
    }

    function test_HealthFactor_NoCollateralIsZero() public pure {
        assertEq(HFMath.healthFactor(0, 60_000e18, 1e18, LT), 0);
    }

    function test_RescueRepay_NoDebtIsZero() public pure {
        assertEq(HFMath.rescueRepay(1e18, 60_000e18, 0, LT, 1.2e18, 200), 0);
    }

    function test_RescueRepay_RevertsWhenTargetInfeasible() public {
        // HF 0.80 < T, and T = 0.88 = (1 + 10 %) * 0.8: no repay can lift the HF.
        vm.expectRevert(abi.encodeWithSelector(HFMath.InfeasibleTarget.selector, 0.88e18, 1000, LT));
        h.rescueRepay(1e18, 40_000e18, 40_000e18, LT, 0.88e18, 1000);
        // Strictly below as well: HF 0.40 < T = 0.5 < 1.0 * 0.8.
        vm.expectRevert(abi.encodeWithSelector(HFMath.InfeasibleTarget.selector, 0.5e18, 0, LT));
        h.rescueRepay(1e18, 20_000e18, 40_000e18, LT, 0.5e18, 0);
    }

    function test_RescueRepay_HealthyLoanSkipsFeasibilityCheck() public pure {
        // HF 1.20 >= T, so the answer is 0 even though T is infeasible for the fee.
        assertEq(HFMath.rescueRepay(1e18, 60_000e18, 40_000e18, LT, 0.88e18, 1000), 0);
    }

    function test_RescueRepay_CappedAtDebt() public pure {
        // No collateral value: the only way to reach T is to repay everything.
        assertEq(HFMath.rescueRepay(0, 60_000e18, 40_000e18, LT, 1.2e18, 200), 40_000e18);
        // Deep underwater (HF 0.08): the uncapped formula exceeds D.
        assertEq(HFMath.rescueRepay(1e18, 4_000e18, 40_000e18, LT, 1.2e18, 200), 40_000e18);
    }

    function test_CollateralOut_RevertsOnZeroPrice() public {
        vm.expectRevert(HFMath.ZeroPrice.selector);
        h.collateralOut(1e18, 200, 0);
    }

    function test_CollateralOut_RoundsDown() public pure {
        // 1 wei of debt at 3 tUSD per unit, no fee: 1/3 of a wei rounds to 0.
        assertEq(HFMath.collateralOut(1, 0, 3e18), 0);
        assertEq(HFMath.collateralOut(3, 0, 3e18), 1);
    }

    function test_LiquidationSplit_RevertsWhenDiscountAboveMaxBonus() public {
        vm.expectRevert(abi.encodeWithSelector(HFMath.DiscountAboveMaxBonus.selector, 1001, 1000));
        h.liquidationSplit(1e18, 48_000e18, 20_000e18, MAX_BONUS, 1001);
    }

    function test_LiquidationSplit_CappedAtCollateral() public pure {
        // R * 1.1 / p = 1.1 tBTC > C = 1 tBTC: everything is seized; the liquidator is paid first.
        (uint256 seized, uint256 toLiq, uint256 refund) =
            HFMath.liquidationSplit(1e18, 40_000e18, 40_000e18, MAX_BONUS, 500);
        assertEq(seized, 1e18);
        assertEq(toLiq, 1e18); // 40000 * 1.05 / 40000 = 1.05 > 1, capped at seized
        assertEq(refund, 0);
    }

    function test_LiquidationSplit_DiscountAtMaxBonusRefundsZero() public pure {
        (uint256 seized, uint256 toLiq, uint256 refund) =
            HFMath.liquidationSplit(1e18, 48_000e18, 20_000e18, MAX_BONUS, MAX_BONUS);
        assertEq(seized, toLiq);
        assertEq(refund, 0);
    }

    // ------------------------------------------------------------------
    // mulDiv
    // ------------------------------------------------------------------

    function test_MulDiv_512BitIntermediate() public pure {
        uint256 max = type(uint256).max;
        assertEq(HFMath.mulDiv(max, max, max), max);
        assertEq(HFMath.mulDiv(max, max - 1, max), max - 1);
        assertEq(HFMath.mulDiv(1 << 255, 4, 8), 1 << 254);
        assertEq(HFMath.mulDivUp(max, max - 1, max), max - 1);
        assertEq(HFMath.mulDivUp(7, 3, 2), 11);
    }

    function test_MulDiv_Reverts() public {
        vm.expectRevert(HFMath.DivisionByZero.selector);
        h.mulDiv(1, 1, 0);
        vm.expectRevert(HFMath.MulDivOverflow.selector);
        h.mulDiv(type(uint256).max, 2, 1);
        vm.expectRevert(HFMath.MulDivOverflow.selector);
        h.mulDivUp(type(uint256).max, type(uint256).max, type(uint256).max - 1);
    }

    /// forge-config: default.fuzz.runs = 5000
    function testFuzz_MulDiv_MatchesNativeWhenNoOverflow(uint128 x, uint128 y, uint256 d) public pure {
        d = bound(d, 1, type(uint256).max);
        uint256 prod = uint256(x) * uint256(y);
        assertEq(HFMath.mulDiv(x, y, d), prod / d);
        assertEq(HFMath.mulDivUp(x, y, d), prod / d + (prod % d == 0 ? 0 : 1));
    }

    /// forge-config: default.fuzz.runs = 5000
    function testFuzz_MulDiv_FullWidthCancels(uint256 x, uint256 y) public pure {
        // x * y overflows 256 bits for most inputs, so this exercises the 512-bit path.
        y = bound(y, 1, type(uint256).max);
        assertEq(HFMath.mulDiv(x, y, y), x);
        assertEq(HFMath.mulDivUp(x, y, y), x);
    }

    // ------------------------------------------------------------------
    // Fuzz: rescue
    // ------------------------------------------------------------------

    /// @notice Any loan in the task's domain: if a partial rescue is needed, it lands at or above T,
    ///         and if the loan is already at or above T, the repay is 0.
    /// forge-config: default.fuzz.runs = 10000
    function testFuzz_RescueLandsAtTarget(uint256 c, uint256 p, uint256 d, uint256 t, uint256 f) public pure {
        c = bound(c, 0, AMT_MAX);
        p = bound(p, P_MIN, P_MAX);
        d = bound(d, 1, AMT_MAX);
        t = bound(t, T_MIN, T_MAX);
        f = bound(f, 0, FEE_MAX);

        uint256 hfBefore = HFMath.healthFactor(c, p, d, LT);
        uint256 r = HFMath.rescueRepay(c, p, d, LT, t, f);
        assertLe(r, d, "repay above debt");

        if (hfBefore >= t) {
            assertEq(r, 0, "healthy loan needs no repay");
            return;
        }
        assertGt(r, 0, "unhealthy loan needs a repay");

        uint256 out = HFMath.collateralOut(r, f, p);
        if (hfBefore >= WAD) assertLe(out, c, "collateralOut above collateral");

        if (r < d) {
            // Partial rescue: C - out must not underflow, and the loan lands on or above T.
            assertLe(out, c, "partial rescue pays out more than the collateral");
            assertGe(HFMath.healthFactor(c - out, p, d - r, LT), t, "HF after rescue below target");
        }
    }

    /// @notice The live case: a loan in the rescue zone (1 <= HF < 1.05). The rescue is always partial,
    ///         pays out no more than the collateral, and lands at or above T.
    /// forge-config: default.fuzz.runs = 10000
    function testFuzz_RescueZoneIsPartialAndLands(uint256 c, uint256 p, uint256 hfWad, uint256 t, uint256 f)
        public
        pure
    {
        p = bound(p, P_MIN, P_MAX);
        c = bound(c, 1e12, AMT_MAX); // collateral value >= 1e9 wei, so dust rounding cannot dominate
        hfWad = bound(hfWad, 1e18, 1.05e18 - 1);
        t = bound(t, T_MIN, T_MAX);
        f = bound(f, 0, FEE_MAX);

        // Debt that puts the loan at hfWad: D = V * LT / hf, rounded down, so HF >= hfWad >= 1.
        uint256 v = HFMath.collateralValue(c, p);
        uint256 d = HFMath.mulDiv(v, LT, hfWad);
        uint256 hfBefore = HFMath.healthFactor(c, p, d, LT);
        assertGe(hfBefore, WAD);
        vm.assume(hfBefore < 1.05e18);

        uint256 r = HFMath.rescueRepay(c, p, d, LT, t, f);
        assertGt(r, 0, "rescue-zone loan needs a repay");
        assertLt(r, d, "rescue-zone repay must be partial");

        uint256 out = HFMath.collateralOut(r, f, p);
        assertLe(out, c, "collateralOut above collateral");
        assertGe(HFMath.healthFactor(c - out, p, d - r, LT), t, "HF after rescue below target");
    }

    // ------------------------------------------------------------------
    // Fuzz: liquidation split
    // ------------------------------------------------------------------

    /// @notice seized == toLiquidator + refund, refund >= 0, nothing above C, and the uncapped split
    ///         matches the formulas.
    /// forge-config: default.fuzz.runs = 10000
    function testFuzz_LiquidationSplitConserves(uint256 c, uint256 p, uint256 repaid, uint256 maxBonus, uint256 disc)
        public
        pure
    {
        c = bound(c, 0, AMT_MAX);
        p = bound(p, P_MIN, P_MAX);
        repaid = bound(repaid, 0, AMT_MAX);
        maxBonus = bound(maxBonus, 0, 5000);
        disc = bound(disc, 0, maxBonus);

        (uint256 seized, uint256 toLiq, uint256 refund) = HFMath.liquidationSplit(c, p, repaid, maxBonus, disc);

        assertLe(seized, c, "seized above collateral");
        assertLe(toLiq, seized, "liquidator paid above seized");
        assertGe(refund, 0);
        assertEq(seized, toLiq + refund, "conservation");

        uint256 fullSeize = HFMath.collateralOut(repaid, maxBonus, p);
        uint256 fullPay = HFMath.collateralOut(repaid, disc, p);
        if (fullSeize <= c) {
            assertEq(seized, fullSeize);
            assertEq(toLiq, fullPay);
        } else {
            assertEq(seized, c);
            assertEq(toLiq, fullPay < c ? fullPay : c);
        }
    }

    /// @notice Discount above Max_Bonus always reverts.
    function testFuzz_LiquidationSplitRejectsDiscountAboveMax(uint256 maxBonus, uint256 disc) public {
        maxBonus = bound(maxBonus, 0, 5000);
        disc = bound(disc, maxBonus + 1, type(uint128).max);
        vm.expectRevert(abi.encodeWithSelector(HFMath.DiscountAboveMaxBonus.selector, disc, maxBonus));
        h.liquidationSplit(1e18, 48_000e18, 20_000e18, maxBonus, disc);
    }
}
