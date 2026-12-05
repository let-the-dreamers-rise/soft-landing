// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev The two ERC-20 calls the vault makes. VaultToken implements both.
interface IVaultToken {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title RescueVault
/// @notice Guarded agentic DeFi on Tachi Bitcoin Signet (chain id 1413695561). Each borrower parks Vault_Collateral
///         (VaultToken, "Test tBTC on Tachi Signet") here and writes a Vault_Mandate: which agent may act, which
///         actions it may take, how much it may move per action and per 24 hours, and the only addresses the
///         money may go to. The agent can then top up or rebalance the borrower's position on its own, but every
///         action passes seven guards in this contract first. An action that breaks any guard reverts with an error
///         that names the broken limit, and the revert leaves every balance unchanged. The agent can never move
///         more, faster, or anywhere else than the borrower allowed.
/// @dev Tachi rules this contract is built for: Cancun EVM, at most 1,000,000 gas per transaction including
///      deployment, no native value transfers inside contracts (so only ERC-20 balances move). Every loop is
///      bounded (at most 4 destinations, 8 ring entries), so every function has a fixed worst-case gas cost. The
///      layout (fixed-size destination array, one packed word per ring entry) keeps the bytecode small. Build with
///      the optimizer on (foundry.toml: optimizer = true, 200 runs): the deploy then measures about 935,000 gas
///      in test_Gas_Deployment. Without the optimizer it is about 1,720,000 and does not fit.
///
///      The 24-hour limit is a sliding window, not a calendar day. A fixed window that resets at a boundary would let
///      the agent move the full limit just before the reset and the full limit again just after it: twice the limit
///      inside one 24-hour period. Here, a move made at time `t` counts against the limit until `t + 24 hours`.
///      Each new action is checked against every move in the 24 hours before it, so the total moved inside ANY
///      24-hour interval is at most `dailyLimit`: take the last move inside the interval; every other move inside
///      it happened less than 24 hours before that move, so that move's check already counted all of them.
///
///      Recent moves are kept in a ring of 8 entries per borrower, always overwriting the oldest. If the oldest
///      entry is still inside the window, all 8 are, and a 9th move is rejected with TooManyActionsInWindow. The
///      ring therefore never forgets a move that still counts.
///
///      The link between this vault and the Soft Landing Lending_Pool on Hedera testnet is made off-chain by the
///      Vault_Agent: the escrow destination stands for collateral sent to the Hedera loan.
contract RescueVault {
    /// @notice A borrower's rules for their agent.
    /// @param agent The only account allowed to call topUp and rebalance for this borrower. Zero disables the agent.
    /// @param allowedActions Bit mask of allowed action types: bit 0 is top_up, bit 1 is rebalance.
    /// @param perActionLimit Most Vault_Collateral one action may move.
    /// @param dailyLimit Most Vault_Collateral all actions together may move in any 24-hour period.
    /// @param allowedDestinations The only addresses actions may send Vault_Collateral to. Up to 4; address(0)
    ///        marks an unused entry and never matches.
    struct Mandate {
        address agent;
        uint8 allowedActions;
        uint256 perActionLimit;
        uint256 dailyLimit;
        address[4] allowedDestinations;
    }

    /// @dev Action type of topUp: send collateral to the escrow that backs the Hedera loan.
    uint8 internal constant TOP_UP = 0;
    /// @dev Action type of rebalance: send collateral to a safer sub-vault.
    uint8 internal constant REBALANCE = 1;
    /// @dev Length of the sliding window for dailyLimit.
    uint256 internal constant WINDOW = 24 hours;
    /// @dev Most actions per borrower inside one window (ring size).
    uint256 internal constant RING = 8;

    // ------------------------------------------------------------------------------------------------------------
    // Errors: each one names the limit that was broken
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Guard 1 (caller): only the borrower's mandated agent may act.
    error NotAgent(address caller);
    /// @notice Guard 2 (action type): the mandate does not allow this action type (0 top_up, 1 rebalance).
    error ActionNotAllowed(uint8 actionType);
    /// @notice Guard 3 (destination): the destination is not on the mandate's list.
    error DestinationNotAllowed(address destination);
    /// @notice Guard 4 (amount): actions and deposits must move a positive amount.
    error ZeroAmount();
    /// @notice Guard 5 (per-action limit): the amount is above the mandate's per-action limit.
    error ExceedsPerActionLimit(uint256 amount, uint256 limit);
    /// @notice Guard 6 (vault balance): the borrower's vault balance is below the amount.
    error InsufficientVaultBalance(uint256 balance, uint256 amount);
    /// @notice Guard 7a (24-hour limit): moves in the last 24 hours plus this amount would pass the daily limit.
    error ExceedsDailyLimit(uint256 movedInWindow, uint256 amount, uint256 limit);
    /// @notice Guard 7b (24-hour action count): all 8 ring entries are still inside the window.
    error TooManyActionsInWindow();
    /// @notice Only the borrower may set or update their own mandate.
    error NotBorrower(address caller);
    /// @notice A mandate destination may not be this vault (the money would be stranded).
    error InvalidDestination(address destination);
    /// @notice dailyLimit must fit the ring's 192-bit amount field.
    error DailyLimitTooLarge(uint256 dailyLimit, uint256 max);
    /// @notice The token returned false from a transfer.
    error TransferFailed();

    // ------------------------------------------------------------------------------------------------------------
    // Events
    // ------------------------------------------------------------------------------------------------------------

    /// @notice The borrower set or updated their mandate.
    event MandateSet(
        address indexed borrower,
        address indexed agent,
        uint8 allowedActions,
        uint256 perActionLimit,
        uint256 dailyLimit,
        address[4] allowedDestinations
    );

    /// @notice The borrower added Vault_Collateral to their vault balance.
    event Deposited(address indexed borrower, uint256 amount);

    /// @notice The borrower took Vault_Collateral back from their vault balance.
    event Withdrawn(address indexed borrower, uint256 amount);

    /// @notice The agent executed an in-mandate action.
    /// @param actionType 0 top_up, 1 rebalance.
    /// @param movedInWindow Total moved for this borrower in the 24 hours up to and including this action.
    /// @param reasonHash Hash of the agent's reason, as posted to the Decision_Topic.
    event ActionExecuted(
        address indexed borrower,
        uint8 indexed actionType,
        uint256 amount,
        address indexed destination,
        uint256 movedInWindow,
        bytes32 reasonHash
    );

    // ------------------------------------------------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------------------------------------------------

    /// @notice The Vault_Collateral token.
    IVaultToken public immutable token;

    /// @notice Each borrower's Vault_Collateral held by this vault.
    mapping(address borrower => uint256 amount) public vaultBalance;

    mapping(address borrower => Mandate) private _mandates;

    /// @dev Ring of recent moves per borrower. Each word is `timestamp << 192 | amount`; zero means empty.
    mapping(address borrower => uint256[8]) private _moves;

    /// @dev Index of the oldest ring entry, which the next move overwrites.
    mapping(address borrower => uint256 slot) private _nextSlot;

    /// @param token_ The Vault_Collateral token (VaultToken on Tachi Signet).
    constructor(address token_) {
        token = IVaultToken(token_);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Borrower functions
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Moves `amount` Vault_Collateral from the caller into the caller's vault balance.
    /// @dev The caller must approve this vault on the token first.
    function deposit(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        vaultBalance[msg.sender] += amount;
        emit Deposited(msg.sender, amount);
        if (!token.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
    }

    /// @notice Sends `amount` of the caller's vault balance back to the caller. No mandate limit applies: the
    ///         borrower always keeps full control of their own collateral.
    function withdraw(uint256 amount) external {
        uint256 balance = vaultBalance[msg.sender];
        if (amount > balance) revert InsufficientVaultBalance(balance, amount);
        unchecked {
            vaultBalance[msg.sender] = balance - amount;
        }
        emit Withdrawn(msg.sender, amount);
        _send(msg.sender, amount);
    }

    /// @notice Sets or replaces `borrower`'s mandate. Only `borrower` may call this.
    /// @dev Moves already made stay in the ring, so a mandate update never resets the 24-hour window.
    /// @param borrower Must equal the caller.
    /// @param agent The account allowed to act. Pass address(0) to disable the agent.
    /// @param allowedActions Bit 0 allows topUp, bit 1 allows rebalance.
    /// @param perActionLimit Most one action may move.
    /// @param dailyLimit Most all actions may move in any 24-hour period.
    /// @param allowedDestinations Where actions may send collateral. Fill unused entries with address(0). This
    ///        vault itself is rejected.
    function setMandate(
        address borrower,
        address agent,
        uint8 allowedActions,
        uint256 perActionLimit,
        uint256 dailyLimit,
        address[4] calldata allowedDestinations
    ) external {
        if (msg.sender != borrower) revert NotBorrower(msg.sender);
        if (dailyLimit > type(uint192).max) revert DailyLimitTooLarge(dailyLimit, type(uint192).max);

        Mandate storage m = _mandates[borrower];
        m.agent = agent;
        m.allowedActions = allowedActions;
        m.perActionLimit = perActionLimit;
        m.dailyLimit = dailyLimit;
        for (uint256 i; i < 4; ++i) {
            address dest = allowedDestinations[i];
            if (dest == address(this)) revert InvalidDestination(dest);
            m.allowedDestinations[i] = dest;
        }
        emit MandateSet(borrower, agent, allowedActions, perActionLimit, dailyLimit, allowedDestinations);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Agent functions
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Agent only. Sends `amount` of `borrower`'s collateral to `destination` to top up the loan.
    /// @param reasonHash Hash of the agent's reason, as posted to the Decision_Topic.
    /// @return moved Total moved for `borrower` in the 24 hours up to and including this action.
    function topUp(address borrower, uint256 amount, address destination, bytes32 reasonHash)
        external
        returns (uint256 moved)
    {
        return _execute(borrower, TOP_UP, amount, destination, reasonHash);
    }

    /// @notice Agent only. Sends `amount` of `borrower`'s collateral to `destination` to rebalance it.
    /// @param reasonHash Hash of the agent's reason, as posted to the Decision_Topic.
    /// @return moved Total moved for `borrower` in the 24 hours up to and including this action.
    function rebalance(address borrower, uint256 amount, address destination, bytes32 reasonHash)
        external
        returns (uint256 moved)
    {
        return _execute(borrower, REBALANCE, amount, destination, reasonHash);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Returns `borrower`'s mandate. Unused destination entries are address(0).
    function getMandate(address borrower) external view returns (Mandate memory) {
        return _mandates[borrower];
    }

    /// @notice Total moved for `borrower` in the last 24 hours (moves with timestamp > now - 24 hours).
    function movedInWindow(address borrower) external view returns (uint256 moved) {
        (moved,) = _scanWindow(borrower);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------------------------------------------------

    /// @dev Runs every guard, then records the move, debits the vault balance, and transfers the tokens.
    ///      All checks happen before any state change, and any failure reverts the whole call.
    function _execute(address borrower, uint8 actionType, uint256 amount, address destination, bytes32 reasonHash)
        private
        returns (uint256 moved)
    {
        Mandate storage m = _mandates[borrower];

        // Guard 1, caller: only the mandated agent. An unset agent (zero) can never match msg.sender.
        if (msg.sender != m.agent) revert NotAgent(msg.sender);

        // Guard 2, action type: the matching bit must be set in allowedActions.
        if ((m.allowedActions >> actionType) & 1 == 0) revert ActionNotAllowed(actionType);

        // Guard 3, destination: must be on the borrower's list (at most 4 entries).
        if (!_isAllowedDestination(m, destination)) revert DestinationNotAllowed(destination);

        // Guard 4, amount: zero moves are meaningless and would not occupy a ring entry.
        if (amount == 0) revert ZeroAmount();

        // Guard 5, per-action limit.
        uint256 perAction = m.perActionLimit;
        if (amount > perAction) revert ExceedsPerActionLimit(amount, perAction);

        // Guard 6, vault balance: the agent can only move this borrower's own collateral.
        uint256 balance = vaultBalance[borrower];
        if (amount > balance) revert InsufficientVaultBalance(balance, amount);

        // Guard 7, sliding 24-hour window: limit on the amount, then on the number of actions.
        (uint256 inWindow, uint256 slot) = _scanWindow(borrower);
        uint256 daily = m.dailyLimit;
        if (amount > daily || inWindow > daily - amount) revert ExceedsDailyLimit(inWindow, amount, daily);
        if (_isLive(_moves[borrower][slot])) revert TooManyActionsInWindow();

        // Effects. amount <= dailyLimit <= type(uint192).max, so it fits below the timestamp.
        _moves[borrower][slot] = (block.timestamp << 192) | amount;
        _nextSlot[borrower] = (slot + 1) % RING;
        unchecked {
            vaultBalance[borrower] = balance - amount;
            moved = inWindow + amount;
        }
        emit ActionExecuted(borrower, actionType, amount, destination, moved, reasonHash);

        // Interaction.
        _send(destination, amount);
    }

    /// @dev The one place the vault sends tokens out (withdraw and both agent actions share it).
    function _send(address to, uint256 amount) private {
        if (!token.transfer(to, amount)) revert TransferFailed();
    }

    /// @dev Sums the ring entries still inside the window and returns the slot the next move will use, which is
    ///      always the oldest entry.
    function _scanWindow(address borrower) private view returns (uint256 inWindow, uint256 nextSlot) {
        uint256[8] storage ring = _moves[borrower];
        for (uint256 i; i < RING; ++i) {
            uint256 word = ring[i];
            if (_isLive(word)) inWindow += uint192(word);
        }
        nextSlot = _nextSlot[borrower];
    }

    /// @dev True when a ring word holds a move made less than 24 hours ago.
    function _isLive(uint256 word) private view returns (bool) {
        // forge-lint: disable-next-line(block-timestamp) minutes of validator drift cannot widen a 24-hour window.
        return word != 0 && block.timestamp - (word >> 192) < WINDOW;
    }

    /// @dev Linear scan of the 4 entries. address(0) marks an unused entry, so it never matches.
    function _isAllowedDestination(Mandate storage m, address destination) private view returns (bool) {
        if (destination == address(0)) return false;
        for (uint256 i; i < 4; ++i) {
            if (m.allowedDestinations[i] == destination) return true;
        }
        return false;
    }
}
