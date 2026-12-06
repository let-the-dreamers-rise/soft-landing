// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {LendingPool, IERC20Minimal} from "../src/LendingPool.sol";
import {TestToken} from "../src/TestToken.sol";
import {SimulatedFeed} from "../src/SimulatedFeed.sol";
import {HFMath} from "../src/lib/HFMath.sol";

/// @notice Shared deployment and helpers for the Rescue_Round tests. Real TestToken and SimulatedFeed;
///         prices move with startCrash + vm.warp, the same way the demo crashes a loan.
abstract contract RoundsBase is Test {
    event RoundOpened(
        uint256 indexed roundId,
        uint256 indexed loanId,
        LendingPool.RoundKind kind,
        uint64 endTime,
        uint64 drandRound,
        uint16 maxFeeBps,
        uint256 targetHF
    );
    event BidCommitted(
        uint256 indexed roundId, address indexed bidder, uint8 index, bytes32 commitment, uint64 committedAt
    );
    event BidRevealed(uint256 indexed roundId, address indexed bidder, uint8 index, uint16 feeBps, address revealer);
    event RevealWindowClosedEarly(uint256 indexed roundId, uint64 revealEnd, uint64 consentEnd);
    event BidExcluded(uint256 indexed roundId, address indexed bidder, uint8 index, LendingPool.BidStatus status);
    event WinnerSelected(
        uint256 indexed roundId, address indexed bidder, uint8 index, uint16 feeBps, uint64 consentEnd
    );
    event RescueBidFailed(uint256 indexed roundId, address indexed bidder, uint8 index, uint16 feeBps, bytes reason);
    event RescueSettled(
        uint256 indexed roundId,
        uint256 indexed loanId,
        address indexed winner,
        uint16 feeBps,
        uint256 repay,
        uint256 collateralOut,
        uint256 protocolFee
    );
    event RoundClosed(uint256 indexed roundId, uint256 indexed loanId, LendingPool.CloseReason reason);
    event ProtocolFeeCharged(LendingPool.FeeKind indexed kind, uint256 amount, uint256 fee);

    uint256 internal constant PRICE = 60_000e18; // tUSD per tBTC (simulated)
    uint256 internal constant LIQUIDITY = 1_000_000_000e18;
    uint256 internal constant LT = 0.8e18;
    /// @dev Dec 3 2026 00:00 UTC. A round opened 30 s before ends exactly here.
    uint256 internal constant DEC3 = 1796256000;
    /// @dev drand quicknet round for DEC3; must equal roundForEndTime(1796256000) in packages/core/src/seal.ts.
    uint256 internal constant DEC3_DRAND_ROUND = 34484212;
    /// @dev HF 1.03 for the default loan (1 tBTC, 40,000 tUSD): inside the rescue band, above Auto_Accept_HF.
    uint256 internal constant CRASH_PRICE = 51_500e18;
    /// @dev HF 1.02 for the default loan: exactly Auto_Accept_HF, so auto-accept applies.
    uint256 internal constant AUTO_PRICE = 51_000e18;
    uint16 internal constant MAX_FEE = 300;
    uint256 internal constant TARGET_HF = 1.25e18;

    TestToken internal tbtc;
    TestToken internal tusd;
    SimulatedFeed internal feed;
    LendingPool internal pool;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal agent = makeAddr("voiceAgent");
    address internal treasury = makeAddr("treasury");
    address internal stranger = makeAddr("stranger");
    address[] internal rescuers;

    function setUp() public virtual {
        vm.chainId(296);
        // Crash path takes 60 s, so a round opened right after it ends at DEC3.
        vm.warp(DEC3 - 90);
        tbtc = new TestToken("Test Bitcoin", "tBTC");
        tusd = new TestToken("Test USD", "tUSD");
        feed = new SimulatedFeed(PRICE);
        pool = new LendingPool(IERC20Minimal(address(tbtc)), IERC20Minimal(address(tusd)), feed, owner);

        tusd.mint(owner, LIQUIDITY);
        vm.startPrank(owner);
        tusd.approve(address(pool), type(uint256).max);
        pool.fundLiquidity(LIQUIDITY);
        vm.stopPrank();

        tbtc.mint(alice, 100e18);
        vm.startPrank(alice);
        tbtc.approve(address(pool), type(uint256).max);
        tusd.approve(address(pool), type(uint256).max);
        vm.stopPrank();

        for (uint256 i; i < 17; ++i) {
            address r = makeAddr(string.concat("rescuer", vm.toString(i)));
            rescuers.push(r);
            tusd.mint(r, 10_000_000e18);
            vm.prank(r);
            tusd.approve(address(pool), type(uint256).max);
        }
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _mandate() internal view returns (LendingPool.Mandate memory) {
        return LendingPool.Mandate({
            maxRescueFeeBps: MAX_FEE,
            targetHF: TARGET_HF,
            autoAccept: true,
            autoAcceptHF: 1.02e18,
            delegate: agent,
            perCommandTopUp: 0.1e18
        });
    }

    /// @dev 1 tBTC at 60,000 with 40,000 tUSD debt: HF 1.20.
    function _openLoan() internal returns (uint256 loanId) {
        vm.prank(alice);
        loanId = pool.openLoan(1e18, 40_000e18, _mandate());
    }

    /// @dev Labelled crash simulation: a 60 s linear path from the current price to `target`, then hold.
    function _crash(uint256 target) internal {
        feed.startCrash(feed.latestPrice(), target, 60);
        vm.warp(block.timestamp + 60);
        assertEq(feed.latestPrice(), target);
    }

    /// @dev Default loan crashed to HF 1.03 with a round open (ends at DEC3).
    function _openLoanAndRound() internal returns (uint256 loanId, uint256 roundId) {
        loanId = _openLoan();
        _crash(CRASH_PRICE);
        roundId = pool.openRescueRound(loanId);
    }

    function _salt(address bidder, uint16 bps) internal pure returns (bytes32) {
        return keccak256(abi.encode("salt", bidder, bps));
    }

    function _commit(uint256 roundId, address bidder, uint16 bps) internal {
        bytes32 h = pool.bidCommitment(roundId, bidder, bps, _salt(bidder, bps));
        vm.prank(bidder);
        pool.commit(roundId, h);
    }

    function _reveal(uint256 roundId, address bidder, uint16 bps) internal {
        bytes32 salt = _salt(bidder, bps);
        vm.prank(stranger); // anyone may reveal
        pool.reveal(roundId, bidder, bps, salt);
    }

    function _warpToReveal(uint256 roundId) internal {
        vm.warp(pool.getRound(roundId).endTime);
    }

    function _warpToConsent(uint256 roundId) internal {
        vm.warp(pool.getRound(roundId).revealEnd);
    }

    function _warpPastConsent(uint256 roundId) internal {
        vm.warp(pool.getRound(roundId).consentEnd);
    }

    /// @dev Commits all bids, reveals the ones flagged, and moves to the Consent_Window.
    function _runAuction(uint256 roundId, uint16[] memory fees, bool[] memory revealed) internal {
        for (uint256 i; i < fees.length; ++i) {
            _commit(roundId, rescuers[i], fees[i]);
        }
        _warpToReveal(roundId);
        for (uint256 i; i < fees.length; ++i) {
            if (revealed[i]) _reveal(roundId, rescuers[i], fees[i]);
        }
        _warpToConsent(roundId);
    }

    function _flags(bool a, bool b) internal pure returns (bool[] memory r) {
        r = new bool[](2);
        r[0] = a;
        r[1] = b;
    }

    function _fees(uint16 a) internal pure returns (uint16[] memory f) {
        f = new uint16[](1);
        f[0] = a;
    }

    function _fees(uint16 a, uint16 b) internal pure returns (uint16[] memory f) {
        f = new uint16[](2);
        f[0] = a;
        f[1] = b;
    }

    function _fees(uint16 a, uint16 b, uint16 c) internal pure returns (uint16[] memory f) {
        f = new uint16[](3);
        f[0] = a;
        f[1] = b;
        f[2] = c;
    }

    function _all(uint256 n) internal pure returns (bool[] memory r) {
        r = new bool[](n);
        for (uint256 i; i < n; ++i) {
            r[i] = true;
        }
    }

    /// @dev Expected settlement from the spec formulas (Requirement 8.5) at the live price.
    function _expected(uint256 loanId, uint256 feeBps)
        internal
        view
        returns (uint256 repay, uint256 out, uint256 feePortion)
    {
        LendingPool.Loan memory loan = pool.getLoan(loanId);
        uint256 p = feed.latestPrice();
        repay = HFMath.rescueRepay(loan.collateral, p, loan.debt, LT, TARGET_HF, feeBps);
        out = HFMath.collateralOut(repay, feeBps, p);
        feePortion = out - HFMath.collateralOut(repay, 0, p);
    }
}

/// @notice Rescue_Round unit and fuzz tests: opening, commit, reveal, winner selection, consent,
///         auto-accept, fallback on a failed winner, settlement and the protocol fee.
///         Tasks 3.4, 3.5, 4.1, 4.2, 4.3. Requirements 3.6, 4.1-4.4, 7.1-7.8, 8.1-8.12, 23.2.
contract LendingPoolRoundsTest is RoundsBase {
    // ------------------------------------------------------------------
    // Shared vectors with packages/core
    // ------------------------------------------------------------------

    /// @notice Same vector as packages/core bidCodec commitment(): the hash is
    ///         keccak256(abi.encode(roundId, bidder, uint16 bps, bytes32 salt)).
    function test_BidCommitmentMatchesCoreVector() public view {
        bytes32 salt = 0x1111111111111111111111111111111111111111111111111111111111111111;
        address bidder = address(0x1234567890123456789012345678901234567890);
        assertEq(
            pool.bidCommitment(7, bidder, 150, salt),
            0xb437238159e002647564519a7c18b70c0b5c71dabbbec9d1cdaae0eced084715
        );
        assertEq(
            keccak256(abi.encode(uint256(7), bidder, uint16(150), salt)),
            0xb437238159e002647564519a7c18b70c0b5c71dabbbec9d1cdaae0eced084715
        );
    }

    /// @notice Same vector as packages/core seal.ts roundForEndTime(1796256000) = 34484212.
    function test_DrandRoundMatchesSealVector() public {
        assertEq(pool.drandRoundForEndTime(DEC3), DEC3_DRAND_ROUND);
        uint256 g = pool.DRAND_QUICKNET_GENESIS();
        assertEq(pool.drandRoundForEndTime(g), 1);
        assertEq(pool.drandRoundForEndTime(g + 1), 2); // first round published at or after g + 1 is round 2 (g + 3)
        assertEq(pool.drandRoundForEndTime(g + 3), 2);
        assertEq(pool.drandRoundForEndTime(g + 4), 3);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.BeforeDrandGenesis.selector, g - 1, g));
        pool.drandRoundForEndTime(g - 1);
    }

    /// @notice For every end time, the drand round is the first one published at or after it.
    function testFuzz_DrandRoundIsFirstAtOrAfterEndTime(uint256 endTime) public view {
        uint256 g = pool.DRAND_QUICKNET_GENESIS();
        endTime = bound(endTime, g, type(uint64).max);
        uint256 round = pool.drandRoundForEndTime(endTime);
        uint256 publishedAt = g + (round - 1) * 3;
        assertGe(publishedAt, endTime);
        assertLt(publishedAt - endTime, 3);
    }

    // ------------------------------------------------------------------
    // Opening (Requirements 4.1-4.4, 3.6)
    // ------------------------------------------------------------------

    function test_OpenRescueRound() public {
        uint256 loanId = _openLoan();
        _crash(CRASH_PRICE);
        assertEq(pool.healthFactor(loanId), 1.03e18);

        vm.expectEmit(address(pool));
        emit RoundOpened(1, loanId, LendingPool.RoundKind.Rescue, uint64(DEC3), uint64(DEC3_DRAND_ROUND), MAX_FEE, TARGET_HF);
        vm.prank(stranger); // anyone may open
        uint256 roundId = pool.openRescueRound(loanId);

        assertEq(roundId, 1);
        assertEq(pool.roundCount(), 1);
        assertEq(pool.getLoan(loanId).openRoundId, roundId);
        LendingPool.Round memory rd = pool.getRound(roundId);
        assertEq(rd.loanId, loanId);
        assertEq(uint8(rd.kind), uint8(LendingPool.RoundKind.Rescue));
        assertEq(uint8(rd.state), uint8(LendingPool.RoundState.Open));
        assertFalse(rd.finalized);
        assertEq(rd.bidCount, 0);
        assertEq(rd.winner, pool.NO_WINNER());
        assertEq(rd.maxFeeBps, MAX_FEE);
        assertEq(rd.targetHF, TARGET_HF);
        assertEq(rd.openedAt, DEC3 - 30);
        assertEq(rd.endTime, DEC3);
        assertEq(rd.revealEnd, DEC3 + 60);
        assertEq(rd.consentEnd, DEC3 + 90);
        assertEq(rd.drandRound, DEC3_DRAND_ROUND);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Bidding));
    }

    function test_RevertWhen_OpenAtOrAboveRescueThreshold() public {
        uint256 loanId = _openLoan();
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.HealthFactorOutsideRescueBand.selector, 1.2e18, 1e18, 1.05e18)
        );
        pool.openRescueRound(loanId);

        _crash(52_500e18); // HF exactly 1.05: not in the band
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.HealthFactorOutsideRescueBand.selector, 1.05e18, 1e18, 1.05e18)
        );
        pool.openRescueRound(loanId);
    }

    function test_RevertWhen_OpenBelowOne() public {
        uint256 loanId = _openLoan();
        _crash(49_999e18); // HF 0.99998: liquidation territory, not rescue
        uint256 hf = pool.healthFactor(loanId);
        assertLt(hf, 1e18);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.HealthFactorOutsideRescueBand.selector, hf, 1e18, 1.05e18));
        pool.openRescueRound(loanId);
    }

    function test_OpenAtExactlyHealthFactorOne() public {
        uint256 loanId = _openLoan();
        _crash(50_000e18);
        assertEq(pool.healthFactor(loanId), 1e18);
        assertEq(pool.openRescueRound(loanId), 1);
    }

    function test_RevertWhen_DuplicateRound() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RoundAlreadyOpen.selector, loanId, roundId));
        pool.openRescueRound(loanId);
    }

    function test_RevertWhen_OpenUnknownLoan() public {
        vm.expectRevert(abi.encodeWithSelector(LendingPool.LoanNotFound.selector, 9));
        pool.openRescueRound(9);
    }

    function test_RoundIdsAreGlobalAcrossLoans() public {
        uint256 a = _openLoan();
        uint256 b = _openLoan();
        _crash(CRASH_PRICE);
        assertEq(pool.openRescueRound(a), 1);
        assertEq(pool.openRescueRound(b), 2);
        assertEq(pool.getRound(2).loanId, b);
    }

    function test_MandateLockedDuringRoundAndUnlockedAfterSettlement() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        LendingPool.Mandate memory m = _mandate();
        m.maxRescueFeeBps = 900; // a borrower (or a compromised key) trying to raise the cap mid-round
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.MandateLocked.selector, loanId, roundId));
        pool.updateMandate(loanId, m);

        _runAuction(roundId, _fees(150), _all(1));
        vm.prank(alice);
        assertTrue(pool.accept(roundId));
        assertEq(pool.getLoan(loanId).openRoundId, 0);

        vm.prank(alice);
        pool.updateMandate(loanId, m);
        assertEq(pool.getLoan(loanId).mandate.maxRescueFeeBps, 900);
    }

    function test_MandateUnlockedAfterClose() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        _warpPastConsent(roundId);
        pool.closeRound(roundId); // no bids
        vm.prank(alice);
        pool.updateMandate(loanId, _mandate());
        // And a new round can open.
        assertEq(pool.openRescueRound(loanId), 2);
    }

    // ------------------------------------------------------------------
    // Commit (Requirements 7.1, 7.2)
    // ------------------------------------------------------------------

    function test_Commit() public {
        (, uint256 roundId) = _openLoanAndRound();
        address r = rescuers[0];
        bytes32 h = pool.bidCommitment(roundId, r, 150, _salt(r, 150));
        vm.expectEmit(address(pool));
        emit BidCommitted(roundId, r, 0, h, uint64(block.timestamp));
        vm.prank(r);
        pool.commit(roundId, h);

        LendingPool.Bid[] memory bids = pool.getBids(roundId);
        assertEq(bids.length, 1);
        assertEq(bids[0].bidder, r);
        assertEq(bids[0].commitment, h);
        assertEq(bids[0].committedAt, block.timestamp);
        assertEq(bids[0].feeBps, 0);
        assertEq(uint8(bids[0].status), uint8(LendingPool.BidStatus.Committed));
        assertEq(pool.getRound(roundId).bidCount, 1);
    }

    function test_RevertWhen_CommitLate() public {
        (, uint256 roundId) = _openLoanAndRound();
        _warpToReveal(roundId); // exactly endTime
        address r = rescuers[0];
        bytes32 h = pool.bidCommitment(roundId, r, 150, _salt(r, 150));
        vm.prank(r);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.BiddingClosed.selector, roundId, DEC3));
        pool.commit(roundId, h);
    }

    function test_CommitInLastSecond() public {
        (, uint256 roundId) = _openLoanAndRound();
        vm.warp(DEC3 - 1);
        _commit(roundId, rescuers[0], 150);
        assertEq(pool.getRound(roundId).bidCount, 1);
    }

    function test_RevertWhen_CommitTwiceOrZero() public {
        (, uint256 roundId) = _openLoanAndRound();
        _commit(roundId, rescuers[0], 150);
        vm.prank(rescuers[0]);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.AlreadyCommitted.selector, roundId, rescuers[0]));
        pool.commit(roundId, bytes32(uint256(1)));

        vm.prank(rescuers[1]);
        vm.expectRevert(LendingPool.ZeroCommitment.selector);
        pool.commit(roundId, bytes32(0));
    }

    function test_RevertWhen_RoundFull() public {
        (, uint256 roundId) = _openLoanAndRound();
        for (uint256 i; i < 16; ++i) {
            _commit(roundId, rescuers[i], 100);
        }
        vm.prank(rescuers[16]);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RoundFull.selector, roundId, 16));
        pool.commit(roundId, bytes32(uint256(1)));
    }

    function test_RevertWhen_CommitToUnknownOrClosedRound() public {
        vm.prank(rescuers[0]);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RoundNotFound.selector, 1));
        pool.commit(1, bytes32(uint256(1)));

        (, uint256 roundId) = _openLoanAndRound();
        _warpPastConsent(roundId);
        pool.closeRound(roundId);
        vm.prank(rescuers[0]);
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.RoundNotOpen.selector, roundId, LendingPool.RoundState.Closed)
        );
        pool.commit(roundId, bytes32(uint256(1)));
    }

    // ------------------------------------------------------------------
    // Reveal (Requirements 7.3-7.5)
    // ------------------------------------------------------------------

    function test_RevealByAnyone() public {
        (, uint256 roundId) = _openLoanAndRound();
        _commit(roundId, rescuers[0], 150);
        _warpToReveal(roundId);
        bytes32 salt = _salt(rescuers[0], 150);
        vm.expectEmit(address(pool));
        emit BidRevealed(roundId, rescuers[0], 0, 150, stranger);
        vm.prank(stranger);
        pool.reveal(roundId, rescuers[0], 150, salt);

        LendingPool.Bid memory b = pool.getBids(roundId)[0];
        assertEq(b.feeBps, 150);
        assertEq(uint8(b.status), uint8(LendingPool.BidStatus.Revealed));
        // The only committed bid is revealed, so the Reveal_Window closes early and consent opens.
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Consent));
    }

    /// @notice Reveal_Window early close: once bidding has ended and every committed bid is revealed,
    ///         the window ends at once and consent opens, with the full 30 s Consent_Window.
    function test_RevealWindowClosesEarlyWhenAllRevealed() public {
        (, uint256 roundId) = _openLoanAndRound();
        _commit(roundId, rescuers[0], 150);
        _commit(roundId, rescuers[1], 120);
        vm.warp(DEC3 + 8); // about one drand period plus a reveal tx after the round end
        _reveal(roundId, rescuers[0], 150);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Revealing), "one still sealed");
        vm.expectEmit(address(pool));
        emit RevealWindowClosedEarly(roundId, uint64(DEC3 + 8), uint64(DEC3 + 38));
        _reveal(roundId, rescuers[1], 120);
        LendingPool.Round memory rd = pool.getRound(roundId);
        assertEq(rd.revealEnd, DEC3 + 8);
        assertEq(rd.consentEnd, DEC3 + 38);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Consent));
        // "Land it" works right away; the lower fee wins.
        vm.prank(alice);
        assertTrue(pool.accept(roundId));
    }

    function test_RevealWindowStaysOpenWithAnUnrevealedBid() public {
        (, uint256 roundId) = _openLoanAndRound();
        _commit(roundId, rescuers[0], 150);
        _commit(roundId, rescuers[1], 120);
        _warpToReveal(roundId);
        _reveal(roundId, rescuers[0], 150);
        assertEq(pool.getRound(roundId).revealEnd, DEC3 + 60);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.NotInConsentWindow.selector, roundId, DEC3, DEC3 + 60, DEC3 + 90)
        );
        pool.accept(roundId);
    }

    function test_RevertWhen_RevealOutsideWindow() public {
        (, uint256 roundId) = _openLoanAndRound();
        _commit(roundId, rescuers[0], 150);
        bytes32 salt = _salt(rescuers[0], 150);

        vm.warp(DEC3 - 1); // still bidding
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.NotInRevealWindow.selector, roundId, DEC3 - 1, DEC3, DEC3 + 60)
        );
        pool.reveal(roundId, rescuers[0], 150, salt);

        vm.warp(DEC3 + 60); // reveal window closed
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.NotInRevealWindow.selector, roundId, DEC3 + 60, DEC3, DEC3 + 60)
        );
        pool.reveal(roundId, rescuers[0], 150, salt);

        vm.warp(DEC3 + 59); // last second of the window
        pool.reveal(roundId, rescuers[0], 150, salt);
    }

    function test_RevertWhen_RevealUnknownBidderOrTwice() public {
        (, uint256 roundId) = _openLoanAndRound();
        _commit(roundId, rescuers[0], 150);
        _commit(roundId, rescuers[2], 160); // stays unrevealed, so the Reveal_Window stays open
        _warpToReveal(roundId);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NoCommitment.selector, roundId, rescuers[1]));
        pool.reveal(roundId, rescuers[1], 150, bytes32(0));

        _reveal(roundId, rescuers[0], 150);
        bytes32 salt = _salt(rescuers[0], 150);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.AlreadyRevealed.selector, roundId, rescuers[0]));
        pool.reveal(roundId, rescuers[0], 150, salt);
    }

    /// @notice Property (task 4.2): committing a hash and revealing the same payload is accepted;
    ///         revealing with any one field changed (roundId, bidder, bps, salt) is rejected. The
    ///         changed-roundId and changed-bidder cases are made as hard as possible: the same hash is
    ///         committed in a second live round (replay) and by a second bidder (copy).
    /// **Validates: Requirements 7.4, 7.5, 7.6**
    function testFuzz_CommitRevealBindsEveryField(uint16 bps, bytes32 salt, uint16 otherBps, bytes32 otherSalt)
        public
    {
        vm.assume(otherBps != bps && otherSalt != salt);
        uint256 loanA = _openLoan();
        uint256 loanB = _openLoan();
        _crash(CRASH_PRICE);
        uint256 a = pool.openRescueRound(loanA);
        uint256 b = pool.openRescueRound(loanB);
        address bidder = rescuers[0];
        address copier = rescuers[1];

        bytes32 h = pool.bidCommitment(a, bidder, bps, salt);
        vm.prank(bidder);
        pool.commit(a, h);
        vm.prank(copier);
        pool.commit(a, h); // copies the bidder's commitment
        vm.prank(bidder);
        pool.commit(b, h); // replays it in another round
        _warpToReveal(a);

        vm.expectRevert(abi.encodeWithSelector(LendingPool.CommitmentMismatch.selector, b, bidder));
        pool.reveal(b, bidder, bps, salt); // changed roundId
        vm.expectRevert(abi.encodeWithSelector(LendingPool.CommitmentMismatch.selector, a, copier));
        pool.reveal(a, copier, bps, salt); // changed bidder
        vm.expectRevert(abi.encodeWithSelector(LendingPool.CommitmentMismatch.selector, a, bidder));
        pool.reveal(a, bidder, otherBps, salt); // changed bps
        vm.expectRevert(abi.encodeWithSelector(LendingPool.CommitmentMismatch.selector, a, bidder));
        pool.reveal(a, bidder, bps, otherSalt); // changed salt

        pool.reveal(a, bidder, bps, salt); // same payload
        LendingPool.Bid memory bid = pool.getBids(a)[0];
        assertEq(bid.feeBps, bps);
        assertEq(uint8(bid.status), uint8(LendingPool.BidStatus.Revealed));
        assertEq(uint8(pool.getBids(a)[1].status), uint8(LendingPool.BidStatus.Committed));
        assertEq(uint8(pool.getBids(b)[0].status), uint8(LendingPool.BidStatus.Committed));
    }

    // ------------------------------------------------------------------
    // Winner selection (task 4.3; Requirements 7.8, 8.1, 8.2)
    // ------------------------------------------------------------------

    function _finalizeAndWinner(uint256 roundId) internal returns (LendingPool.Round memory rd) {
        vm.prank(stranger); // anyone may finalize
        pool.finalize(roundId);
        rd = pool.getRound(roundId);
    }

    function test_LowestFeeWins() public {
        (, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(200, 150, 250), _all(3));
        vm.expectEmit(address(pool));
        emit WinnerSelected(roundId, rescuers[1], 1, 150, uint64(DEC3 + 30)); // all revealed at DEC3: early close
        LendingPool.Round memory rd = _finalizeAndWinner(roundId);
        assertEq(rd.winner, 1);
        assertTrue(rd.finalized);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Consent));
        (bool found, uint8 index, address bidder, uint16 fee) = pool.winningBid(roundId);
        assertTrue(found);
        assertEq(index, 1);
        assertEq(bidder, rescuers[1]);
        assertEq(fee, 150);
    }

    function test_TieGoesToEarliestCommitment() public {
        (, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(180, 150, 150), _all(3));
        assertEq(_finalizeAndWinner(roundId).winner, 1, "first 150 committed wins");
    }

    function test_TieGoesToEarliestCommitmentNotEarliestReveal() public {
        (, uint256 roundId) = _openLoanAndRound();
        _commit(roundId, rescuers[0], 150);
        vm.warp(block.timestamp + 5);
        _commit(roundId, rescuers[1], 150);
        _warpToReveal(roundId);
        _reveal(roundId, rescuers[1], 150); // the later committer reveals first
        _reveal(roundId, rescuers[0], 150);
        _warpToConsent(roundId);
        assertEq(_finalizeAndWinner(roundId).winner, 0);
    }

    function test_UnrevealedBidExcludedAndRecorded() public {
        (, uint256 roundId) = _openLoanAndRound();
        bool[] memory revealed = _all(2);
        revealed[0] = false; // the cheapest bid is never revealed
        _runAuction(roundId, _fees(100, 200), revealed);
        vm.expectEmit(address(pool));
        emit BidExcluded(roundId, rescuers[0], 0, LendingPool.BidStatus.Unrevealed);
        LendingPool.Round memory rd = _finalizeAndWinner(roundId);
        assertEq(rd.winner, 1);
        assertEq(uint8(pool.getBids(roundId)[0].status), uint8(LendingPool.BidStatus.Unrevealed));
    }

    function test_OverMaxBidExcludedAndCapItselfWins() public {
        (, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(MAX_FEE + 1, MAX_FEE, 999), _all(3));
        vm.expectEmit(address(pool));
        emit BidExcluded(roundId, rescuers[0], 0, LendingPool.BidStatus.OverMaxFee);
        LendingPool.Round memory rd = _finalizeAndWinner(roundId);
        assertEq(rd.winner, 1, "a fee equal to the cap is valid");
        LendingPool.Bid[] memory bids = pool.getBids(roundId);
        assertEq(uint8(bids[0].status), uint8(LendingPool.BidStatus.OverMaxFee));
        assertEq(uint8(bids[2].status), uint8(LendingPool.BidStatus.OverMaxFee));
    }

    function test_NoValidBidsClosesRound() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        bool[] memory revealed = _all(2);
        revealed[1] = false;
        _runAuction(roundId, _fees(MAX_FEE + 50, 100), revealed);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Closed), "no winner possible");
        vm.expectEmit(address(pool));
        emit RoundClosed(roundId, loanId, LendingPool.CloseReason.NoValidBids);
        _finalizeAndWinner(roundId);
        assertEq(uint8(pool.getRound(roundId).state), uint8(LendingPool.RoundState.Closed));
        assertEq(pool.getLoan(loanId).openRoundId, 0);
        (bool found,,,) = pool.winningBid(roundId);
        assertFalse(found);
    }

    function test_RevertWhen_FinalizeEarlyOrTwice() public {
        (, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(150, 160), _flags(true, false)); // one unrevealed: full window
        vm.warp(DEC3 + 59);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RevealWindowOpen.selector, roundId, DEC3 + 60));
        pool.finalize(roundId);
        vm.warp(DEC3 + 60);
        pool.finalize(roundId);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.AlreadyFinalized.selector, roundId));
        pool.finalize(roundId);
    }

    /// @notice Property (task 4.3): for any 1-16 bids, any fees (with frequent ties and fees over the
    ///         cap) and any reveal pattern, the winner is the lowest revealed fee at or below the cap,
    ///         ties to the earliest commitment; unrevealed and over-cap bids are recorded as excluded.
    /// **Validates: Requirements 7.8, 8.1, 8.2**
    function testFuzz_WinnerIsLowestEligibleEarliestOnTies(uint256 n, uint8[16] memory feeSeeds, bool[16] memory shown)
        public
    {
        n = bound(n, 1, 16);
        (, uint256 roundId) = _openLoanAndRound();
        uint16[] memory fees = new uint16[](n);
        bool[] memory revealed = new bool[](n);
        uint256 best = type(uint256).max;
        uint256 bestFee = type(uint256).max;
        for (uint256 i; i < n; ++i) {
            fees[i] = uint16(feeSeeds[i] % 9) * 50; // 0..400 in steps of 50: ties and over-cap bids are common
            revealed[i] = shown[i];
            if (shown[i] && fees[i] <= MAX_FEE && fees[i] < bestFee) {
                best = i;
                bestFee = fees[i];
            }
        }
        _runAuction(roundId, fees, revealed);
        LendingPool.Round memory rd = _finalizeAndWinner(roundId);

        if (best == type(uint256).max) {
            assertEq(uint8(rd.state), uint8(LendingPool.RoundState.Closed));
            assertEq(rd.winner, pool.NO_WINNER());
        } else {
            assertEq(uint8(rd.state), uint8(LendingPool.RoundState.Open));
            assertEq(rd.winner, best);
        }
        LendingPool.Bid[] memory bids = pool.getBids(roundId);
        for (uint256 i; i < n; ++i) {
            LendingPool.BidStatus expected = !revealed[i]
                ? LendingPool.BidStatus.Unrevealed
                : fees[i] > MAX_FEE ? LendingPool.BidStatus.OverMaxFee : LendingPool.BidStatus.Revealed;
            assertEq(uint8(bids[i].status), uint8(expected));
        }
    }

    // ------------------------------------------------------------------
    // Consent and settlement (Requirements 8.3, 8.5, 8.10, 8.12, 23.2)
    // ------------------------------------------------------------------

    function test_AcceptByBorrowerSettles() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(200, 150), _all(2));
        address winner = rescuers[1];

        (uint256 repay, uint256 out,) = _expected(loanId, 150);
        assertEq(pool.repayQuote(loanId, 150), repay, "repayQuote is what the rescuer must approve");
        // Hand check: r = (1.25 * 40,000 - 51,500 * 0.8) / (1.25 - 1.015 * 0.8) = 8,800 / 0.438.
        assertApproxEqRel(repay, 20_091.3242e18, 1e13);
        // out = r * 1.015 / 51,500 tBTC.
        assertApproxEqRel(out, 0.395974e18, 1e13);

        uint256 rescuerUsd = tusd.balanceOf(winner);
        vm.expectEmit(address(pool));
        emit RescueSettled(roundId, loanId, winner, 150, repay, out, 0);
        vm.prank(alice);
        assertTrue(pool.accept(roundId));

        LendingPool.Loan memory loan = pool.getLoan(loanId);
        assertEq(loan.collateral, 1e18 - out);
        assertEq(loan.debt, 40_000e18 - repay);
        assertEq(loan.openRoundId, 0);
        assertGe(pool.healthFactor(loanId), TARGET_HF);
        assertEq(tbtc.balanceOf(winner), out);
        assertEq(rescuerUsd - tusd.balanceOf(winner), repay);
        assertEq(uint8(pool.getRound(roundId).state), uint8(LendingPool.RoundState.Settled));
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Closed));
        _assertBooks();
    }

    function test_AcceptByDelegate() public {
        (, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(150), _all(1));
        vm.prank(agent);
        assertTrue(pool.accept(roundId));
    }

    function test_RevertWhen_StrangerAccepts() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(150), _all(1));
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotBorrowerOrDelegate.selector, loanId, stranger));
        pool.accept(roundId);
        // The winning rescuer cannot accept its own bid either.
        vm.prank(rescuers[0]);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotBorrowerOrDelegate.selector, loanId, rescuers[0]));
        pool.accept(roundId);
    }

    function test_RevertWhen_AcceptOutsideConsentWindow() public {
        (, uint256 roundId) = _openLoanAndRound();
        _commit(roundId, rescuers[0], 150);
        _commit(roundId, rescuers[1], 160); // stays unrevealed, so the full Reveal_Window runs
        _warpToReveal(roundId);
        _reveal(roundId, rescuers[0], 150);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.NotInConsentWindow.selector, roundId, DEC3, DEC3 + 60, DEC3 + 90)
        );
        pool.accept(roundId);

        vm.warp(DEC3 + 90);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.NotInConsentWindow.selector, roundId, DEC3 + 90, DEC3 + 60, DEC3 + 90)
        );
        pool.accept(roundId);
    }

    function test_AcceptWithNoValidBidClosesAndReturnsFalse() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        _warpToConsent(roundId);
        vm.expectEmit(address(pool));
        emit RoundClosed(roundId, loanId, LendingPool.CloseReason.NoValidBids);
        vm.prank(alice);
        assertFalse(pool.accept(roundId));
    }

    function test_RecoveredLoanClosesWithoutSettlement() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(150), _all(1));
        vm.startPrank(alice);
        pool.depositReserve(loanId, 1e18);
        pool.topUp(loanId, 1e18); // "add collateral" during the call: HF 2.06
        vm.expectEmit(address(pool));
        emit RoundClosed(roundId, loanId, LendingPool.CloseReason.Recovered);
        assertFalse(pool.accept(roundId));
        vm.stopPrank();
        assertEq(tusd.balanceOf(rescuers[0]), 10_000_000e18, "rescuer charged nothing");
        assertEq(pool.getLoan(loanId).collateral, 2e18);
    }

    function test_ProtocolFeeOnFeePortionOnly() public {
        vm.prank(owner);
        pool.setProtocolFee(1000, treasury); // 10 % of the rescue fee
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(200), _all(1));
        (uint256 repay, uint256 out, uint256 feePortion) = _expected(loanId, 200);
        uint256 protocolFee = feePortion / 10;
        assertGt(protocolFee, 0);

        vm.expectEmit(address(pool));
        emit ProtocolFeeCharged(LendingPool.FeeKind.RescueFee, feePortion, protocolFee);
        vm.expectEmit(address(pool));
        emit RescueSettled(roundId, loanId, rescuers[0], 200, repay, out, protocolFee);
        vm.prank(alice);
        pool.accept(roundId);

        assertEq(tbtc.balanceOf(treasury), protocolFee);
        assertEq(tbtc.balanceOf(rescuers[0]), out - protocolFee);
        // The protocol never takes from the repay's own value: the rescuer keeps at least that.
        assertGe(out - protocolFee, HFMath.collateralOut(repay, 0, feed.latestPrice()));
        _assertBooks();
    }

    // ------------------------------------------------------------------
    // Auto-accept and close (Requirements 8.4, 8.11)
    // ------------------------------------------------------------------

    function test_SettleAutoByAnyoneWhenAllowed() public {
        uint256 loanId = _openLoan();
        _crash(AUTO_PRICE); // HF 1.02 = Auto_Accept_HF
        uint256 roundId = pool.openRescueRound(loanId);
        _runAuction(roundId, _fees(150), _all(1));

        // Revealed at DEC3, so the Consent_Window runs DEC3 to DEC3 + 30 (early close).
        vm.expectRevert(abi.encodeWithSelector(LendingPool.ConsentWindowOpen.selector, roundId, DEC3 + 30));
        pool.settleAuto(roundId);

        _warpPastConsent(roundId);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Closed), "borrower can no longer act");
        vm.prank(stranger);
        assertTrue(pool.settleAuto(roundId));
        assertGe(pool.healthFactor(loanId), TARGET_HF);
    }

    function test_RevertWhen_SettleAutoAboveAutoAcceptHF() public {
        (, uint256 roundId) = _openLoanAndRound(); // HF 1.03 > 1.02
        _runAuction(roundId, _fees(150), _all(1));
        _warpPastConsent(roundId);
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.AutoAcceptNotAllowed.selector, roundId, true, 1.03e18, 1.02e18)
        );
        pool.settleAuto(roundId);
    }

    function test_RevertWhen_SettleAutoNotInMandate() public {
        LendingPool.Mandate memory m = _mandate();
        m.autoAccept = false;
        vm.prank(alice);
        uint256 loanId = pool.openLoan(1e18, 40_000e18, m);
        _crash(AUTO_PRICE);
        uint256 roundId = pool.openRescueRound(loanId);
        _runAuction(roundId, _fees(150), _all(1));
        _warpPastConsent(roundId);
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.AutoAcceptNotAllowed.selector, roundId, false, 1.02e18, 1.02e18)
        );
        pool.settleAuto(roundId);
        // Auto-accept does not apply, so anyone may close right away.
        pool.closeRound(roundId);
        assertEq(uint8(pool.getRound(roundId).state), uint8(LendingPool.RoundState.Closed));
    }

    function test_CloseRoundWhenConsentExpires() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(150), _all(1));
        vm.expectRevert(abi.encodeWithSelector(LendingPool.ConsentWindowOpen.selector, roundId, DEC3 + 30));
        pool.closeRound(roundId);

        _warpPastConsent(roundId);
        vm.expectEmit(address(pool));
        emit RoundClosed(roundId, loanId, LendingPool.CloseReason.ConsentExpired);
        vm.prank(stranger);
        pool.closeRound(roundId);
        assertEq(pool.getLoan(loanId).openRoundId, 0);
        assertEq(tusd.balanceOf(rescuers[0]), 10_000_000e18);
    }

    function test_CloseRoundWaitsForAutoSettleGrace() public {
        uint256 loanId = _openLoan();
        _crash(AUTO_PRICE);
        uint256 roundId = pool.openRescueRound(loanId);
        _runAuction(roundId, _fees(150), _all(1));
        _warpPastConsent(roundId);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.AutoAcceptPending.selector, roundId, DEC3 + 60));
        pool.closeRound(roundId);

        vm.warp(DEC3 + 60);
        pool.closeRound(roundId);
        assertEq(uint8(pool.getRound(roundId).state), uint8(LendingPool.RoundState.Closed));
    }

    function test_RevertWhen_SettlementActionsOnSettledRound() public {
        (, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(150), _all(1));
        vm.prank(alice);
        pool.accept(roundId);
        bytes memory err =
            abi.encodeWithSelector(LendingPool.RoundNotOpen.selector, roundId, LendingPool.RoundState.Settled);
        vm.prank(alice);
        vm.expectRevert(err);
        pool.accept(roundId);
        vm.expectRevert(err);
        pool.settleAuto(roundId);
        vm.expectRevert(err);
        pool.closeRound(roundId);
        vm.expectRevert(err);
        pool.finalize(roundId);
    }

    // ------------------------------------------------------------------
    // Failed winner falls back (Requirement 8.9)
    // ------------------------------------------------------------------

    function test_FailedWinnerTransferFallsBackToNextBid() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(100, 200, 250), _all(3));
        address flake = rescuers[0];
        vm.prank(flake);
        tusd.approve(address(pool), 0); // the cheapest rescuer cannot pay

        (uint256 repay100,,) = _expected(loanId, 100);
        bytes memory reason =
            abi.encodeWithSelector(TestToken.InsufficientAllowance.selector, address(pool), 0, repay100);
        uint64 newConsentEnd = uint64(block.timestamp + 30);
        vm.expectEmit(address(pool));
        emit RescueBidFailed(roundId, flake, 0, 100, reason);
        vm.expectEmit(address(pool));
        emit WinnerSelected(roundId, rescuers[1], 1, 200, newConsentEnd);
        vm.prank(alice);
        assertFalse(pool.accept(roundId));

        LendingPool.Round memory rd = pool.getRound(roundId);
        assertEq(rd.winner, 1);
        assertEq(rd.consentEnd, newConsentEnd);
        assertEq(uint8(pool.getBids(roundId)[0].status), uint8(LendingPool.BidStatus.Failed));
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Consent));
        assertEq(pool.getLoan(loanId).collateral, 1e18, "nothing moved");

        // Same consent rules for the next bid: the borrower accepts again.
        vm.warp(block.timestamp + 10);
        (uint256 repay200, uint256 out200,) = _expected(loanId, 200);
        vm.expectEmit(address(pool));
        emit RescueSettled(roundId, loanId, rescuers[1], 200, repay200, out200, 0);
        vm.prank(alice);
        assertTrue(pool.accept(roundId));
        assertGe(pool.healthFactor(loanId), TARGET_HF);
    }

    function test_AllWinnersFailedClosesRound() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(100, 200), _all(2));
        vm.prank(rescuers[0]);
        tusd.approve(address(pool), 0);
        vm.prank(rescuers[1]);
        tusd.approve(address(pool), 0);

        vm.prank(alice);
        assertFalse(pool.accept(roundId)); // rescuer 0 fails, rescuer 1 offered
        vm.expectEmit(address(pool));
        emit RoundClosed(roundId, loanId, LendingPool.CloseReason.AllBidsFailed);
        vm.prank(alice);
        assertFalse(pool.accept(roundId)); // rescuer 1 fails, nothing left
        assertEq(pool.getLoan(loanId).openRoundId, 0);
    }

    function test_FailedWinnerInSettleAutoGetsFreshConsentWindow() public {
        uint256 loanId = _openLoan();
        _crash(AUTO_PRICE);
        uint256 roundId = pool.openRescueRound(loanId);
        _runAuction(roundId, _fees(100, 200), _all(2));
        vm.prank(rescuers[0]);
        tusd.approve(address(pool), 0);
        _warpPastConsent(roundId);

        assertFalse(pool.settleAuto(roundId));
        // The borrower gets a new Consent_Window for the next bid before auto-accept can run again.
        assertEq(pool.getRound(roundId).consentEnd, block.timestamp + 30);
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.ConsentWindowOpen.selector, roundId, block.timestamp + 30)
        );
        pool.settleAuto(roundId);
        vm.warp(block.timestamp + 30);
        assertTrue(pool.settleAuto(roundId));
    }

    /// @notice A caller cannot knock out the winner by sending too little gas: the pull runs out of gas
    ///         and the whole call reverts instead of marking the bid Failed.
    function test_RevertWhen_GasGriefingTheWinnerPull() public {
        (, uint256 roundId) = _openLoanAndRound();
        _runAuction(roundId, _fees(100, 200), _all(2));
        pool.finalize(roundId);
        bytes memory call = abi.encodeCall(LendingPool.accept, (roundId));
        bool sawGasRevert;
        // Sweep gas limits; none may end with the honest winner marked Failed.
        for (uint256 g = 30_000; g < 600_000; g += 1_000) {
            vm.prank(alice);
            (bool ok,) = address(pool).call{gas: g}(call);
            if (!ok) {
                sawGasRevert = true;
                continue;
            }
            break;
        }
        assertTrue(sawGasRevert);
        assertTrue(uint8(pool.getBids(roundId)[0].status) != uint8(LendingPool.BidStatus.Failed));
        assertEq(uint8(pool.getRound(roundId).state), uint8(LendingPool.RoundState.Settled));
    }

    // ------------------------------------------------------------------
    // Phase view and chain id
    // ------------------------------------------------------------------

    function test_RoundPhaseTransitions() public {
        assertEq(uint8(pool.roundPhase(1)), uint8(LendingPool.RoundPhase.None));
        (, uint256 roundId) = _openLoanAndRound();
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Bidding));
        _commit(roundId, rescuers[0], 150);
        _warpToReveal(roundId);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Revealing));
        _reveal(roundId, rescuers[0], 150);
        _warpToConsent(roundId);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Consent), "before finalize");
        pool.finalize(roundId);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Consent), "after finalize");
        _warpPastConsent(roundId);
        assertEq(uint8(pool.roundPhase(roundId)), uint8(LendingPool.RoundPhase.Closed));
    }

    function test_RevertWhen_RoundViewsOnUnknownRound() public {
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RoundNotFound.selector, 3));
        pool.getRound(3);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RoundNotFound.selector, 3));
        pool.getBids(3);
        (bool found,,,) = pool.winningBid(3);
        assertFalse(found);
    }

    function test_RevertWhen_RoundWritesOnWrongChain() public {
        (uint256 loanId, uint256 roundId) = _openLoanAndRound();
        vm.chainId(1);
        bytes memory err = abi.encodeWithSelector(LendingPool.WrongChain.selector, 1);
        vm.expectRevert(err);
        pool.openRescueRound(loanId);
        vm.expectRevert(err);
        pool.commit(roundId, bytes32(uint256(1)));
        vm.expectRevert(err);
        pool.reveal(roundId, rescuers[0], 1, bytes32(0));
        vm.expectRevert(err);
        pool.finalize(roundId);
        vm.expectRevert(err);
        pool.accept(roundId);
        vm.expectRevert(err);
        pool.settleAuto(roundId);
        vm.expectRevert(err);
        pool.closeRound(roundId);
    }

    // ------------------------------------------------------------------
    // Settlement invariants (task 4.1)
    // ------------------------------------------------------------------

    /// @notice Property (task 4.1): for any loan size, any crash into the rescue band, any Target_HF,
    ///         any Max_Rescue_Fee, any protocol fee and any set of bids, a settled rescue charges a fee at
    ///         or below the snapshot cap, lands the loan at or above Target_HF, and removes exactly the
    ///         collateral that the rescuer and feeRecipient receive.
    /// **Validates: Requirements 8.6, 8.7, 8.8**
    function testFuzz_SettlementInvariants(
        uint256 collateral,
        uint256 borrowSeed,
        uint256 hfSeed,
        uint256 targetSeed,
        uint256 maxFeeSeed,
        uint256 protocolSeed,
        uint16[3] memory feeSeeds
    ) public {
        collateral = bound(collateral, 0.01e18, 50e18);
        uint256 maxBorrow = HFMath.mulDiv(HFMath.collateralValue(collateral, PRICE), LT, 1.2e18);
        uint256 debt = bound(borrowSeed, 1e18, maxBorrow);
        LendingPool.Mandate memory m = _mandate();
        m.targetHF = bound(targetSeed, 1.05e18 + 1, 2e18);
        m.maxRescueFeeBps = uint16(bound(maxFeeSeed, 0, 999));
        vm.prank(owner);
        pool.setProtocolFee(bound(protocolSeed, 0, 2000), treasury);
        tbtc.mint(alice, collateral);
        vm.prank(alice);
        uint256 loanId = pool.openLoan(collateral, debt, m);

        // Crash into the band: price for the fuzzed HF, then check the pool agrees.
        uint256 hf = bound(hfSeed, 1e18, 1.05e18 - 1);
        uint256 price = (hf * debt * 1e18) / (collateral * LT) + 1;
        vm.assume(price < PRICE);
        _crash(price);
        uint256 hfNow = pool.healthFactor(loanId);
        vm.assume(hfNow >= 1e18 && hfNow < 1.05e18);

        uint256 roundId = pool.openRescueRound(loanId);
        uint16[] memory fees = new uint16[](3);
        for (uint256 i; i < 3; ++i) {
            fees[i] = uint16(bound(feeSeeds[i], 0, 1200)); // some above the cap
        }
        _runAuction(roundId, fees, _all(3));
        pool.finalize(roundId);
        LendingPool.Round memory rd = pool.getRound(roundId);
        if (rd.state != LendingPool.RoundState.Open) return; // no bid at or below the cap

        address winner = rescuers[rd.winner];
        uint256 loanBefore = pool.getLoan(loanId).collateral;
        uint256 rescuerBefore = tbtc.balanceOf(winner);
        uint256 treasuryBefore = tbtc.balanceOf(treasury);
        vm.prank(alice);
        assertTrue(pool.accept(roundId));

        uint256 removed = loanBefore - pool.getLoan(loanId).collateral;
        uint256 received = (tbtc.balanceOf(winner) - rescuerBefore) + (tbtc.balanceOf(treasury) - treasuryBefore);
        assertLe(pool.getBids(roundId)[rd.winner].feeBps, rd.maxFeeBps, "fee <= snapshot Max_Rescue_Fee");
        assertGe(pool.healthFactor(loanId), rd.targetHF, "HF after >= Target_HF");
        assertEq(removed, received, "collateral removed == collateral received");
        _assertBooks();
    }

    function _assertBooks() internal view {
        assertEq(tbtc.balanceOf(address(pool)), pool.totalCollateral() + pool.totalReserve(), "tBTC books");
        assertEq(tusd.balanceOf(address(pool)), LIQUIDITY - pool.totalDebt(), "tUSD books");
    }
}

