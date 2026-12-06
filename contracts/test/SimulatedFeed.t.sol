// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SimulatedFeed} from "../src/SimulatedFeed.sol";
import {IPriceFeed} from "../src/IPriceFeed.sol";

/// @notice Unit and fuzz tests for SimulatedFeed, the labelled simulated price source.
///         Requirements 2.3 (Simulated_Feed behind IPriceFeed), 2.4 (owner-only updates),
///         2.6 (scripted crash path).
contract SimulatedFeedTest is Test {
    event PriceSet(uint256 priceWad);
    event CrashStarted(uint256 startPriceWad, uint256 targetPriceWad, uint256 startTime, uint256 duration);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    uint256 internal constant INITIAL = 100_000e18; // 100,000 tUSD per tBTC
    uint256 internal constant T0 = 1_700_000_000;

    SimulatedFeed internal feed;
    address internal alice = makeAddr("alice");

    function setUp() public {
        vm.warp(T0);
        feed = new SimulatedFeed(INITIAL);
    }

    // ------------------------------------------------------------------
    // Deployment and labels
    // ------------------------------------------------------------------

    function test_Deploy() public view {
        assertEq(feed.owner(), address(this));
        assertEq(feed.latestPrice(), INITIAL);
        assertTrue(feed.isSimulated());
        assertFalse(feed.crashActive());
        assertEq(feed.crashStart(), 0);
        assertEq(feed.crashEnd(), 0);
        assertEq(feed.startPrice(), 0);
        assertEq(feed.targetPrice(), 0);
    }

    function test_DeployEmitsOwnershipAndPrice() public {
        vm.expectEmit();
        emit OwnershipTransferred(address(0), address(this));
        vm.expectEmit();
        emit PriceSet(1e18);
        new SimulatedFeed(1e18);
    }

    function test_UsableThroughIPriceFeed() public view {
        IPriceFeed f = IPriceFeed(address(feed));
        assertEq(f.latestPrice(), INITIAL);
        assertTrue(f.isSimulated());
    }

    function test_RevertWhen_DeployWithZeroPrice() public {
        vm.expectRevert(SimulatedFeed.ZeroPrice.selector);
        new SimulatedFeed(0);
    }

    // ------------------------------------------------------------------
    // Owner-only (Requirement 2.4)
    // ------------------------------------------------------------------

    function test_RevertWhen_SetPriceByNonOwner() public {
        vm.prank(alice);
        vm.expectRevert(SimulatedFeed.NotOwner.selector);
        feed.setPrice(1e18);
    }

    function test_RevertWhen_StartCrashByNonOwner() public {
        vm.prank(alice);
        vm.expectRevert(SimulatedFeed.NotOwner.selector);
        feed.startCrash(INITIAL, 60_000e18, 600);
    }

    function test_RevertWhen_TransferOwnershipByNonOwner() public {
        vm.prank(alice);
        vm.expectRevert(SimulatedFeed.NotOwner.selector);
        feed.transferOwnership(alice);
    }

    function testFuzz_RevertWhen_NonOwnerUpdates(address caller, uint256 priceWad) public {
        vm.assume(caller != address(this));
        priceWad = bound(priceWad, 1, type(uint256).max);
        vm.startPrank(caller);
        vm.expectRevert(SimulatedFeed.NotOwner.selector);
        feed.setPrice(priceWad);
        vm.expectRevert(SimulatedFeed.NotOwner.selector);
        feed.startCrash(priceWad, priceWad, 1);
        vm.stopPrank();
        assertEq(feed.latestPrice(), INITIAL);
    }

    function test_TransferOwnership() public {
        vm.expectEmit(address(feed));
        emit OwnershipTransferred(address(this), alice);
        feed.transferOwnership(alice);
        assertEq(feed.owner(), alice);

        // The old owner is locked out; the new owner can update.
        vm.expectRevert(SimulatedFeed.NotOwner.selector);
        feed.setPrice(1e18);
        vm.prank(alice);
        feed.setPrice(1e18);
        assertEq(feed.latestPrice(), 1e18);
    }

    function test_RevertWhen_TransferOwnershipToZero() public {
        vm.expectRevert(SimulatedFeed.ZeroAddress.selector);
        feed.transferOwnership(address(0));
    }

    // ------------------------------------------------------------------
    // setPrice
    // ------------------------------------------------------------------

    function test_SetPrice() public {
        vm.expectEmit(address(feed));
        emit PriceSet(90_000e18);
        feed.setPrice(90_000e18);
        assertEq(feed.latestPrice(), 90_000e18);
    }

    function test_RevertWhen_SetPriceZero() public {
        vm.expectRevert(SimulatedFeed.ZeroPrice.selector);
        feed.setPrice(0);
    }

    // ------------------------------------------------------------------
    // Crash simulation (Requirement 2.6)
    // ------------------------------------------------------------------

    function test_StartCrashEmitsAndRecordsPath() public {
        vm.expectEmit(address(feed));
        emit CrashStarted(INITIAL, 60_000e18, T0, 600);
        feed.startCrash(INITIAL, 60_000e18, 600);

        assertTrue(feed.crashActive());
        assertEq(feed.crashStart(), T0);
        assertEq(feed.crashEnd(), T0 + 600);
        assertEq(feed.startPrice(), INITIAL);
        assertEq(feed.targetPrice(), 60_000e18);
    }

    /// @notice A read on a block timestamped before the crash tx (hashio eth_call on a lagging block)
    ///         returns the start price instead of reverting with an underflow (found in the live run).
    function test_ReadBeforeCrashStartReturnsStartPrice() public {
        feed.startCrash(60_000e18, 49_500e18, 12);
        vm.warp(T0 - 2);
        assertEq(feed.latestPrice(), 60_000e18);
        assertTrue(feed.crashActive());
    }

    function test_CrashStartMidpointEnd() public {
        feed.startCrash(INITIAL, 60_000e18, 600);

        assertEq(feed.latestPrice(), INITIAL, "start");

        vm.warp(T0 + 150);
        assertEq(feed.latestPrice(), 90_000e18, "quarter");

        vm.warp(T0 + 300);
        assertEq(feed.latestPrice(), 80_000e18, "midpoint");
        assertTrue(feed.crashActive());

        vm.warp(T0 + 599);
        assertTrue(feed.crashActive(), "active until the last second");

        vm.warp(T0 + 600);
        assertEq(feed.latestPrice(), 60_000e18, "end");
        assertFalse(feed.crashActive(), "inactive at end");
    }

    function test_RisingPathMidpoint() public {
        feed.startCrash(60_000e18, INITIAL, 600);
        vm.warp(T0 + 300);
        assertEq(feed.latestPrice(), 80_000e18);
        vm.warp(T0 + 600);
        assertEq(feed.latestPrice(), INITIAL);
    }

    function test_HoldsTargetAfterEnd() public {
        feed.startCrash(INITIAL, 60_000e18, 600);
        vm.warp(T0 + 601);
        assertEq(feed.latestPrice(), 60_000e18);
        vm.warp(T0 + 365 days);
        assertEq(feed.latestPrice(), 60_000e18);
        assertFalse(feed.crashActive());
        // Path record stays readable for the UI and scripts.
        assertEq(feed.crashEnd(), T0 + 600);
    }

    function test_SetPriceCancelsCrash() public {
        feed.startCrash(INITIAL, 60_000e18, 600);
        vm.warp(T0 + 300);

        feed.setPrice(95_000e18);
        assertFalse(feed.crashActive());
        assertEq(feed.latestPrice(), 95_000e18);
        assertEq(feed.crashStart(), 0);
        assertEq(feed.crashEnd(), 0);
        assertEq(feed.startPrice(), 0);
        assertEq(feed.targetPrice(), 0);

        // The cancelled path no longer moves the price.
        vm.warp(T0 + 600);
        assertEq(feed.latestPrice(), 95_000e18);
    }

    function test_StartCrashReplacesActiveCrash() public {
        feed.startCrash(INITIAL, 60_000e18, 600);
        vm.warp(T0 + 300);
        feed.startCrash(80_000e18, 40_000e18, 100);
        assertEq(feed.crashStart(), T0 + 300);
        vm.warp(T0 + 350);
        assertEq(feed.latestPrice(), 60_000e18);
        vm.warp(T0 + 400);
        assertEq(feed.latestPrice(), 40_000e18);
    }

    function test_RevertWhen_StartCrashZeroPrice() public {
        vm.expectRevert(SimulatedFeed.ZeroPrice.selector);
        feed.startCrash(0, 60_000e18, 600);
        vm.expectRevert(SimulatedFeed.ZeroPrice.selector);
        feed.startCrash(INITIAL, 0, 600);
    }

    function test_RevertWhen_StartCrashZeroDuration() public {
        vm.expectRevert(SimulatedFeed.ZeroDuration.selector);
        feed.startCrash(INITIAL, 60_000e18, 0);
    }

    function test_NoOverflowWithMaxPrices() public {
        feed.startCrash(type(uint256).max, 1, type(uint64).max - uint64(T0));
        vm.warp(T0 + 1_000_000);
        uint256 p = feed.latestPrice(); // must not revert on overflow
        assertLt(p, type(uint256).max);
        assertGt(p, 1);
    }

    // ------------------------------------------------------------------
    // Fuzz: the price always lies between start and target
    // ------------------------------------------------------------------

    /// @notice For any falling crash and any time after it starts, target <= price <= start.
    function testFuzz_FallingCrashStaysInRange(uint256 start, uint256 target, uint64 duration, uint256 dt) public {
        start = bound(start, 2, type(uint256).max);
        target = bound(target, 1, start - 1);
        duration = uint64(bound(duration, 1, 365 days));
        dt = bound(dt, 0, uint256(duration) * 2);

        feed.startCrash(start, target, duration);
        vm.warp(T0 + dt);
        uint256 p = feed.latestPrice();

        assertGe(p, target);
        assertLe(p, start);
        if (dt >= duration) assertEq(p, target);
    }

    /// @notice For any rising path and any time after it starts, start <= price <= target.
    function testFuzz_RisingCrashStaysInRange(uint256 start, uint256 target, uint64 duration, uint256 dt) public {
        target = bound(target, 2, type(uint256).max);
        start = bound(start, 1, target - 1);
        duration = uint64(bound(duration, 1, 365 days));
        dt = bound(dt, 0, uint256(duration) * 2);

        feed.startCrash(start, target, duration);
        vm.warp(T0 + dt);
        uint256 p = feed.latestPrice();

        assertGe(p, start);
        assertLe(p, target);
        if (dt >= duration) assertEq(p, target);
    }

    /// @notice A falling path never ticks back up: price(t1) >= price(t2) for t1 <= t2.
    function testFuzz_FallingCrashIsMonotonic(uint256 start, uint256 target, uint64 duration, uint256 t1, uint256 t2)
        public
    {
        start = bound(start, 2, type(uint256).max);
        target = bound(target, 1, start - 1);
        duration = uint64(bound(duration, 1, 365 days));
        t1 = bound(t1, 0, uint256(duration) + 1);
        t2 = bound(t2, t1, uint256(duration) + 1);

        feed.startCrash(start, target, duration);
        vm.warp(T0 + t1);
        uint256 p1 = feed.latestPrice();
        vm.warp(T0 + t2);
        uint256 p2 = feed.latestPrice();

        assertGe(p1, p2);
    }
}
