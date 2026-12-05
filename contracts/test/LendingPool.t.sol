// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {LendingPool, IERC20Minimal} from "../src/LendingPool.sol";
import {TestToken} from "../src/TestToken.sol";
import {SimulatedFeed} from "../src/SimulatedFeed.sol";
import {IPriceFeed} from "../src/IPriceFeed.sol";
import {HFMath} from "../src/lib/HFMath.sol";
import {LendingPoolHarness} from "./mocks/LendingPoolHarness.sol";
import {ReentrantToken} from "./mocks/ReentrantToken.sol";

/// @notice Unit and fuzz tests for LendingPool loans, the Rescue_Mandate, the Top_Up_Reserve and the
///         protocol fee. Uses the real TestToken and SimulatedFeed.
///         Requirements 1.1-1.6, 3.1-3.6, 11.9, 23.2.
contract LendingPoolTest is Test {
    event LoanOpened(
        uint256 indexed loanId, address indexed borrower, uint256 collateral, uint256 debt, uint256 healthFactor
    );
    event Repaid(uint256 indexed loanId, address indexed payer, uint256 amount, uint256 debtAfter);
    event Withdrawn(uint256 indexed loanId, address indexed borrower, uint256 amount, uint256 collateralAfter);
    event MandateUpdated(uint256 indexed loanId, LendingPool.Mandate mandate);
    event ReserveDeposited(uint256 indexed loanId, uint256 amount, uint256 reserveAfter);
    event ToppedUp(
        uint256 indexed loanId, address indexed caller, uint256 amount, uint256 reserveAfter, uint256 healthFactor
    );
    event ReserveWithdrawn(uint256 indexed loanId, uint256 amount, uint256 reserveAfter);
    event ProtocolFeeUpdated(uint256 bps, address indexed recipient);
    event ProtocolFeeCharged(LendingPool.FeeKind indexed kind, uint256 amount, uint256 fee);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    uint256 internal constant PRICE = 60_000e18; // tUSD per tBTC (simulated)
    uint256 internal constant LIQUIDITY = 1_000_000_000e18;
    uint256 internal constant LT = 0.8e18;
    uint256 internal constant MIN_OPEN_HF = 1.2e18;

    TestToken internal tbtc;
    TestToken internal tusd;
    SimulatedFeed internal feed;
    LendingPoolHarness internal pool;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal agent = makeAddr("voiceAgent");
    address internal treasury = makeAddr("treasury");

    function setUp() public {
        vm.chainId(296);
        tbtc = new TestToken("Test Bitcoin", "tBTC");
        tusd = new TestToken("Test USD", "tUSD");
        feed = new SimulatedFeed(PRICE);
        pool = new LendingPoolHarness(_ierc(tbtc), _ierc(tusd), feed, owner);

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
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _ierc(TestToken t) internal pure returns (IERC20Minimal) {
        return IERC20Minimal(address(t));
    }

    function _mandate() internal view returns (LendingPool.Mandate memory) {
        return LendingPool.Mandate({
            maxRescueFeeBps: 300,
            targetHF: 1.25e18,
            autoAccept: true,
            autoAcceptHF: 1.02e18,
            delegate: agent,
            perCommandTopUp: 0.1e18
        });
    }

    /// @dev 1 tBTC at 60,000 with 40,000 tUSD debt: HF exactly 1.20.
    function _openDefault() internal returns (uint256 loanId) {
        vm.prank(alice);
        loanId = pool.openLoan(1e18, 40_000e18, _mandate());
    }

    function _assertMandateEq(LendingPool.Mandate memory a, LendingPool.Mandate memory b) internal pure {
        assertEq(a.maxRescueFeeBps, b.maxRescueFeeBps, "maxRescueFeeBps");
        assertEq(a.targetHF, b.targetHF, "targetHF");
        assertEq(a.autoAccept, b.autoAccept, "autoAccept");
        assertEq(a.autoAcceptHF, b.autoAcceptHF, "autoAcceptHF");
        assertEq(a.delegate, b.delegate, "delegate");
        assertEq(a.perCommandTopUp, b.perCommandTopUp, "perCommandTopUp");
    }

    // ------------------------------------------------------------------
    // Deployment
    // ------------------------------------------------------------------

    function test_Deploy() public view {
        assertEq(address(pool.collateralAsset()), address(tbtc));
        assertEq(address(pool.debtAsset()), address(tusd));
        assertEq(address(pool.priceFeed()), address(feed));
        assertEq(pool.owner(), owner);
        assertEq(pool.availableLiquidity(), LIQUIDITY);
        assertEq(pool.protocolFeeBps(), 0);
        // LT · (1 + MaxBonus) < 1
        assertLt(pool.LT() * (10_000 + pool.MAX_BONUS_BPS()), 1e18 * 10_000);
    }

    function test_RevertWhen_DeployWithZeroAddressOrSameToken() public {
        vm.expectRevert(LendingPool.ZeroAddress.selector);
        new LendingPool(IERC20Minimal(address(0)), _ierc(tusd), feed, owner);
        vm.expectRevert(LendingPool.ZeroAddress.selector);
        new LendingPool(_ierc(tbtc), _ierc(tusd), IPriceFeed(address(0)), owner);
        vm.expectRevert(LendingPool.ZeroAddress.selector);
        new LendingPool(_ierc(tbtc), _ierc(tusd), feed, address(0));
        vm.expectRevert(LendingPool.SameToken.selector);
        new LendingPool(_ierc(tbtc), _ierc(tbtc), feed, owner);
    }

    // ------------------------------------------------------------------
    // Open (Requirements 1.1, 1.2, 3.1)
    // ------------------------------------------------------------------

    function test_OpenLoan() public {
        LendingPool.Mandate memory m = _mandate();
        vm.expectEmit(address(pool));
        emit LoanOpened(1, alice, 1e18, 40_000e18, 1.2e18);
        vm.expectEmit(address(pool));
        emit MandateUpdated(1, m);
        uint256 id = _openDefault();

        assertEq(id, 1);
        assertEq(pool.loanCount(), 1);
        assertEq(tusd.balanceOf(alice), 40_000e18);
        assertEq(tbtc.balanceOf(alice), 99e18);
        assertEq(tbtc.balanceOf(address(pool)), 1e18);
        assertEq(pool.availableLiquidity(), LIQUIDITY - 40_000e18);
        assertEq(pool.healthFactor(id), 1.2e18);
        assertEq(pool.totalCollateral(), 1e18);
        assertEq(pool.totalDebt(), 40_000e18);

        LendingPool.Loan memory loan = pool.getLoan(id);
        assertEq(loan.borrower, alice);
        assertEq(loan.collateral, 1e18);
        assertEq(loan.debt, 40_000e18);
        assertEq(loan.reserve, 0);
        assertEq(loan.openRoundId, 0);
        _assertMandateEq(loan.mandate, m);
    }

    function test_RevertWhen_BorrowBelowMinimumHF() public {
        uint256 borrow = 40_000e18 + 1; // one wei above the HF 1.20 limit
        uint256 hf = HFMath.healthFactor(1e18, PRICE, borrow, LT);
        assertLt(hf, MIN_OPEN_HF);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.HealthFactorBelowMinimum.selector, hf, MIN_OPEN_HF));
        pool.openLoan(1e18, borrow, _mandate());
    }

    function test_RevertWhen_BorrowExceedsLiquidity() public {
        tbtc.mint(alice, 100_000e18);
        uint256 borrow = LIQUIDITY + 1;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.InsufficientLiquidity.selector, LIQUIDITY, borrow));
        pool.openLoan(100_000e18, borrow, _mandate());
    }

    function test_RevertWhen_OpenWithZeroAmount() public {
        vm.startPrank(alice);
        vm.expectRevert(LendingPool.ZeroAmount.selector);
        pool.openLoan(0, 1e18, _mandate());
        vm.expectRevert(LendingPool.ZeroAmount.selector);
        pool.openLoan(1e18, 0, _mandate());
        vm.stopPrank();
    }

    function test_RevertWhen_OpenWithoutApproval() public {
        vm.prank(alice);
        tbtc.approve(address(pool), 0);
        vm.prank(alice);
        // The token's own descriptive error is bubbled up.
        vm.expectRevert(abi.encodeWithSelector(TestToken.InsufficientAllowance.selector, address(pool), 0, 1e18));
        pool.openLoan(1e18, 10_000e18, _mandate());
    }

    function test_HealthFactorFollowsPrice() public {
        uint256 id = _openDefault();
        feed.setPrice(52_000e18);
        assertEq(pool.healthFactor(id), 1.04e18);
    }

    function test_RevertWhen_LoanNotFound() public {
        vm.expectRevert(abi.encodeWithSelector(LendingPool.LoanNotFound.selector, 7));
        pool.healthFactor(7);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.LoanNotFound.selector, 7));
        pool.repay(7, 1);
    }

    // ------------------------------------------------------------------
    // Repay (Requirement 1.3)
    // ------------------------------------------------------------------

    function test_RepayByAnyone() public {
        uint256 id = _openDefault();
        tusd.mint(bob, 10_000e18);
        vm.startPrank(bob);
        tusd.approve(address(pool), type(uint256).max);
        vm.expectEmit(address(pool));
        emit Repaid(id, bob, 10_000e18, 30_000e18);
        pool.repay(id, 10_000e18);
        vm.stopPrank();

        assertEq(pool.getLoan(id).debt, 30_000e18);
        assertEq(pool.totalDebt(), 30_000e18);
        assertEq(tusd.balanceOf(bob), 0);
        assertEq(pool.availableLiquidity(), LIQUIDITY - 30_000e18);
        assertEq(pool.healthFactor(id), 1.6e18);
    }

    function test_RepayInFull() public {
        uint256 id = _openDefault();
        vm.prank(alice);
        pool.repay(id, 40_000e18);
        assertEq(pool.getLoan(id).debt, 0);
        assertEq(pool.healthFactor(id), type(uint256).max);
        assertEq(pool.availableLiquidity(), LIQUIDITY);
    }

    function test_RevertWhen_RepayExceedsDebt() public {
        uint256 id = _openDefault();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RepayExceedsDebt.selector, 40_000e18 + 1, 40_000e18));
        pool.repay(id, 40_000e18 + 1);
    }

    // ------------------------------------------------------------------
    // Withdraw (Requirement 1.4)
    // ------------------------------------------------------------------

    function test_Withdraw() public {
        vm.prank(alice);
        uint256 id = pool.openLoan(2e18, 40_000e18, _mandate()); // HF 2.40

        vm.expectEmit(address(pool));
        emit Withdrawn(id, alice, 1e18, 1e18);
        vm.prank(alice);
        pool.withdraw(id, 1e18); // back to HF 1.20 exactly

        assertEq(pool.getLoan(id).collateral, 1e18);
        assertEq(pool.healthFactor(id), 1.2e18);
        assertEq(tbtc.balanceOf(alice), 99e18);
        assertEq(pool.totalCollateral(), 1e18);
    }

    function test_RevertWhen_WithdrawBelowMinimumHF() public {
        uint256 id = _openDefault();
        uint256 hf = HFMath.healthFactor(1e18 - 1, PRICE, 40_000e18, LT);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.HealthFactorBelowMinimum.selector, hf, MIN_OPEN_HF));
        pool.withdraw(id, 1);
    }

    function test_WithdrawAllAfterFullRepay() public {
        uint256 id = _openDefault();
        vm.startPrank(alice);
        pool.repay(id, 40_000e18);
        pool.withdraw(id, 1e18);
        vm.stopPrank();
        assertEq(tbtc.balanceOf(alice), 100e18);
        assertEq(pool.getLoan(id).collateral, 0);
    }

    function test_RevertWhen_WithdrawByNonBorrowerOrTooMuch() public {
        uint256 id = _openDefault();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotBorrower.selector, id, agent));
        pool.withdraw(id, 1);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.WithdrawExceedsCollateral.selector, 2e18, 1e18));
        pool.withdraw(id, 2e18);
    }

    // ------------------------------------------------------------------
    // Rescue_Mandate (Requirements 3.2-3.6)
    // ------------------------------------------------------------------

    function test_RevertWhen_TargetHFAtOrBelowRescueThreshold() public {
        LendingPool.Mandate memory m = _mandate();
        m.targetHF = 1.05e18;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.TargetHealthFactorTooLow.selector, 1.05e18, 1.05e18));
        pool.openLoan(1e18, 10_000e18, m);

        m.targetHF = 1e18;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.TargetHealthFactorTooLow.selector, 1e18, 1.05e18));
        pool.openLoan(1e18, 10_000e18, m);
    }

    function test_RevertWhen_MaxRescueFeeAtOrAboveMaxBonus() public {
        LendingPool.Mandate memory m = _mandate();
        m.maxRescueFeeBps = 1000;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RescueFeeNotBelowMaxBonus.selector, 1000, 1000));
        pool.openLoan(1e18, 10_000e18, m);

        m.maxRescueFeeBps = type(uint16).max;
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.RescueFeeNotBelowMaxBonus.selector, type(uint16).max, 1000)
        );
        pool.openLoan(1e18, 10_000e18, m);
    }

    function test_MandateBoundariesAccepted() public {
        LendingPool.Mandate memory m = _mandate();
        m.targetHF = 1.05e18 + 1;
        m.maxRescueFeeBps = 999;
        vm.prank(alice);
        uint256 id = pool.openLoan(1e18, 10_000e18, m);
        _assertMandateEq(pool.getLoan(id).mandate, m);
    }

    function test_UpdateMandate() public {
        uint256 id = _openDefault();
        LendingPool.Mandate memory m = LendingPool.Mandate({
            maxRescueFeeBps: 150,
            targetHF: 1.4e18,
            autoAccept: false,
            autoAcceptHF: 0,
            delegate: bob,
            perCommandTopUp: 0.25e18
        });
        vm.expectEmit(address(pool));
        emit MandateUpdated(id, m);
        vm.prank(alice);
        pool.updateMandate(id, m);
        _assertMandateEq(pool.getLoan(id).mandate, m);
    }

    function test_RevertWhen_NonBorrowerUpdatesMandate() public {
        uint256 id = _openDefault();
        // Not even the delegate may change the mandate.
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotBorrower.selector, id, agent));
        pool.updateMandate(id, _mandate());
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotBorrower.selector, id, bob));
        pool.updateMandate(id, _mandate());
    }

    function test_RevertWhen_UpdateMandateIsInvalid() public {
        uint256 id = _openDefault();
        LendingPool.Mandate memory m = _mandate();
        m.maxRescueFeeBps = 1000;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.RescueFeeNotBelowMaxBonus.selector, 1000, 1000));
        pool.updateMandate(id, m);
    }

    function test_RevertWhen_UpdateMandateDuringOpenRound() public {
        uint256 id = _openDefault();
        pool.setOpenRoundId(id, 42); // stands in for openRescueRound (task 3.4)
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.MandateLocked.selector, id, 42));
        pool.updateMandate(id, _mandate());
    }

    // ------------------------------------------------------------------
    // Top_Up_Reserve (Requirements 3.1, 11.9)
    // ------------------------------------------------------------------

    function _openWithReserve(uint256 reserve) internal returns (uint256 id) {
        id = _openDefault();
        vm.prank(alice);
        pool.depositReserve(id, reserve);
    }

    function test_DepositReserve() public {
        uint256 id = _openDefault();
        vm.expectEmit(address(pool));
        emit ReserveDeposited(id, 0.5e18, 0.5e18);
        vm.prank(alice);
        pool.depositReserve(id, 0.5e18);
        assertEq(pool.getLoan(id).reserve, 0.5e18);
        assertEq(pool.totalReserve(), 0.5e18);
        assertEq(tbtc.balanceOf(address(pool)), 1.5e18);
        // The reserve does not count towards HF until moved.
        assertEq(pool.healthFactor(id), 1.2e18);
    }

    function test_RevertWhen_NonBorrowerDepositsReserve() public {
        uint256 id = _openDefault();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotBorrower.selector, id, agent));
        pool.depositReserve(id, 1);
    }

    function test_DelegateTopUpWithinLimits() public {
        uint256 id = _openWithReserve(0.5e18);
        uint256 hfAfter = HFMath.healthFactor(1.1e18, PRICE, 40_000e18, LT); // 1.32
        vm.expectEmit(address(pool));
        emit ToppedUp(id, agent, 0.1e18, 0.4e18, hfAfter);
        vm.prank(agent);
        pool.topUp(id, 0.1e18); // exactly the per-command limit

        LendingPool.Loan memory loan = pool.getLoan(id);
        assertEq(loan.collateral, 1.1e18);
        assertEq(loan.reserve, 0.4e18);
        assertEq(pool.healthFactor(id), 1.32e18);
        assertEq(pool.totalCollateral(), 1.1e18);
        assertEq(pool.totalReserve(), 0.4e18);
        assertEq(tbtc.balanceOf(address(pool)), 1.5e18, "ledger move only");
    }

    function test_RevertWhen_DelegateTopUpOverPerCommandLimit() public {
        uint256 id = _openWithReserve(0.5e18);
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(LendingPool.TopUpExceedsPerCommandLimit.selector, 0.1e18 + 1, 0.1e18)
        );
        pool.topUp(id, 0.1e18 + 1);
    }

    function test_RevertWhen_TopUpOverReserve() public {
        uint256 id = _openWithReserve(0.05e18);
        vm.prank(agent); // within the per-command limit, but over the reserve
        vm.expectRevert(abi.encodeWithSelector(LendingPool.ExceedsReserve.selector, 0.1e18, 0.05e18));
        pool.topUp(id, 0.1e18);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.ExceedsReserve.selector, 0.06e18, 0.05e18));
        pool.topUp(id, 0.06e18);
    }

    function test_BorrowerTopUpIgnoresPerCommandLimit() public {
        uint256 id = _openWithReserve(0.5e18);
        vm.prank(alice);
        pool.topUp(id, 0.5e18);
        assertEq(pool.getLoan(id).collateral, 1.5e18);
        assertEq(pool.getLoan(id).reserve, 0);
    }

    function test_RevertWhen_StrangerTopsUp() public {
        uint256 id = _openWithReserve(0.5e18);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotBorrowerOrDelegate.selector, id, bob));
        pool.topUp(id, 1);
    }

    function test_RevertWhen_NoDelegateAndZeroAddressCalls() public {
        LendingPool.Mandate memory m = _mandate();
        m.delegate = address(0);
        vm.prank(alice);
        uint256 id = pool.openLoan(1e18, 10_000e18, m);
        vm.prank(alice);
        pool.depositReserve(id, 0.5e18);
        vm.prank(address(0));
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotBorrowerOrDelegate.selector, id, address(0)));
        pool.topUp(id, 1);
    }

    function test_WithdrawReserve() public {
        uint256 id = _openWithReserve(0.5e18);
        vm.expectEmit(address(pool));
        emit ReserveWithdrawn(id, 0.2e18, 0.3e18);
        vm.prank(alice);
        pool.withdrawReserve(id, 0.2e18);
        assertEq(pool.getLoan(id).reserve, 0.3e18);
        assertEq(tbtc.balanceOf(alice), 98.7e18);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.ExceedsReserve.selector, 0.3e18 + 1, 0.3e18));
        pool.withdrawReserve(id, 0.3e18 + 1);

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotBorrower.selector, id, agent));
        pool.withdrawReserve(id, 1);
    }

    // ------------------------------------------------------------------
    // Chain id (Requirement 1.6)
    // ------------------------------------------------------------------

    function test_RevertWhen_WrongChain() public {
        uint256 id = _openWithReserve(0.5e18);
        vm.chainId(1);
        bytes memory err = abi.encodeWithSelector(LendingPool.WrongChain.selector, 1);

        vm.startPrank(alice);
        vm.expectRevert(err);
        pool.openLoan(1e18, 1e18, _mandate());
        vm.expectRevert(err);
        pool.repay(id, 1);
        vm.expectRevert(err);
        pool.withdraw(id, 1);
        vm.expectRevert(err);
        pool.updateMandate(id, _mandate());
        vm.expectRevert(err);
        pool.depositReserve(id, 1);
        vm.expectRevert(err);
        pool.topUp(id, 1);
        vm.expectRevert(err);
        pool.withdrawReserve(id, 1);
        vm.stopPrank();

        vm.startPrank(owner);
        vm.expectRevert(err);
        pool.fundLiquidity(1);
        vm.expectRevert(err);
        pool.setProtocolFee(100, treasury);
        vm.expectRevert(err);
        pool.transferOwnership(bob);
        vm.stopPrank();

        // Views stay readable on any chain, for off-chain tooling.
        assertEq(pool.healthFactor(id), 1.2e18);
    }

    // ------------------------------------------------------------------
    // Owner
    // ------------------------------------------------------------------

    function test_RevertWhen_NonOwnerCallsOwnerFunctions() public {
        vm.startPrank(bob);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotOwner.selector, bob));
        pool.fundLiquidity(1);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotOwner.selector, bob));
        pool.setProtocolFee(100, treasury);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotOwner.selector, bob));
        pool.transferOwnership(bob);
        vm.stopPrank();
    }

    function test_TwoStepOwnershipTransfer() public {
        vm.expectEmit(address(pool));
        emit OwnershipTransferStarted(owner, bob);
        vm.prank(owner);
        pool.transferOwnership(bob);
        assertEq(pool.owner(), owner, "unchanged until accepted");
        assertEq(pool.pendingOwner(), bob);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotPendingOwner.selector, alice));
        pool.acceptOwnership();

        vm.expectEmit(address(pool));
        emit OwnershipTransferred(owner, bob);
        vm.prank(bob);
        pool.acceptOwnership();
        assertEq(pool.owner(), bob);
        assertEq(pool.pendingOwner(), address(0));

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.NotOwner.selector, owner));
        pool.setProtocolFee(100, treasury);
    }

    // ------------------------------------------------------------------
    // Protocol fee (Requirement 23.2)
    // ------------------------------------------------------------------

    function test_SetProtocolFee() public {
        vm.expectEmit(address(pool));
        emit ProtocolFeeUpdated(2000, treasury);
        vm.prank(owner);
        pool.setProtocolFee(2000, treasury); // the cap itself is allowed
        assertEq(pool.protocolFeeBps(), 2000);
        assertEq(pool.feeRecipient(), treasury);

        vm.prank(owner);
        pool.setProtocolFee(0, address(0)); // switching off needs no recipient
        assertEq(pool.protocolFeeBps(), 0);
    }

    function test_RevertWhen_ProtocolFeeAboveCap() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LendingPool.ProtocolFeeTooHigh.selector, 2001, 2000));
        pool.setProtocolFee(2001, treasury);
    }

    function test_RevertWhen_ProtocolFeeWithoutRecipient() public {
        vm.prank(owner);
        vm.expectRevert(LendingPool.ZeroAddress.selector);
        pool.setProtocolFee(100, address(0));
    }

    function test_TakeProtocolFee() public {
        vm.prank(owner);
        pool.setProtocolFee(1000, treasury); // 10 % of the rescue fee

        // A rescuer earns a 0.0068 tBTC fee; the protocol keeps 10 % of it, rounded down.
        vm.expectEmit(address(pool));
        emit ProtocolFeeCharged(LendingPool.FeeKind.RescueFee, 6_800_000_000_000_001, 680_000_000_000_000);
        (uint256 net, uint256 fee) = pool.takeProtocolFee(LendingPool.FeeKind.RescueFee, 6_800_000_000_000_001);
        assertEq(fee, 680_000_000_000_000);
        assertEq(net, 6_120_000_000_000_001);

        vm.expectEmit(address(pool));
        emit ProtocolFeeCharged(LendingPool.FeeKind.BorrowerRefund, 0.05e18, 0.005e18);
        (net, fee) = pool.takeProtocolFee(LendingPool.FeeKind.BorrowerRefund, 0.05e18);
        assertEq(net, 0.045e18);
        assertEq(fee, 0.005e18);
    }

    function test_TakeProtocolFeeIsZeroByDefault() public {
        vm.expectEmit(address(pool));
        emit ProtocolFeeCharged(LendingPool.FeeKind.RescueFee, 1e18, 0);
        (uint256 net, uint256 fee) = pool.takeProtocolFee(LendingPool.FeeKind.RescueFee, 1e18);
        assertEq(net, 1e18);
        assertEq(fee, 0);
    }

    /// @notice For any capped bps and amount: fee = floor(amount · bps / BPS), net + fee = amount, and
    ///         the fee never exceeds 20 % of the amount.
    function testFuzz_ProtocolFeeSplit(uint256 bps, uint256 amount) public {
        bps = bound(bps, 0, 2000);
        vm.prank(owner);
        pool.setProtocolFee(bps, treasury);
        (uint256 net, uint256 fee) = pool.takeProtocolFee(LendingPool.FeeKind.RescueFee, amount);
        assertEq(net + fee, amount);
        assertEq(fee, HFMath.mulDiv(amount, bps, 10_000));
        assertLe(fee, HFMath.mulDiv(amount, 2000, 10_000));
    }

    // ------------------------------------------------------------------
    // Reentrancy
    // ------------------------------------------------------------------

    function test_RevertWhen_TokenReentersPool() public {
        ReentrantToken evil = new ReentrantToken();
        LendingPool p = new LendingPool(IERC20Minimal(address(evil)), _ierc(tusd), feed, owner);
        tusd.mint(owner, 100_000e18);
        vm.startPrank(owner);
        tusd.approve(address(p), type(uint256).max);
        p.fundLiquidity(100_000e18);
        vm.stopPrank();

        evil.mint(alice, 10e18);
        vm.prank(alice);
        evil.approve(address(p), type(uint256).max);

        // During the collateral pull, the token tries to re-enter openLoan.
        evil.setHook(address(p), abi.encodeCall(LendingPool.openLoan, (1e18, 1e18, _mandate())));
        vm.prank(alice);
        vm.expectRevert(LendingPool.ReentrantCall.selector);
        p.openLoan(1e18, 10_000e18, _mandate());
        assertEq(p.loanCount(), 0);
    }

    // ------------------------------------------------------------------
    // Fuzz
    // ------------------------------------------------------------------

    /// @notice Any openLoan that succeeds leaves HF ≥ MIN_OPEN_HF; any borrow that would not, reverts.
    function testFuzz_OpenLoanHealthFactorAtLeastMinimum(uint256 collateral, uint256 price, uint256 borrow) public {
        collateral = bound(collateral, 1e9, 1_000e18);
        price = bound(price, 1e15, 1_000_000e18);
        borrow = bound(borrow, 1, LIQUIDITY);
        feed.setPrice(price);
        tbtc.mint(alice, collateral);

        uint256 expected = HFMath.healthFactor(collateral, price, borrow, LT);
        vm.prank(alice);
        if (expected < MIN_OPEN_HF) {
            vm.expectRevert(
                abi.encodeWithSelector(LendingPool.HealthFactorBelowMinimum.selector, expected, MIN_OPEN_HF)
            );
            pool.openLoan(collateral, borrow, _mandate());
        } else {
            uint256 id = pool.openLoan(collateral, borrow, _mandate());
            assertGe(pool.healthFactor(id), MIN_OPEN_HF);
            assertEq(pool.healthFactor(id), expected);
        }
    }

    /// @notice Across open, repay and withdraw, every token unit stays with the borrower or the pool,
    ///         and the pool's books match its balances.
    function testFuzz_BalancesConserved(uint256 collateral, uint256 borrowSeed, uint256 repayAmt, uint256 withdrawAmt)
        public
    {
        collateral = bound(collateral, 1e12, 100e18);
        uint256 maxBorrow = HFMath.mulDiv(HFMath.collateralValue(collateral, PRICE), LT, MIN_OPEN_HF);
        vm.assume(maxBorrow >= 1);
        uint256 borrow = bound(borrowSeed, 1, maxBorrow);

        uint256 btcTotal = tbtc.balanceOf(alice) + tbtc.balanceOf(address(pool));
        uint256 usdTotal = tusd.balanceOf(alice) + tusd.balanceOf(address(pool));

        vm.startPrank(alice);
        uint256 id = pool.openLoan(collateral, borrow, _mandate());
        _assertConserved(btcTotal, usdTotal);

        repayAmt = bound(repayAmt, 0, borrow);
        if (repayAmt > 0) pool.repay(id, repayAmt);
        _assertConserved(btcTotal, usdTotal);

        withdrawAmt = bound(withdrawAmt, 1, collateral);
        uint256 debt = borrow - repayAmt;
        uint256 hf = HFMath.healthFactor(collateral - withdrawAmt, PRICE, debt, LT);
        if (hf < MIN_OPEN_HF) {
            vm.expectRevert(abi.encodeWithSelector(LendingPool.HealthFactorBelowMinimum.selector, hf, MIN_OPEN_HF));
        }
        pool.withdraw(id, withdrawAmt);
        vm.stopPrank();
        _assertConserved(btcTotal, usdTotal);

        LendingPool.Loan memory loan = pool.getLoan(id);
        assertEq(loan.debt, debt);
        assertEq(loan.collateral, hf < MIN_OPEN_HF ? collateral : collateral - withdrawAmt);
    }

    function _assertConserved(uint256 btcTotal, uint256 usdTotal) internal view {
        assertEq(tbtc.balanceOf(alice) + tbtc.balanceOf(address(pool)), btcTotal, "tBTC conserved");
        assertEq(tusd.balanceOf(alice) + tusd.balanceOf(address(pool)), usdTotal, "tUSD conserved");
        assertEq(tbtc.balanceOf(address(pool)), pool.totalCollateral() + pool.totalReserve(), "tBTC books");
        assertEq(tusd.balanceOf(address(pool)), LIQUIDITY - pool.totalDebt(), "tUSD books");
    }
}