/// @notice Drives random sequences of price moves, round openings, commits, reveals, top-ups, revoked
///         approvals, accepts, auto-settles and closes against two loans, and records any settlement
///         that breaks the task 4.1 invariants. Handler calls that revert are discarded by the fuzzer,
///         so violations are counted in ghost state rather than asserted here.
contract RoundsHandler is Test {
    LendingPool internal pool;
    TestToken internal tbtc;
    TestToken internal tusd;
    SimulatedFeed internal feed;
    address internal alice;
    address internal treasury;
    address[] internal rescuers;
    uint256[] internal loanIds;

    mapping(uint256 roundId => mapping(address bidder => uint16 feeBps)) internal feeOf;
    mapping(uint256 roundId => mapping(address bidder => bool)) internal committed;

    uint256 public settlements;
    uint256 public violations;

    constructor(
        LendingPool pool_,
        TestToken tbtc_,
        TestToken tusd_,
        SimulatedFeed feed_,
        address alice_,
        address treasury_,
        address[] memory rescuers_,
        uint256[] memory loanIds_
    ) {
        pool = pool_;
        tbtc = tbtc_;
        tusd = tusd_;
        feed = feed_;
        alice = alice_;
        treasury = treasury_;
        rescuers = rescuers_;
        loanIds = loanIds_;
    }

    function _loanId(uint256 seed) internal view returns (uint256) {
        return loanIds[seed % loanIds.length];
    }

    function _rescuer(uint256 seed) internal view returns (address) {
        return rescuers[seed % rescuers.length];
    }

    function setPrice(uint256 seed) external {
        feed.setPrice(bound(seed, 40_000e18, 62_000e18));
    }

    /// @dev Moves the price so one loan's HF lands in [0.97, 1.05]: mostly inside the rescue band,
    ///      sometimes just below 1 or at the threshold, so opens and settlements happen often.
    function crashIntoBand(uint256 loanSeed, uint256 hfSeed) external {
        LendingPool.Loan memory l = pool.getLoan(_loanId(loanSeed));
        if (l.debt == 0 || l.collateral == 0) return;
        uint256 hf = bound(hfSeed, 0.97e18, 1.05e18);
        feed.setPrice((hf * l.debt * 1e18) / (l.collateral * 0.8e18) + 1);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 20));
    }

    /// @dev Jumps to the next boundary of a loan's open round (endTime, revealEnd, consentEnd, then
    ///      past the auto-settle grace), or a few seconds plus `jitter` inside the current phase, so
    ///      sequences reach every phase instead of drifting past them.
    function advancePhase(uint256 loanSeed, uint256 jitter) external {
        uint256 roundId = pool.getLoan(_loanId(loanSeed)).openRoundId;
        if (roundId == 0) return;
        LendingPool.Round memory rd = pool.getRound(roundId);
        uint256 t = block.timestamp;
        uint256 next = t < rd.endTime ? rd.endTime : t < rd.revealEnd ? rd.revealEnd : t < rd.consentEnd
            ? rd.consentEnd
            : rd.consentEnd + 30;
        vm.warp(next + bound(jitter, 0, 5));
    }

    function openRound(uint256 loanSeed) external {
        pool.openRescueRound(_loanId(loanSeed));
    }

    function commitBid(uint256 loanSeed, uint256 rescuerSeed, uint256 feeSeed) external {
        uint256 roundId = pool.getLoan(_loanId(loanSeed)).openRoundId;
        address r = _rescuer(rescuerSeed);
        uint16 fee = uint16(bound(feeSeed, 0, 400));
        bytes32 h = pool.bidCommitment(roundId, r, fee, keccak256(abi.encode(roundId, r)));
        vm.prank(r);
        pool.commit(roundId, h);
        committed[roundId][r] = true;
        feeOf[roundId][r] = fee;
    }

    function revealBid(uint256 loanSeed, uint256 rescuerSeed) external {
        uint256 roundId = pool.getLoan(_loanId(loanSeed)).openRoundId;
        address r = _rescuer(rescuerSeed);
        if (!committed[roundId][r]) return;
        pool.reveal(roundId, r, feeOf[roundId][r], keccak256(abi.encode(roundId, r)));
    }

    /// @dev Drives one loan's round from wherever it is to an accept: opens it (crashing into the band
    ///      if needed), commits up to every rescuer with random fees (some above the cap), reveals every
    ///      commitment, then accepts. Other actions interleave between cycles, so rounds also see
    ///      revoked approvals, top-ups and price moves mid-flight.
    function rescueCycle(uint256 loanSeed, uint256 hfSeed, uint256 feeSeed) external {
        uint256 loanId = _loanId(loanSeed);
        uint256 roundId = pool.getLoan(loanId).openRoundId;
        if (roundId == 0) {
            LendingPool.Loan memory l = pool.getLoan(loanId);
            uint256 hf = bound(hfSeed, 1e18, 1.05e18 - 1);
            feed.setPrice((hf * l.debt * 1e18) / (l.collateral * 0.8e18) + 1);
            roundId = pool.openRescueRound(loanId);
        }
        LendingPool.Round memory rd = pool.getRound(roundId);
        if (block.timestamp < rd.endTime) {
            for (uint256 i; i < rescuers.length; ++i) {
                address r = rescuers[i];
                if (committed[roundId][r]) continue;
                uint16 fee = uint16(uint256(keccak256(abi.encode(feeSeed, i))) % 401);
                bytes32 h = pool.bidCommitment(roundId, r, fee, keccak256(abi.encode(roundId, r)));
                vm.prank(r);
                pool.commit(roundId, h);
                committed[roundId][r] = true;
                feeOf[roundId][r] = fee;
            }
            vm.warp(rd.endTime);
        }
        if (block.timestamp < rd.revealEnd) {
            for (uint256 i; i < rescuers.length; ++i) {
                address r = rescuers[i];
                if (!committed[roundId][r]) continue;
                try pool.reveal(roundId, r, feeOf[roundId][r], keccak256(abi.encode(roundId, r))) {} catch {}
            }
            vm.warp(rd.revealEnd);
        }
        _checked(loanId, roundId, true);
    }

    function setApproval(uint256 rescuerSeed, bool allow) external {
        vm.prank(_rescuer(rescuerSeed));
        tusd.approve(address(pool), allow ? type(uint256).max : 0);
    }

    function topUp(uint256 loanSeed, uint256 amt) external {
        vm.prank(alice);
        pool.topUp(_loanId(loanSeed), bound(amt, 1, 0.02e18));
    }

    function finalize(uint256 loanSeed) external {
        pool.finalize(pool.getLoan(_loanId(loanSeed)).openRoundId);
    }

    function accept(uint256 loanSeed) external {
        uint256 loanId = _loanId(loanSeed);
        uint256 roundId = pool.getLoan(loanId).openRoundId;
        _checked(loanId, roundId, true);
    }

    function settleAuto(uint256 loanSeed) external {
        uint256 loanId = _loanId(loanSeed);
        uint256 roundId = pool.getLoan(loanId).openRoundId;
        _checked(loanId, roundId, false);
    }

    function closeRound(uint256 loanSeed) external {
        pool.closeRound(pool.getLoan(_loanId(loanSeed)).openRoundId);
    }

    /// @dev Runs accept or settleAuto and, if a rescue settled, checks the three invariants.
    function _checked(uint256 loanId, uint256 roundId, bool byBorrower) internal {
        (bool found,, address winner, uint16 fee) = pool.winningBid(roundId);
        LendingPool.Round memory rd = pool.getRound(roundId);
        uint256 loanBefore = pool.getLoan(loanId).collateral;
        uint256 winnerBefore = tbtc.balanceOf(winner);
        uint256 treasuryBefore = tbtc.balanceOf(treasury);

        bool settled;
        if (byBorrower) {
            vm.prank(alice);
            settled = pool.accept(roundId);
        } else {
            settled = pool.settleAuto(roundId);
        }
        if (!settled) return;

        settlements++;
        uint256 removed = loanBefore - pool.getLoan(loanId).collateral;
        uint256 received = (tbtc.balanceOf(winner) - winnerBefore) + (tbtc.balanceOf(treasury) - treasuryBefore);
        if (!found || fee > rd.maxFeeBps) violations++;
        if (pool.healthFactor(loanId) < rd.targetHF) violations++;
        if (removed != received) violations++;
    }
}

