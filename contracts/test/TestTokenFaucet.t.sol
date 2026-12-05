// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TestTokenFaucet, IFaucetToken} from "../src/TestTokenFaucet.sol";
import {TestToken} from "../src/TestToken.sol";

/// @notice Unit and fuzz tests for TestTokenFaucet: the 24 h per-account limit, the empty-faucet revert,
///         owner controls, two-step ownership and the Hedera-only write guard. Uses the real TestToken.
///         Requirements 24.2, 24.3.
contract TestTokenFaucetTest is Test {
    event Claimed(address indexed account, uint256 amount, uint256 nextClaimAt);
    event ClaimAmountSet(uint256 previousAmount, uint256 newAmount);
    event Withdrawn(address indexed to, uint256 amount);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    uint256 internal constant CLAIM = 1e18; // 1 tBTC per claim
    uint256 internal constant FUNDING = 100e18;
    uint256 internal constant DAY = 24 hours;

    TestToken internal tbtc;
    TestTokenFaucet internal faucet;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public {
        vm.chainId(296);
        vm.warp(1_764_720_000); // a realistic Unix time, so "never claimed" (0) is far in the past
        tbtc = new TestToken("Test Bitcoin", "tBTC");
        faucet = new TestTokenFaucet(IFaucetToken(address(tbtc)), CLAIM, owner);
        tbtc.mint(address(faucet), FUNDING);
    }

    // ------------------------------------------------------------------
    // Constructor
    // ------------------------------------------------------------------

    function test_Constructor_SetsState() public view {
        assertEq(address(faucet.token()), address(tbtc));
        assertEq(faucet.claimAmount(), CLAIM);
        assertEq(faucet.owner(), owner);
        assertEq(faucet.pendingOwner(), address(0));
        assertEq(faucet.CLAIM_INTERVAL(), DAY);
        assertEq(faucet.MAX_CLAIM(), 1_000_000e18);
        assertEq(faucet.nextClaimAt(alice), 0);
        assertTrue(faucet.canClaim(alice));
    }

    function test_RevertWhen_ConstructorArgsInvalid() public {
        IFaucetToken t = IFaucetToken(address(tbtc));
        uint256 max = faucet.MAX_CLAIM();

        vm.expectRevert(TestTokenFaucet.ZeroAddress.selector);
        new TestTokenFaucet(IFaucetToken(address(0)), CLAIM, owner);

        vm.expectRevert(TestTokenFaucet.ZeroAddress.selector);
        new TestTokenFaucet(t, CLAIM, address(0));

        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.InvalidClaimAmount.selector, 0, max));
        new TestTokenFaucet(t, 0, owner);

        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.InvalidClaimAmount.selector, max + 1, max));
        new TestTokenFaucet(t, max + 1, owner);
    }

    // ------------------------------------------------------------------
    // Claim
    // ------------------------------------------------------------------

    function test_Claim_TransfersAndRecordsNextClaim() public {
        uint256 supplyBefore = tbtc.totalSupply();
        uint256 expectedNext = block.timestamp + DAY;

        vm.expectEmit(address(faucet));
        emit Claimed(alice, CLAIM, expectedNext);
        vm.prank(alice);
        uint256 sent = faucet.claim();

        assertEq(sent, CLAIM);
        assertEq(tbtc.balanceOf(alice), CLAIM);
        assertEq(tbtc.balanceOf(address(faucet)), FUNDING - CLAIM);
        assertEq(tbtc.totalSupply(), supplyBefore, "faucet transfers, never mints");
        assertEq(faucet.nextClaimAt(alice), expectedNext);
        assertFalse(faucet.canClaim(alice));
    }

    function test_RevertWhen_SecondClaimWithin24h() public {
        uint256 t0 = block.timestamp;
        vm.prank(alice);
        faucet.claim();

        // Immediately, and one second before the limit lifts: both revert with the exact unlock time.
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.ClaimTooSoon.selector, t0 + DAY));
        faucet.claim();

        vm.warp(t0 + DAY - 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.ClaimTooSoon.selector, t0 + DAY));
        faucet.claim();

        assertEq(tbtc.balanceOf(alice), CLAIM);
    }

    function test_ClaimAfter24h_Succeeds() public {
        uint256 t0 = block.timestamp;
        vm.prank(alice);
        faucet.claim();

        vm.warp(t0 + DAY);
        assertTrue(faucet.canClaim(alice));
        vm.prank(alice);
        faucet.claim();

        assertEq(tbtc.balanceOf(alice), 2 * CLAIM);
        assertEq(faucet.nextClaimAt(alice), t0 + 2 * DAY);
    }

    function test_SlidingWindow_StartsFromLastClaim() public {
        uint256 t0 = block.timestamp;
        vm.prank(alice);
        faucet.claim();

        // A late second claim pushes the next one to 24 h after it, not to a fixed daily slot.
        uint256 t1 = t0 + 30 hours;
        vm.warp(t1);
        vm.prank(alice);
        faucet.claim();
        assertEq(faucet.nextClaimAt(alice), t1 + DAY);

        vm.warp(t0 + 2 * DAY);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.ClaimTooSoon.selector, t1 + DAY));
        faucet.claim();
    }

    function test_Claim_LimitIsPerAccount() public {
        vm.prank(alice);
        faucet.claim();
        assertTrue(faucet.canClaim(bob));
        vm.prank(bob);
        faucet.claim();
        assertEq(tbtc.balanceOf(bob), CLAIM);
    }

    function test_RevertWhen_FaucetEmpty() public {
        vm.prank(owner);
        faucet.withdraw(owner, FUNDING - CLAIM + 1); // leaves CLAIM - 1
        assertFalse(faucet.canClaim(alice));

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.FaucetEmpty.selector, CLAIM - 1, CLAIM));
        faucet.claim();

        // A failed claim does not start the 24 h clock: after a top-up, alice can claim at once.
        assertEq(faucet.nextClaimAt(alice), 0);
        tbtc.mint(address(faucet), 1);
        vm.prank(alice);
        faucet.claim();
        assertEq(tbtc.balanceOf(alice), CLAIM);
        assertEq(tbtc.balanceOf(address(faucet)), 0);
    }

    // ------------------------------------------------------------------
    // Owner actions
    // ------------------------------------------------------------------

    function test_RevertWhen_OwnerFunctionsCalledByNonOwner() public {
        bytes memory err = abi.encodeWithSelector(TestTokenFaucet.NotOwner.selector, alice);
        vm.startPrank(alice);
        vm.expectRevert(err);
        faucet.setClaimAmount(2e18);
        vm.expectRevert(err);
        faucet.withdraw(alice, 1);
        vm.expectRevert(err);
        faucet.transferOwnership(alice);
        vm.stopPrank();
    }

    function test_SetClaimAmount() public {
        vm.expectEmit(address(faucet));
        emit ClaimAmountSet(CLAIM, 5e18);
        vm.prank(owner);
        faucet.setClaimAmount(5e18);
        assertEq(faucet.claimAmount(), 5e18);

        vm.prank(alice);
        assertEq(faucet.claim(), 5e18);
        assertEq(tbtc.balanceOf(alice), 5e18);
    }

    function test_RevertWhen_SetClaimAmountOutOfBounds() public {
        uint256 max = faucet.MAX_CLAIM();
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.InvalidClaimAmount.selector, 0, max));
        faucet.setClaimAmount(0);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.InvalidClaimAmount.selector, max + 1, max));
        faucet.setClaimAmount(max + 1);
        faucet.setClaimAmount(max); // the cap itself is allowed
        vm.stopPrank();
        assertEq(faucet.claimAmount(), max);
    }

    function test_Withdraw() public {
        vm.expectEmit(address(faucet));
        emit Withdrawn(bob, 40e18);
        vm.prank(owner);
        faucet.withdraw(bob, 40e18);
        assertEq(tbtc.balanceOf(bob), 40e18);
        assertEq(tbtc.balanceOf(address(faucet)), FUNDING - 40e18);

        vm.prank(owner);
        vm.expectRevert(TestTokenFaucet.ZeroAddress.selector);
        faucet.withdraw(address(0), 1);

        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                TestToken.InsufficientBalance.selector, address(faucet), FUNDING - 40e18, FUNDING
            )
        );
        faucet.withdraw(bob, FUNDING);
    }

    function test_TwoStepOwnership() public {
        vm.expectEmit(address(faucet));
        emit OwnershipTransferStarted(owner, bob);
        vm.prank(owner);
        faucet.transferOwnership(bob);
        assertEq(faucet.owner(), owner, "unchanged until accepted");
        assertEq(faucet.pendingOwner(), bob);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.NotPendingOwner.selector, alice));
        faucet.acceptOwnership();

        vm.expectEmit(address(faucet));
        emit OwnershipTransferred(owner, bob);
        vm.prank(bob);
        faucet.acceptOwnership();
        assertEq(faucet.owner(), bob);
        assertEq(faucet.pendingOwner(), address(0));

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.NotOwner.selector, owner));
        faucet.setClaimAmount(2e18);

        vm.prank(bob);
        faucet.setClaimAmount(2e18);
        assertEq(faucet.claimAmount(), 2e18);
    }

    // ------------------------------------------------------------------
    // Chain guard
    // ------------------------------------------------------------------

    function test_RevertWhen_WrongChain() public {
        vm.prank(owner);
        faucet.transferOwnership(bob);

        vm.chainId(1);
        bytes memory err = abi.encodeWithSelector(TestTokenFaucet.WrongChain.selector, 1);
        assertFalse(faucet.canClaim(alice));

        vm.prank(alice);
        vm.expectRevert(err);
        faucet.claim();

        vm.startPrank(owner);
        vm.expectRevert(err);
        faucet.setClaimAmount(2e18);
        vm.expectRevert(err);
        faucet.withdraw(owner, 1);
        vm.expectRevert(err);
        faucet.transferOwnership(alice);
        vm.stopPrank();

        vm.prank(bob);
        vm.expectRevert(err);
        faucet.acceptOwnership();
    }

    // ------------------------------------------------------------------
    // Fuzz
    // ------------------------------------------------------------------

    /// @notice For any sequence of claim attempts by one account, the total it receives inside any time
    ///         window shorter than 24 hours is at most claimAmount. Every rejected attempt reverts with
    ///         ClaimTooSoon carrying the account's exact next claim time.
    /// **Validates: Requirements 24.3**
    function testFuzz_ClaimedInAnyWindowUnder24hAtMostClaimAmount(
        uint32[12] memory gaps,
        uint256 windowStart,
        uint256 windowLen
    ) public {
        uint256 n = gaps.length;
        uint256[] memory times = new uint256[](n);
        uint256[] memory amounts = new uint256[](n);
        uint256 count;

        uint256 t0 = block.timestamp;
        uint256 t = t0;
        for (uint256 i; i < n; ++i) {
            t += bound(gaps[i], 0, 2 days);
            vm.warp(t);
            uint256 before = tbtc.balanceOf(alice);
            uint256 next = faucet.nextClaimAt(alice);

            vm.prank(alice);
            try faucet.claim() returns (uint256) {}
            catch (bytes memory reason) {
                assertEq(reason, abi.encodeWithSelector(TestTokenFaucet.ClaimTooSoon.selector, next));
                assertLt(t, next, "rejected only while the account is locked");
            }

            uint256 received = tbtc.balanceOf(alice) - before;
            if (received > 0) {
                times[count] = t;
                amounts[count] = received;
                ++count;
            }
        }

        windowLen = bound(windowLen, 0, DAY - 1);
        windowStart = bound(windowStart, t0, t);

        // An arbitrary window, plus a window opening at every successful claim (the tightest case).
        assertLe(_claimedIn(times, amounts, count, windowStart, windowLen), CLAIM);
        for (uint256 i; i < count; ++i) {
            assertLe(_claimedIn(times, amounts, count, times[i], windowLen), CLAIM);
            if (i > 0) assertGe(times[i] - times[i - 1], DAY, "claims are at least 24 h apart");
        }
    }

    /// @dev Total received at timestamps in the closed window [start, start + len].
    function _claimedIn(
        uint256[] memory times,
        uint256[] memory amounts,
        uint256 count,
        uint256 start,
        uint256 len
    ) private pure returns (uint256 total) {
        for (uint256 i; i < count; ++i) {
            if (times[i] >= start && times[i] <= start + len) total += amounts[i];
        }
    }
}
