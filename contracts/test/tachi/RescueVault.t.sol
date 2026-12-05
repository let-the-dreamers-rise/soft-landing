// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {RescueVault} from "../../src/tachi/RescueVault.sol";
import {VaultToken} from "../../src/tachi/VaultToken.sol";

/// @title RescueVaultTest
/// @notice Unit, gas, and boundary tests for the Tachi RescueVault (Requirement 26.2, 26.3, 26.4, 26.6, 26.7).
contract RescueVaultTest is Test {
    /// @dev Tachi's per-transaction gas cap, deployment included.
    uint256 internal constant GAS_CAP = 1_000_000;

    uint256 internal constant PER_ACTION = 60e18;
    uint256 internal constant DAILY = 100e18;
    uint256 internal constant DEPOSIT = 1_000e18;
    uint8 internal constant BOTH_ACTIONS = 3;
    uint256 internal constant START = 1_800_000_000;

    VaultToken internal token;
    RescueVault internal vault;

    address internal borrower = makeAddr("borrower");
    address internal agent = makeAddr("agent");
    /// @dev Stands for the collateral escrow that backs the borrower's Hedera loan.
    address internal escrow = makeAddr("escrow");
    /// @dev Stands for a safer sub-vault.
    address internal safeVault = makeAddr("safeVault");
    address internal stranger = makeAddr("stranger");

    bytes32 internal constant REASON = keccak256("Mayday on Hedera loan 7: HF 1.04");

    struct Snap {
        uint256 vaultBal;
        uint256 tokenInVault;
        uint256 escrowBal;
        uint256 safeBal;
        uint256 strangerBal;
        uint256 agentBal;
        uint256 borrowerWallet;
        uint256 moved;
    }

    function setUp() public {
        vm.warp(START);
        token = new VaultToken();
        vault = new RescueVault(address(token));
        token.mint(borrower, DEPOSIT);
        vm.startPrank(borrower);
        token.approve(address(vault), type(uint256).max);
        vault.deposit(DEPOSIT);
        vault.setMandate(borrower, agent, BOTH_ACTIONS, PER_ACTION, DAILY, _dests(escrow, safeVault));
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------------------------------------------

    function _dests(address a, address b) internal pure returns (address[4] memory d) {
        d[0] = a;
        d[1] = b;
    }

    function _snap() internal view returns (Snap memory s) {
        s.vaultBal = vault.vaultBalance(borrower);
        s.tokenInVault = token.balanceOf(address(vault));
        s.escrowBal = token.balanceOf(escrow);
        s.safeBal = token.balanceOf(safeVault);
        s.strangerBal = token.balanceOf(stranger);
        s.agentBal = token.balanceOf(agent);
        s.borrowerWallet = token.balanceOf(borrower);
        s.moved = vault.movedInWindow(borrower);
    }

    function _assertUnchanged(Snap memory a) internal view {
        Snap memory b = _snap();
        assertEq(b.vaultBal, a.vaultBal, "vault balance changed");
        assertEq(b.tokenInVault, a.tokenInVault, "vault token balance changed");
        assertEq(b.escrowBal, a.escrowBal, "escrow changed");
        assertEq(b.safeBal, a.safeBal, "safe vault changed");
        assertEq(b.strangerBal, a.strangerBal, "stranger changed");
        assertEq(b.agentBal, a.agentBal, "agent changed");
        assertEq(b.borrowerWallet, a.borrowerWallet, "borrower wallet changed");
        assertEq(b.moved, a.moved, "window changed");
    }

    function _topUp(uint256 amount) internal returns (uint256) {
        vm.prank(agent);
        return vault.topUp(borrower, amount, escrow, REASON);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Mandate (26.3, 26.4)
    // ---------------------------------------------------------------------------------------------------------

    function test_SetMandate_StoresMandate() public view {
        RescueVault.Mandate memory m = vault.getMandate(borrower);
        assertEq(m.agent, agent);
        assertEq(m.allowedActions, BOTH_ACTIONS);
        assertEq(m.perActionLimit, PER_ACTION);
        assertEq(m.dailyLimit, DAILY);
        assertEq(m.allowedDestinations[0], escrow);
        assertEq(m.allowedDestinations[1], safeVault);
        assertEq(m.allowedDestinations[2], address(0));
        assertEq(vault.vaultBalance(borrower), DEPOSIT);
        assertEq(token.balanceOf(address(vault)), DEPOSIT);
    }

    function test_SetMandate_UpdateReplacesDestinationsAndEmits() public {
        address[4] memory one = _dests(safeVault, address(0));
        vm.expectEmit(true, true, false, true, address(vault));
        emit RescueVault.MandateSet(borrower, agent, 2, 10e18, 20e18, one);
        vm.prank(borrower);
        vault.setMandate(borrower, agent, 2, 10e18, 20e18, one);

        RescueVault.Mandate memory m = vault.getMandate(borrower);
        assertEq(m.allowedActions, 2);
        assertEq(m.perActionLimit, 10e18);
        assertEq(m.dailyLimit, 20e18);
        assertEq(m.allowedDestinations[0], safeVault);
        assertEq(m.allowedDestinations[1], address(0), "old destination cleared");

        // The old destination no longer works.
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.DestinationNotAllowed.selector, escrow));
        vault.rebalance(borrower, 1e18, escrow, REASON);
    }

    function test_RevertWhen_NonBorrowerSetsMandate() public {
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.NotBorrower.selector, agent));
        vault.setMandate(borrower, agent, BOTH_ACTIONS, type(uint192).max, type(uint192).max, _dests(agent, agent));

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.NotBorrower.selector, stranger));
        vault.setMandate(borrower, stranger, BOTH_ACTIONS, PER_ACTION, DAILY, _dests(stranger, escrow));

        RescueVault.Mandate memory m = vault.getMandate(borrower);
        assertEq(m.agent, agent);
        assertEq(m.dailyLimit, DAILY);
        assertEq(m.allowedDestinations[0], escrow);
    }

    function test_RevertWhen_MandateIsMalformed() public {
        vm.startPrank(borrower);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.InvalidDestination.selector, address(vault)));
        vault.setMandate(borrower, agent, BOTH_ACTIONS, PER_ACTION, DAILY, _dests(address(vault), escrow));

        uint256 tooBig = uint256(type(uint192).max) + 1;
        vm.expectRevert(
            abi.encodeWithSelector(RescueVault.DailyLimitTooLarge.selector, tooBig, uint256(type(uint192).max))
        );
        vault.setMandate(borrower, agent, BOTH_ACTIONS, PER_ACTION, tooBig, _dests(escrow, safeVault));
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------------------------------------------
    // Deposit and withdraw
    // ---------------------------------------------------------------------------------------------------------

    function test_DepositAndWithdraw() public {
        vm.expectEmit(true, false, false, true, address(vault));
        emit RescueVault.Withdrawn(borrower, 300e18);
        vm.prank(borrower);
        vault.withdraw(300e18);
        assertEq(vault.vaultBalance(borrower), 700e18);
        assertEq(token.balanceOf(borrower), 300e18);

        vm.expectEmit(true, false, false, true, address(vault));
        emit RescueVault.Deposited(borrower, 100e18);
        vm.prank(borrower);
        vault.deposit(100e18);
        assertEq(vault.vaultBalance(borrower), 800e18);
        assertEq(token.balanceOf(address(vault)), 800e18);
    }

    function test_RevertWhen_AgentWithdrawsBorrowerFunds() public {
        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.InsufficientVaultBalance.selector, 0, 1e18));
        vault.withdraw(1e18);
        _assertUnchanged(before);
    }

    // ---------------------------------------------------------------------------------------------------------
    // In-mandate actions execute (26.6)
    // ---------------------------------------------------------------------------------------------------------

    function test_TopUp_InMandateExecutes() public {
        vm.expectEmit(true, true, true, true, address(vault));
        emit RescueVault.ActionExecuted(borrower, 0, 40e18, escrow, 40e18, REASON);
        uint256 moved = _topUp(40e18);

        assertEq(moved, 40e18);
        assertEq(vault.vaultBalance(borrower), DEPOSIT - 40e18);
        assertEq(token.balanceOf(escrow), 40e18);
        assertEq(token.balanceOf(address(vault)), DEPOSIT - 40e18);
        assertEq(vault.movedInWindow(borrower), 40e18);
    }

    function test_Rebalance_InMandateExecutesAndAccumulates() public {
        _topUp(40e18);
        vm.warp(START + 1 hours);

        vm.expectEmit(true, true, true, true, address(vault));
        emit RescueVault.ActionExecuted(borrower, 1, 60e18, safeVault, 100e18, REASON);
        vm.prank(agent);
        uint256 moved = vault.rebalance(borrower, 60e18, safeVault, REASON);

        assertEq(moved, 100e18);
        assertEq(vault.vaultBalance(borrower), DEPOSIT - 100e18);
        assertEq(token.balanceOf(safeVault), 60e18);
        assertEq(vault.movedInWindow(borrower), DAILY);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Out-of-mandate actions revert, balances unchanged (26.7)
    // ---------------------------------------------------------------------------------------------------------

    function test_RevertWhen_CallerIsNotAgent() public {
        Snap memory before = _snap();
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.NotAgent.selector, stranger));
        vault.topUp(borrower, 1e18, escrow, REASON);

        // The borrower is not their own agent unless the mandate says so.
        vm.prank(borrower);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.NotAgent.selector, borrower));
        vault.rebalance(borrower, 1e18, safeVault, REASON);
        _assertUnchanged(before);
    }

    function test_RevertWhen_AgentDisabled() public {
        vm.prank(borrower);
        vault.setMandate(borrower, address(0), BOTH_ACTIONS, PER_ACTION, DAILY, _dests(escrow, safeVault));
        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.NotAgent.selector, agent));
        vault.topUp(borrower, 1e18, escrow, REASON);
        _assertUnchanged(before);
    }

    function test_RevertWhen_ActionTypeNotAllowed() public {
        vm.prank(borrower);
        vault.setMandate(borrower, agent, 1, PER_ACTION, DAILY, _dests(escrow, safeVault)); // top_up only
        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.ActionNotAllowed.selector, uint8(1)));
        vault.rebalance(borrower, 1e18, safeVault, REASON);

        vm.prank(borrower);
        vault.setMandate(borrower, agent, 2, PER_ACTION, DAILY, _dests(escrow, safeVault)); // rebalance only
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.ActionNotAllowed.selector, uint8(0)));
        vault.topUp(borrower, 1e18, escrow, REASON);
        _assertUnchanged(before);
    }

    function test_RevertWhen_OverPerActionLimit() public {
        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(RescueVault.ExceedsPerActionLimit.selector, PER_ACTION + 1, PER_ACTION)
        );
        vault.topUp(borrower, PER_ACTION + 1, escrow, REASON);
        _assertUnchanged(before);
    }

    function test_RevertWhen_OverDailyLimit() public {
        _topUp(60e18);
        vm.warp(START + 12 hours);
        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.ExceedsDailyLimit.selector, 60e18, 41e18, DAILY));
        vault.rebalance(borrower, 41e18, safeVault, REASON);
        _assertUnchanged(before);
    }

    function test_RevertWhen_DestinationNotAllowed() public {
        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.DestinationNotAllowed.selector, agent));
        vault.topUp(borrower, 1e18, agent, REASON);

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.DestinationNotAllowed.selector, stranger));
        vault.rebalance(borrower, 1e18, stranger, REASON);

        // Unused mandate entries are address(0); that never counts as an allowed destination.
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.DestinationNotAllowed.selector, address(0)));
        vault.topUp(borrower, 1e18, address(0), REASON);
        _assertUnchanged(before);
    }

    function test_RevertWhen_OverVaultBalance() public {
        vm.prank(borrower);
        vault.withdraw(DEPOSIT - 10e18);
        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.InsufficientVaultBalance.selector, 10e18, 20e18));
        vault.topUp(borrower, 20e18, escrow, REASON);
        _assertUnchanged(before);
    }

    function test_RevertWhen_ZeroAmount() public {
        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(RescueVault.ZeroAmount.selector);
        vault.topUp(borrower, 0, escrow, REASON);
        _assertUnchanged(before);
    }

    function test_RevertWhen_TooManyActionsInWindow() public {
        for (uint256 i; i < 8; ++i) {
            vm.warp(START + i * 1 hours);
            _topUp(1e18);
        }
        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(RescueVault.TooManyActionsInWindow.selector);
        vault.topUp(borrower, 1e18, escrow, REASON);
        _assertUnchanged(before);

        // The first entry leaves the window at START + 24h; its ring slot is then free again.
        vm.warp(START + 24 hours);
        assertEq(_topUp(1e18), 8e18);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Sliding window boundary (26.7, 26.8)
    // ---------------------------------------------------------------------------------------------------------

    /// @notice Moves the full limit L across two actions, the second one second before t + 24h. Any further move
    ///         reverts until the first move leaves the window, and then only the freed amount may move. A fixed
    ///         window that reset at t + 24h would have allowed a fresh L there (1.5 L in one 24-hour period).
    function test_SlidingWindowBoundary() public {
        uint256 t = block.timestamp;
        _topUp(50e18);

        vm.warp(t + 24 hours - 1);
        vm.prank(agent);
        assertEq(vault.rebalance(borrower, 50e18, safeVault, REASON), DAILY);

        Snap memory before = _snap();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.ExceedsDailyLimit.selector, DAILY, 1, DAILY));
        vault.topUp(borrower, 1, escrow, REASON);
        _assertUnchanged(before);

        // At t + 24h the first 50 leaves the window. The second 50 still counts, so only 50 is free.
        vm.warp(t + 24 hours);
        assertEq(vault.movedInWindow(borrower), 50e18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.ExceedsDailyLimit.selector, 50e18, 50e18 + 1, DAILY));
        vault.topUp(borrower, 50e18 + 1, escrow, REASON);
        assertEq(_topUp(50e18), DAILY);

        // Still full one second before the move at t + 24h - 1 expires.
        vm.warp(t + 48 hours - 2);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RescueVault.ExceedsDailyLimit.selector, DAILY, 1, DAILY));
        vault.topUp(borrower, 1, escrow, REASON);

        vm.warp(t + 48 hours - 1);
        assertEq(vault.movedInWindow(borrower), 50e18);
        assertEq(_topUp(50e18), DAILY);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Gas: every transaction, deployment included, under Tachi's 1,000,000 cap (26.2)
    // ---------------------------------------------------------------------------------------------------------

    /// @dev Upper bound on a transaction's gas: gas measured around the call or `new` (which already includes
    ///      cold account and storage access, CREATE's 32,000, the initcode word cost, and the 200 gas per byte code
    ///      deposit), plus the 21,000 base cost, plus the calldata cost (4 gas per zero byte, 16 per non-zero byte).
    function _txGas(uint256 execGas, bytes memory data) internal pure returns (uint256) {
        uint256 cost = execGas + 21_000;
        for (uint256 i; i < data.length; ++i) {
            cost += data[i] == 0 ? 4 : 16;
        }
        return cost;
    }

    function _check(string memory label, uint256 total) internal {
        emit log_named_uint(label, total);
        assertLt(total, GAS_CAP, label);
    }

    /// @dev Calls `target` as `caller` with cold storage on the vault and the token, measures the gas, and checks
    ///      the transaction bound.
    function _measure(string memory label, address caller, address target, bytes memory data) internal {
        vm.cool(address(vault));
        vm.cool(address(token));
        vm.prank(caller);
        uint256 g = gasleft();
        (bool ok,) = target.call(data);
        uint256 used = g - gasleft();
        assertTrue(ok, label);
        _check(label, _txGas(used, data));
    }

    function test_Gas_Deployment() public {
        uint256 g = gasleft();
        VaultToken t = new VaultToken();
        uint256 used = g - gasleft();
        _check("deploy VaultToken", _txGas(used, type(VaultToken).creationCode));

        g = gasleft();
        new RescueVault(address(t));
        used = g - gasleft();
        _check("deploy RescueVault", _txGas(used, abi.encodePacked(type(RescueVault).creationCode, abi.encode(t))));
    }

    function _fourDests(string memory tag) internal returns (address[4] memory d) {
        for (uint256 i; i < 4; ++i) d[i] = makeAddr(string.concat(tag, vm.toString(i)));
    }

    /// @dev Worst case for an action: 4 destinations with the target last, 7 earlier moves still in the window
    ///      (8 ring reads, all counted), a first write to the 8th ring slot, and a first credit to the destination.
    function _prepareWorstCase(address b, address[4] memory d) internal {
        token.mint(b, DEPOSIT);
        vm.startPrank(b);
        token.approve(address(vault), type(uint256).max);
        vault.deposit(DEPOSIT);
        vault.setMandate(b, agent, BOTH_ACTIONS, PER_ACTION, DAILY, d);
        vm.stopPrank();
        uint256 t = block.timestamp;
        for (uint256 i; i < 7; ++i) {
            vm.warp(t + i * 1 hours);
            vm.prank(agent);
            vault.topUp(b, 1e18, d[0], REASON);
        }
        vm.warp(t + 7 hours);
    }

    function test_Gas_EveryFunctionWorstCase() public {
        token = new VaultToken();
        vault = new RescueVault(address(token));
        address b = makeAddr("gasBorrower");
        address v = address(vault);
        address tk = address(token);

        // VaultToken
        _measure("VaultToken.mint (first mint)", address(this), tk, abi.encodeCall(VaultToken.mint, (b, DEPOSIT)));
        _measure("VaultToken.approve", b, tk, abi.encodeCall(VaultToken.approve, (stranger, 5e18)));
        _measure("VaultToken.transfer", b, tk, abi.encodeCall(VaultToken.transfer, (agent, 1e18)));
        _measure(
            "VaultToken.transferFrom", stranger, tk, abi.encodeCall(VaultToken.transferFrom, (b, escrow, 1e18))
        );
        _measure("VaultToken.approve (vault, max)", b, tk, abi.encodeCall(VaultToken.approve, (v, type(uint256).max)));

        // RescueVault borrower functions
        _measure("RescueVault.deposit (first)", b, v, abi.encodeCall(RescueVault.deposit, (500e18)));
        address[4] memory d = _fourDests("gasDest");
        _measure(
            "RescueVault.setMandate (new, 4 dests)",
            b,
            v,
            abi.encodeCall(RescueVault.setMandate, (b, agent, BOTH_ACTIONS, PER_ACTION, DAILY, d))
        );
        _measure(
            "RescueVault.setMandate (update, 4 dests)",
            b,
            v,
            abi.encodeCall(RescueVault.setMandate, (b, agent, BOTH_ACTIONS, PER_ACTION, DAILY, _fourDests("gasNew")))
        );
        _measure("RescueVault.withdraw", b, v, abi.encodeCall(RescueVault.withdraw, (100e18)));

        // RescueVault agent functions, worst case
        address bt = makeAddr("gasTopUp");
        address[4] memory dt = _fourDests("topUpDest");
        _prepareWorstCase(bt, dt);
        _measure(
            "RescueVault.topUp (worst case)",
            agent,
            v,
            abi.encodeCall(RescueVault.topUp, (bt, 1e18, dt[3], REASON))
        );

        address br = makeAddr("gasRebalance");
        address[4] memory dr = _fourDests("rebalanceDest");
        _prepareWorstCase(br, dr);
        _measure(
            "RescueVault.rebalance (worst case)",
            agent,
            v,
            abi.encodeCall(RescueVault.rebalance, (br, 1e18, dr[3], REASON))
        );

        // A rejected action also fits (agent pays for it on Tachi).
        vm.cool(v);
        vm.cool(tk);
        bytes memory bad = abi.encodeCall(RescueVault.topUp, (bt, PER_ACTION + 1, dt[3], REASON));
        vm.prank(agent);
        uint256 g = gasleft();
        (bool ok,) = v.call(bad);
        uint256 used = g - gasleft();
        assertFalse(ok);
        _check("RescueVault.topUp (rejected)", _txGas(used, bad));
    }
}

