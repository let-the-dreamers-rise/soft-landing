// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LendingPool} from "../src/LendingPool.sol";
import {HFMath} from "../src/lib/HFMath.sol";
import {RoundsBase} from "./LendingPoolRounds.t.sol";

/// @notice Liquidation_Auction and Backstop_Liquidation tests (Task 11.2; Requirements 15.1, 15.3-15.7,
///         16.1, 16.2, 23.2). Real TestToken and SimulatedFeed (labelled simulated price); liquidators
///         are the funded `rescuers` accounts from RoundsBase.
contract LendingPoolLiquidationTest is RoundsBase {
    event LiquidationOpened(
        uint256 indexed roundId,
        uint256 indexed loanId,
        uint64 endTime,
        uint64 drandRound,
        uint16 maxBonusBps,
        uint256 healthFactor
    );
    event LiquidationSettled(
        uint256 indexed roundId,
        uint256 indexed loanId,
        address indexed winner,
        uint16 discountBps,
        uint256 repay,
        uint256 seized,
        uint256 borrowerRefund,
        uint256 protocolFee
    );
    event BackstopLiquidation(
        uint256 indexed roundId,
        uint256 indexed loanId,
        address indexed liquidator,
        uint256 repay,
        uint256 seized,
        uint256 borrowerRefund
    );

    /// @dev HF 0.96 for the default loan (1 tBTC, 40,000 tUSD): liquidatable, collateral still covers
    ///      debt · (1 + Max_Bonus) = 44,000, so no seizure cap applies.
    uint256 internal constant LIQ_PRICE = 48_000e18;
    uint256 internal constant DEBT = 40_000e18;
    uint256 internal constant MAX_BONUS = 1000;

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /// @dev Default loan crashed below HF 1 with a Liquidation_Auction open.
    function _openLoanAndLiquidation() internal returns (uint256 loanId, uint256 roundId) {
        loanId = _openLoan();
        _crash(LIQ_PRICE);
        roundId = pool.openLiquidation(loanId);
    }

    /// @dev Commits all bids, reveals them all, and moves to revealEnd (settlement opens).
    function _runLiquidation(uint256 roundId, uint16[] memory discounts) internal {
        _runAuction(roundId, discounts, _all(discounts.length));
    }

    function _split(uint256 discountBps) internal view returns (uint256 seized, uint256 toWinner, uint256 refund) {
        LendingPool.Loan memory loan = pool.getLoan(1);
        return HFMath.liquidationSplit(loan.collateral, feed.latestPrice(), loan.debt, MAX_BONUS, discountBps);
    }

    // ------------------------------------------------------------------
    // Opening (Requirement 15.1)
    // ------------------------------------------------------------------

    function test_OpenLiquidation_StoresRoundAndEmits() public {
        uint256 loanId = _openLoan();
        _crash(LIQ_PRICE);
        uint64 endTime = uint64(block.timestamp + 30);
        uint64 drandRound = uint64(pool.drandRoundForEndTime(endTime));

        vm.expectEmit(address(pool));
        emit RoundOpened(1, loanId, LendingPool.RoundKind.Liquidation, endTime, drandRound, 1000, 0);
        vm.expectEmit(address(pool));
        emit LiquidationOpened(1, loanId, endTime, drandRound, 1000, 0.96e18);
        vm.prank(stranger); // anyone may open
        uint256 roundId = pool.openLiquidation(loanId);

        LendingPool.Round memory rd = pool.getRound(roundId);
        assertEq(uint8(rd.kind), uint8(LendingPool.RoundKind.Liquidation));
        assertEq(rd.maxFeeBps, 1000);
        assertEq(rd.endTime, endTime);
        assertEq(rd.revealEnd, endTime + 60);
        assertEq(rd.consentEnd, rd.revealEnd); // no consent window
        assertEq(pool.getLoan(loanId).openRoundId, roundId);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Bidding));
    }

    function test_OpenLiquidation_RevertsWhenHealthFactorAtLeastOne() public {
        uint256 loanId = _openLoan();
        // HF 1.20 at opening.
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotLiquidatable.selector, loanId, 1.2e18));
        pool.openLiquidation(loanId);
        // HF exactly 1.0: still not liquidatable.
        _crash(50_000e18);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotLiquidatable.selector, loanId, 1e18));
        pool.openLiquidation(loanId);
    }

    function test_OpenLiquidation_RevertsWhileRescueRoundLive_ThenOpensAfterClose() public {
        (uint256 loanId, uint256 rescueId) = _openLoanAndRound();
        _crash(LIQ_PRICE);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RoundAlreadyOpen.selector, loanId, rescueId));
        pool.openLiquidation(loanId);

        // The expired rescue round (no bids) must be closed first; anyone may do it.
        _warpPastConsent(rescueId);
        pool.closeRound(rescueId);
        uint256 liqId = pool.openLiquidation(loanId);
        assertEq(liqId, rescueId + 1); // shared round counter
    }

    function test_OpenRescueRound_RevertsWhileLiquidationOpen() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndLiquidation();
        feed.setPrice(CRASH_PRICE); // back inside the rescue band
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RoundAlreadyOpen.selector, loanId, roundId));
        pool.openRescueRound(loanId);
    }

    function test_RescueOnlyFunctionsRejectLiquidationRound_AndViceVersa() public {
        (, uint256 roundId) = _openLoanAndLiquidation();
        _warpToConsent(roundId);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotRescueRound.selector, roundId));
        pool.accept(roundId);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotRescueRound.selector, roundId));
        pool.closeRound(roundId);
    }

    function test_SettleLiquidation_RevertsOnRescueRound() public {
        (, uint256 rescueId) = _openLoanAndRound();
        _warpToConsent(rescueId);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotLiquidationRound.selector, rescueId));
        pool.settleLiquidation(rescueId);
    }

    function test_SettleLiquidation_EarlyWhenEveryBidRevealed() public {
        (, uint256 roundId) = _openLoanAndLiquidation();
        _commit(roundId, rescuers[0], 200);
        _warpToReveal(roundId);
        _reveal(roundId, rescuers[0], 200);
        // The only bid is revealed, so settlement opens now (no consent for liquidations).
        assertEq(pool.getRound(roundId).revealEnd, pool.getRound(roundId).endTime);
        assertTrue(pool.settleLiquidation(roundId));
    }

    function test_SettleLiquidation_RevertsBeforeRevealEnd() public {
        (, uint256 roundId) = _openLoanAndLiquidation();
        _commit(roundId, rescuers[0], 200);
        _commit(roundId, rescuers[1], 300); // stays unrevealed, so the full Reveal_Window runs
        _warpToReveal(roundId);
        _reveal(roundId, rescuers[0], 200);
        uint64 revealEnd = pool.getRound(roundId).revealEnd;
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RevealWindowOpen.selector, roundId, revealEnd));
        pool.settleLiquidation(roundId);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Revealing));
    }

    // ------------------------------------------------------------------
    // Winner selection and settlement (Requirements 15.4-15.7)
    // ------------------------------------------------------------------

    function test_Settle_LowestDiscountWins_RefundPaidToBorrowerSameTx() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(500, 200, 800));
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Settling));

        (uint256 seized, uint256 toWinner, uint256 refund) = _split(200);
        // 40,000 · 1.10 / 48,000 and 40,000 · 1.02 / 48,000 tBTC.
        assertEq(seized, uint256(44_000e18) * 1e18 / LIQ_PRICE);
        assertEq(toWinner, uint256(40_800e18) * 1e18 / LIQ_PRICE);
        assertEq(refund, seized - toWinner);
        assertGt(refund, 0);

        address winner = rescuers[1];
        uint256 aliceBefore = tbtc.balanceOf(alice);
        uint256 poolBefore = tbtc.balanceOf(address(pool));
        uint256 winnerTusdBefore = tusd.balanceOf(winner);

        vm.expectEmit(address(pool));
        emit LiquidationSettled(roundId, loanId, winner, 200, DEBT, seized, refund, 0);
        vm.prank(stranger); // permissionless, no consent
        assertTrue(pool.settleLiquidation(roundId));

        assertEq(tbtc.balanceOf(alice) - aliceBefore, refund);
        assertEq(tbtc.balanceOf(winner), toWinner);
        assertEq(poolBefore - tbtc.balanceOf(address(pool)), seized);
        assertEq(winnerTusdBefore - tusd.balanceOf(winner), DEBT);

        LendingPool.Loan memory loan = pool.getLoan(loanId);
        assertEq(loan.debt, 0);
        assertEq(loan.collateral, 1e18 - seized);
        assertEq(loan.openRoundId, 0);
        assertEq(pool.totalDebt(), 0);
        assertEq(pool.totalCollateral(), 1e18 - seized);
        assertEq(uint8(pool.getRound(roundId).state), uint8(LendingPool.RoundState.Settled));
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Closed));

        // The borrower keeps the rest of the collateral and can withdraw it (no debt left).
        vm.prank(alice);
        pool.withdraw(loanId, loan.collateral);
    }

    function test_Settle_TieGoesToEarliestCommit() public {
        (, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(300, 300));
        (bool found, uint8 index, address bidder, uint16 bps) = pool.winningBid(roundId);
        assertTrue(found);
        assertEq(index, 0);
        assertEq(bidder, rescuers[0]);
        assertEq(bps, 300);
        assertTrue(pool.settleLiquidation(roundId));
        (, uint256 toWinner,) = HFMath.liquidationSplit(1e18, LIQ_PRICE, DEBT, MAX_BONUS, 300);
        assertEq(tbtc.balanceOf(rescuers[0]), toWinner);
        assertEq(tbtc.balanceOf(rescuers[1]), 0);
    }

    function test_Settle_DiscountAboveMaxBonusExcluded() public {
        (, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(1001, 900));
        vm.expectEmit(address(pool));
        emit BidExcluded(roundId, rescuers[0], 0, LendingPool.BidStatus.OverMaxFee);
        pool.finalize(roundId);
        assertTrue(pool.settleLiquidation(roundId));
        assertEq(uint8(pool.getBids(roundId)[0].status), uint8(LendingPool.BidStatus.OverMaxFee));
        assertEq(tbtc.balanceOf(rescuers[0]), 0);
        (, uint256 toWinner,) = HFMath.liquidationSplit(1e18, LIQ_PRICE, DEBT, MAX_BONUS, 900);
        assertEq(tbtc.balanceOf(rescuers[1]), toWinner);
    }

    function test_Settle_ZeroDiscountRefundsWholeBonus() public {
        (, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(0));
        (uint256 seized, uint256 toWinner, uint256 refund) = _split(0);
        uint256 aliceBefore = tbtc.balanceOf(alice);
        assertTrue(pool.settleLiquidation(roundId));
        assertEq(toWinner, uint256(DEBT) * 1e18 / LIQ_PRICE);
        assertEq(tbtc.balanceOf(alice) - aliceBefore, refund);
        assertEq(seized, toWinner + refund);
    }

    function test_Settle_FailedWinnerFallsBackToNextBidSameTx() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(100, 400, 250));
        vm.prank(rescuers[0]);
        tusd.approve(address(pool), 0); // best bidder cannot pay

        (uint256 seized, uint256 toWinner, uint256 refund) = _split(250);
        vm.expectEmit(address(pool));
        emit WinnerSelected(roundId, rescuers[2], 2, 250, pool.getRound(roundId).consentEnd);
        vm.expectEmit(address(pool));
        emit LiquidationSettled(roundId, loanId, rescuers[2], 250, DEBT, seized, refund, 0);
        assertTrue(pool.settleLiquidation(roundId));

        assertEq(uint8(pool.getBids(roundId)[0].status), uint8(LendingPool.BidStatus.Failed));
        assertEq(tbtc.balanceOf(rescuers[2]), toWinner);
        assertEq(tbtc.balanceOf(rescuers[0]), 0);
    }

    function test_Settle_ProtocolFeeTakenFromRefund_Conserves() public {
        vm.prank(owner);
        pool.setProtocolFee(1000, treasury); // 10 % of the refund
        (uint256 loanId, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(200));
        (uint256 seized, uint256 toWinner, uint256 refund) = _split(200);
        uint256 fee = refund * 1000 / 10_000;

        uint256 aliceBefore = tbtc.balanceOf(alice);
        vm.expectEmit(address(pool));
        emit ProtocolFeeCharged(LendingPool.FeeKind.BorrowerRefund, refund, fee);
        vm.expectEmit(address(pool));
        emit LiquidationSettled(roundId, loanId, rescuers[0], 200, DEBT, seized, refund - fee, fee);
        assertTrue(pool.settleLiquidation(roundId));

        uint256 netRefund = tbtc.balanceOf(alice) - aliceBefore;
        assertEq(netRefund, refund - fee);
        assertEq(tbtc.balanceOf(treasury), fee);
        assertEq(seized, tbtc.balanceOf(rescuers[0]) + netRefund + tbtc.balanceOf(treasury));
        assertEq(tbtc.balanceOf(rescuers[0]), toWinner);
    }

    function test_Settle_PriceRecovered_ClosesRecovered() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(200));
        feed.setPrice(PRICE);
        vm.expectEmit(address(pool));
        emit RoundClosed(roundId, loanId, LendingPool.CloseReason.Recovered);
        assertFalse(pool.settleLiquidation(roundId));
        assertEq(pool.getLoan(loanId).debt, DEBT);
        assertEq(pool.getLoan(loanId).openRoundId, 0);
        assertEq(tusd.balanceOf(rescuers[0]), 10_000_000e18); // nothing pulled
    }

    // ------------------------------------------------------------------
    // Backstop (Requirement 16)
    // ------------------------------------------------------------------

    function test_Backstop_NoValidBid_AtMaxBonus_RefundZero() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndLiquidation();
        _runAuction(roundId, _fees(1001, 300), _bools(true, false)); // over cap and unrevealed
        assertFalse(pool.settleLiquidation(roundId)); // finalizes, no winner, round stays open
        assertEq(uint8(pool.getRound(roundId).state), uint8(LendingPool.RoundState.Open));
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Settling));

        (uint256 seized, uint256 toWinner, uint256 refund) = _split(MAX_BONUS);
        assertEq(seized, toWinner);
        assertEq(refund, 0);

        address backstop = rescuers[5];
        uint256 aliceBefore = tbtc.balanceOf(alice);
        vm.expectEmit(address(pool));
        emit BackstopLiquidation(roundId, loanId, backstop, DEBT, seized, 0);
        vm.prank(backstop);
        assertTrue(pool.backstopLiquidation(roundId));

        assertEq(tbtc.balanceOf(backstop), seized);
        assertEq(tbtc.balanceOf(alice), aliceBefore);
        assertEq(pool.getLoan(loanId).debt, 0);
        assertEq(pool.getLoan(loanId).collateral, 1e18 - seized);
        assertEq(uint8(pool.getRound(roundId).state), uint8(LendingPool.RoundState.Settled));
    }

    function test_Backstop_NoBidsAtAll_WorksWithoutPriorSettle() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndLiquidation();
        _warpToConsent(roundId);
        vm.prank(rescuers[3]);
        assertTrue(pool.backstopLiquidation(roundId));
        assertEq(pool.getLoan(loanId).debt, 0);
    }

    function test_Backstop_AllWinnersFailed() public {
        (, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(100, 200));
        vm.prank(rescuers[0]);
        tusd.approve(address(pool), 0);
        vm.prank(rescuers[1]);
        tusd.approve(address(pool), 0);
        assertFalse(pool.settleLiquidation(roundId));
        vm.prank(rescuers[5]);
        assertTrue(pool.backstopLiquidation(roundId));
    }

    function test_Backstop_RevertsWhileWinnerStands() public {
        (, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(400));
        vm.expectRevert(abi.encodeWithSelector(LendingPool.LiquidationHasWinner.selector, roundId, uint8(0)));
        pool.backstopLiquidation(roundId);
    }

    function test_Backstop_SeizureCappedAtCollateralInBadDebt() public {
        uint256 loanId = _openLoan();
        _crash(30_000e18); // collateral worth 30,000 < debt 40,000
        uint256 roundId = pool.openLiquidation(loanId);
        _warpToConsent(roundId);
        vm.prank(rescuers[5]);
        pool.backstopLiquidation(roundId);
        assertEq(tbtc.balanceOf(rescuers[5]), 1e18);
        assertEq(pool.getLoan(loanId).collateral, 0);
    }

    // ------------------------------------------------------------------
    // Fuzz: invariants (Requirements 15.6, 15.7, 23.2)
    // ------------------------------------------------------------------

    /// @notice For every price below HF 1, discount ≤ Max_Bonus and protocol fee ≤ cap: the gross refund
    ///         equals HFMath.liquidationSplit (≥ 0), and seized == winner + borrower refund + protocol fee,
    ///         matched by the pool's tBTC balance.
    function testFuzz_LiquidationRefundAndConservation(uint256 price, uint16 discount, uint256 feeBps) public {
        price = bound(price, 1e18, 49_999e18); // HF < 1 for 1 tBTC / 40,000 tUSD
        discount = uint16(bound(discount, 0, MAX_BONUS));
        feeBps = bound(feeBps, 0, 2000);
        vm.prank(owner);
        pool.setProtocolFee(feeBps, treasury);

        uint256 loanId = _openLoan();
        feed.setPrice(price);
        uint256 roundId = pool.openLiquidation(loanId);
        _runLiquidation(roundId, _fees(discount));

        (uint256 seized, uint256 toWinner, uint256 refund) =
            HFMath.liquidationSplit(1e18, price, DEBT, MAX_BONUS, discount);
        uint256 aliceBefore = tbtc.balanceOf(alice);
        uint256 poolBefore = tbtc.balanceOf(address(pool));
        assertTrue(pool.settleLiquidation(roundId));

        uint256 netRefund = tbtc.balanceOf(alice) - aliceBefore;
        uint256 fee = tbtc.balanceOf(treasury);
        assertGe(netRefund + fee, 0);
        assertEq(netRefund + fee, refund);
        assertEq(fee, refund * feeBps / 10_000);
        assertEq(tbtc.balanceOf(rescuers[0]), toWinner);
        assertEq(seized, tbtc.balanceOf(rescuers[0]) + netRefund + fee);
        assertEq(poolBefore - tbtc.balanceOf(address(pool)), seized);
        assertEq(pool.getLoan(loanId).collateral, 1e18 - seized);
        // The liquidator never takes more than Max_Bonus worth, and the refund is the unused bonus.
        _assertWinnerCap(toWinner, discount, price);
    }

    function _assertWinnerCap(uint256 toWinner, uint16 discount, uint256 price) internal pure {
        assertLe(toWinner, HFMath.collateralOut(DEBT, discount, price));
    }

    /// @notice For any set of revealed discounts, the winner is the lowest at or below Max_Bonus, ties to
    ///         the earliest commit; with none valid, the round waits for the backstop.
    function testFuzz_LowestValidDiscountWins(uint16 a, uint16 b, uint16 c) public {
        a = uint16(bound(a, 0, 1500));
        b = uint16(bound(b, 0, 1500));
        c = uint16(bound(c, 0, 1500));
        (, uint256 roundId) = _openLoanAndLiquidation();
        _runLiquidation(roundId, _fees(a, b, c));

        uint16[3] memory d = [a, b, c];
        uint256 best = type(uint256).max;
        uint256 bestIndex;
        for (uint256 i; i < 3; ++i) {
            if (d[i] <= MAX_BONUS && d[i] < best) {
                best = d[i];
                bestIndex = i;
            }
        }
        bool settled = pool.settleLiquidation(roundId);
        if (best == type(uint256).max) {
            assertFalse(settled);
            vm.prank(rescuers[5]);
            assertTrue(pool.backstopLiquidation(roundId));
        } else {
            assertTrue(settled);
            (, uint256 toWinner,) = HFMath.liquidationSplit(1e18, LIQ_PRICE, DEBT, MAX_BONUS, best);
            assertEq(tbtc.balanceOf(rescuers[bestIndex]), toWinner);
        }
    }

    function _bools(bool x, bool y) internal pure returns (bool[] memory r) {
        r = new bool[](2);
        r[0] = x;
        r[1] = y;
    }
}

