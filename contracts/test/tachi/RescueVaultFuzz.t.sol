// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {RescueVault} from "../../src/tachi/RescueVault.sol";
import {VaultToken} from "../../src/tachi/VaultToken.sol";

/// @title RescueVaultFuzzTest
/// @notice Stateless fuzz tests for task 16.2 (Requirement 26.7, 26.8). Each run replays a random sequence of
///         agent actions and time gaps against a reference model of the sliding 24-hour window: an action
///         executes exactly when the model says it is in mandate, a rejected action leaves every balance
///         unchanged, no 24-hour interval ever moves more than the daily limit, and tokens are conserved.
contract RescueVaultFuzzTest is Test {
    uint256 internal constant PER_ACTION = 60e18;
    uint256 internal constant DAILY = 100e18;
    uint256 internal constant DEPOSIT = 500e18;
    uint256 internal constant WINDOW = 24 hours;

    VaultToken internal token;
    RescueVault internal vault;
    address internal borrower = makeAddr("borrower");
    address internal agent = makeAddr("agent");
    address internal escrow = makeAddr("escrow");
    address internal safeVault = makeAddr("safeVault");
    address internal outsider = makeAddr("outsider");

    // Reference model: every executed move.
    uint256[] internal moveTimes;
    uint256[] internal moveAmounts;

    function setUp() public {
        vm.warp(1_800_000_000);
        token = new VaultToken();
        vault = new RescueVault(address(token));
        token.mint(borrower, DEPOSIT);
        address[4] memory d;
        d[0] = escrow;
        d[1] = safeVault;
        vm.startPrank(borrower);
        token.approve(address(vault), type(uint256).max);
        vault.deposit(DEPOSIT);
        vault.setMandate(borrower, agent, 3, PER_ACTION, DAILY, d);
        vm.stopPrank();
    }

    function _modelWindow(uint256 nowTs) internal view returns (uint256 sum, uint256 live) {
        for (uint256 i; i < moveTimes.length; ++i) {
            if (nowTs - moveTimes[i] < WINDOW) {
                sum += moveAmounts[i];
                ++live;
            }
        }
    }

    function _outTotal() internal view returns (uint256) {
        return token.balanceOf(escrow) + token.balanceOf(safeVault);
    }

    /// @dev Random sequences of up to 24 actions: amounts up to 1.5x the per-action limit, gaps up to 30 hours,
    ///      random action type, and sometimes a forbidden destination or caller.
    function testFuzz_SequenceMatchesModel(uint256 seed) public {
        uint256 steps = 8 + (seed % 17);
        for (uint256 s; s < steps; ++s) {
            _step(uint256(keccak256(abi.encode(seed, s))));
        }
        // Any 24-hour interval: check the window ending at every executed move.
        for (uint256 i; i < moveTimes.length; ++i) {
            uint256 sum;
            for (uint256 j; j < moveTimes.length; ++j) {
                if (moveTimes[j] <= moveTimes[i] && moveTimes[i] - moveTimes[j] < WINDOW) sum += moveAmounts[j];
            }
            assertLe(sum, DAILY, "a 24-hour interval moved more than the daily limit");
        }
    }

    /// @dev One random action, checked against the model.
    function _step(uint256 r) internal {
        vm.warp(block.timestamp + (r % 30 hours));
        uint256 amount = (r >> 32) % (PER_ACTION * 3 / 2) + 1;
        bool rebalance = (r >> 96) & 1 == 1;
        uint256 kind = (r >> 100) % 10; // 0: bad destination, 1: bad caller, else normal
        bool ok = kind > 1 && _modelAllows(amount);

        uint256 vaultBefore = vault.vaultBalance(borrower);
        uint256 outBefore = _outTotal();
        uint256 outsiderBefore = token.balanceOf(outsider);

        bool success = _act(r, amount, rebalance, kind);

        assertEq(success, ok, "vault and model disagree on whether the action is in mandate");
        if (ok) {
            moveTimes.push(block.timestamp);
            moveAmounts.push(amount);
            assertEq(vault.vaultBalance(borrower), vaultBefore - amount);
            assertEq(_outTotal(), outBefore + amount);
        } else {
            assertEq(vault.vaultBalance(borrower), vaultBefore, "rejected action changed the vault balance");
            assertEq(_outTotal(), outBefore, "rejected action moved tokens");
            assertEq(token.balanceOf(outsider), outsiderBefore, "rejected action paid an outsider");
        }
        (uint256 modelNow,) = _modelWindow(block.timestamp);
        assertEq(vault.movedInWindow(borrower), modelNow, "window sum differs from model");
        // Conservation: vault balance plus everything sent out equals the deposit.
        assertEq(vault.vaultBalance(borrower) + _outTotal(), DEPOSIT, "tokens not conserved");
        assertEq(token.balanceOf(address(vault)), vault.vaultBalance(borrower));
    }

    function _modelAllows(uint256 amount) internal view returns (bool) {
        (uint256 inWindow, uint256 live) = _modelWindow(block.timestamp);
        return amount <= PER_ACTION && amount <= vault.vaultBalance(borrower) && inWindow + amount <= DAILY && live < 8;
    }

    function _act(uint256 r, uint256 amount, bool rebalance, uint256 kind) internal returns (bool success) {
        address dest = kind == 0 ? outsider : (rebalance ? safeVault : escrow);
        vm.prank(kind == 1 ? outsider : agent);
        bytes memory data = rebalance
            ? abi.encodeCall(RescueVault.rebalance, (borrower, amount, dest, bytes32(r)))
            : abi.encodeCall(RescueVault.topUp, (borrower, amount, dest, bytes32(r)));
        (success,) = address(vault).call(data);
    }

    /// @dev Fuzzed amount at the daily limit edge: the exact remainder executes, one wei more reverts.
    function testFuzz_DailyLimitEdge(uint256 first) public {
        // DAILY - first < PER_ACTION, so the daily limit (not the per-action limit) is the guard that binds.
        first = bound(first, DAILY - PER_ACTION + 1, PER_ACTION);
        vm.prank(agent);
        vault.topUp(borrower, first, escrow, bytes32(0));
        uint256 rest = DAILY - first;
        uint256 before = vault.vaultBalance(borrower);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.ExceedsDailyLimit.selector, first, rest + 1, DAILY));
        vault.topUp(borrower, rest + 1, escrow, bytes32(0));
        assertEq(vault.vaultBalance(borrower), before);
        vm.prank(agent);
        vault.topUp(borrower, rest, escrow, bytes32(0));
        assertEq(vault.movedInWindow(borrower), DAILY);
    }
}