/// @title RescueVaultHandler
/// @notice Drives random sequences of actions, deposits, withdrawals, and time jumps for the invariant test, and
///         keeps an independent log of every executed move.
contract RescueVaultHandler is Test {
    uint256 internal constant WINDOW = 24 hours;

    VaultToken public token;
    RescueVault public vault;

    address public agent = makeAddr("agent");
    address public escrow = makeAddr("escrow");
    address public safeVault = makeAddr("safeVault");
    address public stranger = makeAddr("stranger");
    address[2] public borrowers;
    uint256[2] public dailyLimits = [uint256(100e18), uint256(70e18)];
    uint256[2] public perActionLimits = [uint256(60e18), uint256(70e18)];

    uint256 public ghostDeposited;
    uint256 public ghostWithdrawn;
    uint256 public ghostTransferredOut;
    uint256 public ghostRejectedThatChangedState;
    uint256 public ghostExecuted;
    uint256 public ghostRejected;

    mapping(uint256 idx => uint256[] times) internal _moveTimes;
    mapping(uint256 idx => uint256[] amounts) internal _moveAmounts;

    constructor() {
        vm.warp(1_800_000_000);
        token = new VaultToken();
        vault = new RescueVault(address(token));
        borrowers[0] = makeAddr("borrowerA");
        borrowers[1] = makeAddr("borrowerB");
        address[4] memory d;
        d[0] = escrow;
        d[1] = safeVault;
        for (uint256 i; i < 2; ++i) {
            address b = borrowers[i];
            token.mint(b, 400e18);
            vm.startPrank(b);
            token.approve(address(vault), type(uint256).max);
            vault.deposit(400e18);
            vault.setMandate(b, agent, 3, perActionLimits[i], dailyLimits[i], d);
            vm.stopPrank();
            ghostDeposited += 400e18;
        }
    }

    /// @notice A top_up or rebalance with a random borrower, amount, destination, caller, and time jump.
    function act(uint256 seed, uint256 amount, uint256 dt, bool rebal) external {
        vm.warp(block.timestamp + bound(dt, 0, 30 hours));
        Pick memory p = _pick(seed, amount, rebal);
        bytes32 before = _stateHash(p.borrower, p.dest);
        (bool ok, uint256 moved) = _callAction(p);
        if (ok) {
            _moveTimes[p.idx].push(block.timestamp);
            _moveAmounts[p.idx].push(p.amount);
            ghostTransferredOut += p.amount;
            ghostExecuted++;
            assertLe(moved, dailyLimits[p.idx]);
        } else {
            ghostRejected++;
            if (_stateHash(p.borrower, p.dest) != before) ghostRejectedThatChangedState++;
        }
    }

    struct Pick {
        uint256 idx;
        address borrower;
        address dest;
        address caller;
        uint256 amount;
        bool rebal;
        bytes32 reason;
    }

    /// @dev Mostly valid callers and destinations, sometimes a stranger, so both paths get exercised.
    function _pick(uint256 seed, uint256 amount, bool rebal) internal view returns (Pick memory p) {
        p.idx = seed % 2;
        p.borrower = borrowers[p.idx];
        p.amount = bound(amount, 0, 80e18);
        uint256 d = (seed >> 8) % 5;
        p.dest = d < 2 ? escrow : (d < 4 ? safeVault : stranger);
        p.caller = (seed >> 16) % 8 == 0 ? stranger : agent;
        p.rebal = rebal;
        p.reason = bytes32(seed);
    }

    function _callAction(Pick memory p) internal returns (bool ok, uint256 moved) {
        function(address, uint256, address, bytes32) external returns (uint256) f =
            p.rebal ? vault.rebalance : vault.topUp;
        vm.prank(p.caller);
        try f(p.borrower, p.amount, p.dest, p.reason) returns (uint256 m) {
            return (true, m);
        } catch {
            return (false, 0);
        }
    }

    /// @dev Every balance a rejected action could touch, hashed.
    function _stateHash(address b, address dest) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                vault.vaultBalance(b),
                token.balanceOf(address(vault)),
                token.balanceOf(dest),
                token.balanceOf(escrow),
                token.balanceOf(safeVault),
                vault.movedInWindow(b)
            )
        );
    }

    /// @notice The borrower adds collateral.
    function deposit(uint256 seed, uint256 amount) external {
        address b = borrowers[seed % 2];
        amount = bound(amount, 1, 200e18);
        token.mint(b, amount);
        vm.prank(b);
        vault.deposit(amount);
        ghostDeposited += amount;
    }

    /// @notice The borrower takes collateral back.
    function withdraw(uint256 seed, uint256 amount) external {
        address b = borrowers[seed % 2];
        uint256 bal = vault.vaultBalance(b);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(b);
        vault.withdraw(amount);
        ghostWithdrawn += amount;
    }

    /// @notice Time passes with no action.
    function warp(uint256 dt) external {
        vm.warp(block.timestamp + bound(dt, 0, 48 hours));
    }

    /// @notice Largest total moved inside any 24-hour interval [s, s + WINDOW) for borrower `idx`, from the log.
    /// @dev The log is in time order, so a two-pointer sweep over window starts at each move is exact.
    function maxWindowSum(uint256 idx) external view returns (uint256 best) {
        uint256[] storage t = _moveTimes[idx];
        uint256[] storage a = _moveAmounts[idx];
        uint256 n = t.length;
        uint256 j;
        uint256 sum;
        for (uint256 i; i < n; ++i) {
            while (j < n && t[j] < t[i] + WINDOW) {
                sum += a[j];
                ++j;
            }
            if (sum > best) best = sum;
            sum -= a[i];
        }
    }
}

