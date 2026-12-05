// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TestToken} from "../src/TestToken.sol";

/// @title TestTokenTest
/// @notice Unit and fuzz tests for TestToken (Requirement 1.1: tBTC and tUSD for Lending_Pool loans).
contract TestTokenTest is Test {
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    TestToken internal token;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    function setUp() public {
        token = new TestToken("Test Bitcoin", "tBTC");
    }

    // ---------------------------------------------------------------------
    // Metadata
    // ---------------------------------------------------------------------

    function test_Metadata() public view {
        assertEq(token.name(), "Test Bitcoin");
        assertEq(token.symbol(), "tBTC");
        assertEq(token.decimals(), 18);
        assertEq(token.owner(), address(this));
        assertEq(token.totalSupply(), 0);
    }

    // ---------------------------------------------------------------------
    // Mint
    // ---------------------------------------------------------------------

    function test_OwnerMint() public {
        vm.expectEmit(true, true, false, true, address(token));
        emit Transfer(address(0), alice, 100e18);
        token.mint(alice, 100e18);

        assertEq(token.balanceOf(alice), 100e18);
        assertEq(token.totalSupply(), 100e18);
    }

    function test_RevertWhen_NonOwnerMints() public {
        vm.prank(alice);
        vm.expectRevert(TestToken.NotOwner.selector);
        token.mint(alice, 1e18);
    }

    function test_RevertWhen_MintToZeroAddress() public {
        vm.expectRevert(TestToken.ZeroAddress.selector);
        token.mint(address(0), 1e18);
    }

    // ---------------------------------------------------------------------
    // Transfer
    // ---------------------------------------------------------------------

    function test_Transfer() public {
        token.mint(alice, 100e18);

        vm.expectEmit(true, true, false, true, address(token));
        emit Transfer(alice, bob, 40e18);
        vm.prank(alice);
        assertTrue(token.transfer(bob, 40e18));

        assertEq(token.balanceOf(alice), 60e18);
        assertEq(token.balanceOf(bob), 40e18);
        assertEq(token.totalSupply(), 100e18);
    }

    function test_RevertWhen_TransferExceedsBalance() public {
        token.mint(alice, 10e18);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TestToken.InsufficientBalance.selector, alice, 10e18, 11e18));
        token.transfer(bob, 11e18);
    }

    function test_RevertWhen_TransferToZeroAddress() public {
        token.mint(alice, 10e18);

        vm.prank(alice);
        vm.expectRevert(TestToken.ZeroAddress.selector);
        token.transfer(address(0), 1e18);
    }

    // ---------------------------------------------------------------------
    // Approve and transferFrom
    // ---------------------------------------------------------------------

    function test_Approve() public {
        vm.expectEmit(true, true, false, true, address(token));
        emit Approval(alice, bob, 5e18);
        vm.prank(alice);
        assertTrue(token.approve(bob, 5e18));

        assertEq(token.allowance(alice, bob), 5e18);
    }

    function test_RevertWhen_ApproveZeroAddress() public {
        vm.prank(alice);
        vm.expectRevert(TestToken.ZeroAddress.selector);
        token.approve(address(0), 1e18);
    }

    function test_TransferFrom() public {
        token.mint(alice, 100e18);
        vm.prank(alice);
        token.approve(bob, 30e18);

        vm.expectEmit(true, true, false, true, address(token));
        emit Transfer(alice, carol, 20e18);
        vm.prank(bob);
        assertTrue(token.transferFrom(alice, carol, 20e18));

        assertEq(token.balanceOf(alice), 80e18);
        assertEq(token.balanceOf(carol), 20e18);
        assertEq(token.allowance(alice, bob), 10e18);
    }

    function test_InfiniteAllowanceIsNeverDecremented() public {
        token.mint(alice, 100e18);
        vm.prank(alice);
        token.approve(bob, type(uint256).max);

        vm.startPrank(bob);
        token.transferFrom(alice, carol, 60e18);
        token.transferFrom(alice, carol, 40e18);
        vm.stopPrank();

        assertEq(token.allowance(alice, bob), type(uint256).max);
        assertEq(token.balanceOf(carol), 100e18);
        assertEq(token.balanceOf(alice), 0);
    }

    function test_RevertWhen_TransferFromExceedsAllowance() public {
        token.mint(alice, 100e18);
        vm.prank(alice);
        token.approve(bob, 5e18);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TestToken.InsufficientAllowance.selector, bob, 5e18, 6e18));
        token.transferFrom(alice, carol, 6e18);
    }

    function test_RevertWhen_TransferFromExceedsBalance() public {
        token.mint(alice, 5e18);
        vm.prank(alice);
        token.approve(bob, type(uint256).max);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TestToken.InsufficientBalance.selector, alice, 5e18, 6e18));
        token.transferFrom(alice, carol, 6e18);
    }

    // ---------------------------------------------------------------------
    // Fuzz: supply conservation
    // ---------------------------------------------------------------------

    /// @notice totalSupply always equals the sum of all balances after any sequence of mints and transfers.
    /// @dev Each step is a mint (even op) or a transfer (odd op) among a fixed set of actors, so the sum of
    ///      their balances covers every account that can hold tokens.
    /// **Validates: Requirements 1.1**
    function testFuzz_TotalSupplyEqualsSumOfBalances(uint256[16] calldata ops, uint256[16] calldata amounts)
        public
    {
        address[4] memory actors = [alice, bob, carol, makeAddr("dave")];

        for (uint256 i = 0; i < ops.length; i++) {
            // Bit 0 picks the action; independent bit ranges pick the sender and the recipient.
            address from = actors[(ops[i] >> 1) % actors.length];
            address to = actors[(ops[i] >> 8) % actors.length];

            if (ops[i] & 1 == 0) {
                // Cap each mint so 16 mints cannot overflow totalSupply.
                token.mint(to, bound(amounts[i], 0, type(uint128).max));
            } else {
                uint256 amount = bound(amounts[i], 0, token.balanceOf(from));
                vm.prank(from);
                token.transfer(to, amount);
            }
        }

        uint256 sum;
        for (uint256 j = 0; j < actors.length; j++) {
            sum += token.balanceOf(actors[j]);
        }
        assertEq(token.totalSupply(), sum);
    }
}
