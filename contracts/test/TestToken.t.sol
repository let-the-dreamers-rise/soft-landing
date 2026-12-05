// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TestToken} from "../src/TestToken.sol";

contract TestTokenTest is Test {
    TestToken internal token;
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public {
        token = new TestToken("Test Bitcoin", "tBTC");
    }

    function test_Metadata() public view {
        assertEq(token.name(), "Test Bitcoin");
        assertEq(token.symbol(), "tBTC");
        assertEq(token.decimals(), 18);
        assertEq(token.owner(), address(this));
    }

    function test_MintByOwner() public {
        token.mint(alice, 100e18);
        assertEq(token.balanceOf(alice), 100e18);
        assertEq(token.totalSupply(), 100e18);
    }

    function test_RevertWhen_MintByNonOwner() public {
        vm.prank(alice);
        vm.expectRevert(TestToken.NotOwner.selector);
        token.mint(alice, 1e18);
    }

    function test_Transfer() public {
        token.mint(alice, 10e18);
        vm.prank(alice);
        assertTrue(token.transfer(bob, 4e18));
        assertEq(token.balanceOf(alice), 6e18);
        assertEq(token.balanceOf(bob), 4e18);
    }

    function test_TransferFromWithAllowance() public {
        token.mint(alice, 10e18);
        vm.prank(alice);
        token.approve(bob, 5e18);
        vm.prank(bob);
        assertTrue(token.transferFrom(alice, bob, 3e18));
        assertEq(token.balanceOf(bob), 3e18);
        assertEq(token.allowance(alice, bob), 2e18);
    }

    function test_InfiniteAllowanceNotDecremented() public {
        token.mint(alice, 10e18);
        vm.prank(alice);
        token.approve(bob, type(uint256).max);
        vm.prank(bob);
        token.transferFrom(alice, bob, 3e18);
        assertEq(token.allowance(alice, bob), type(uint256).max);
    }

    function test_RevertWhen_TransferExceedsBalance() public {
        token.mint(alice, 1e18);
        vm.prank(alice);
        vm.expectRevert(TestToken.InsufficientBalance.selector);
        token.transfer(bob, 2e18);
    }

    function test_RevertWhen_TransferFromExceedsAllowance() public {
        token.mint(alice, 10e18);
        vm.prank(alice);
        token.approve(bob, 1e18);
        vm.prank(bob);
        vm.expectRevert(TestToken.InsufficientAllowance.selector);
        token.transferFrom(alice, bob, 2e18);
    }

    function testFuzz_TransferConservesSupply(uint256 minted, uint256 sent) public {
        minted = bound(minted, 0, type(uint128).max);
        sent = bound(sent, 0, minted);
        token.mint(alice, minted);
        vm.prank(alice);
        token.transfer(bob, sent);
        assertEq(token.balanceOf(alice) + token.balanceOf(bob), token.totalSupply());
        assertEq(token.balanceOf(bob), sent);
    }
}