/// @title RescueVaultInvariantTest
/// @notice Requirement 26.8. For all random action sequences and times: the amount moved in any 24-hour period is at
///         or below the daily limit, vault balances plus amounts transferred out equal deposits minus withdrawals,
///         and a rejected action never changes a balance.
contract RescueVaultInvariantTest is Test {
    RescueVaultHandler internal handler;

    function setUp() public {
        handler = new RescueVaultHandler();
        bytes4[] memory selectors = new bytes4[](4);
        selectors[0] = RescueVaultHandler.act.selector;
        selectors[1] = RescueVaultHandler.deposit.selector;
        selectors[2] = RescueVaultHandler.withdraw.selector;
        selectors[3] = RescueVaultHandler.warp.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 64
    function invariant_AnyWindowAtOrBelowDailyLimit() public view {
        for (uint256 i; i < 2; ++i) {
            assertLe(handler.maxWindowSum(i), handler.dailyLimits(i), "24h window over limit");
        }
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 64
    function invariant_BalanceConservation() public view {
        RescueVault vault = handler.vault();
        uint256 held = vault.vaultBalance(handler.borrowers(0)) + vault.vaultBalance(handler.borrowers(1));
        assertEq(
            held + handler.ghostTransferredOut(),
            handler.ghostDeposited() - handler.ghostWithdrawn(),
            "vault balances + transferred out != deposited - withdrawn"
        );
        assertEq(handler.token().balanceOf(address(vault)), held, "token held != sum of vault balances");
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 64
    function invariant_RejectedActionsChangeNothing() public view {
        assertEq(handler.ghostRejectedThatChangedState(), 0);
    }
}