/// @notice Handler-based invariant test for the rescue market. Requirements 8.6, 8.7, 8.8, 3.6.
contract LendingPoolRoundsInvariantTest is RoundsBase {
    RoundsHandler internal handler;
    uint256[] internal loans;

    function setUp() public override {
        super.setUp();
        vm.prank(owner);
        pool.setProtocolFee(1500, treasury);
        for (uint256 i; i < 2; ++i) {
            uint256 id = _openLoan();
            vm.prank(alice);
            pool.depositReserve(id, 2e18);
            loans.push(id);
        }
        address[] memory rs = new address[](4);
        for (uint256 i; i < 4; ++i) {
            rs[i] = rescuers[i];
        }
        handler = new RoundsHandler(pool, tbtc, tusd, feed, alice, treasury, rs, loans);
        feed.transferOwnership(address(handler));

        bytes4[] memory selectors = new bytes4[](15);
        selectors[12] = RoundsHandler.setPrice.selector;
        selectors[13] = RoundsHandler.rescueCycle.selector;
        selectors[14] = RoundsHandler.rescueCycle.selector; // weighted: most sequences should settle
        selectors[0] = RoundsHandler.advancePhase.selector;
        selectors[1] = RoundsHandler.warp.selector;
        selectors[2] = RoundsHandler.openRound.selector;
        selectors[3] = RoundsHandler.commitBid.selector;
        selectors[4] = RoundsHandler.revealBid.selector;
        selectors[5] = RoundsHandler.setApproval.selector;
        selectors[6] = RoundsHandler.topUp.selector;
        selectors[7] = RoundsHandler.finalize.selector;
        selectors[8] = RoundsHandler.accept.selector;
        selectors[9] = RoundsHandler.settleAuto.selector;
        selectors[10] = RoundsHandler.closeRound.selector;
        selectors[11] = RoundsHandler.crashIntoBand.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
        targetContract(address(handler));
    }

    /// @dev Shows (with -vv) that the runs reach real settlements, not only reverts.
    function afterInvariant() public view {
        console2.log("settlements checked:", handler.settlements());
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 80
    function invariant_SettlementsRespectMandate() public view {
        assertEq(handler.violations(), 0);
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 80
    function invariant_TokenBooksBalance() public view {
        assertEq(tbtc.balanceOf(address(pool)), pool.totalCollateral() + pool.totalReserve(), "tBTC books");
        assertEq(tusd.balanceOf(address(pool)), LIQUIDITY - pool.totalDebt(), "tUSD books");
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 80
    function invariant_OpenRoundLinksLoan() public view {
        uint256 count = pool.roundCount();
        for (uint256 id = 1; id <= count; ++id) {
            LendingPool.Round memory rd = pool.getRound(id);
            bool open = rd.state == LendingPool.RoundState.Open;
            assertEq(open, pool.getLoan(rd.loanId).openRoundId == id, "Open <=> loan.openRoundId");
            if (open) {
                // Mandate locked: the snapshot still matches the live mandate (Requirement 3.6).
                LendingPool.Mandate memory m = pool.getLoan(rd.loanId).mandate;
                assertEq(m.maxRescueFeeBps, rd.maxFeeBps);
                assertEq(m.targetHF, rd.targetHF);
            }
        }
    }
}
