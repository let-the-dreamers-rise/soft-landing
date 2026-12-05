// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The two ERC-20 calls the faucet needs. TestToken implements both.
interface IFaucetToken {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @title TestTokenFaucet
/// @notice Public faucet for Soft Landing test tokens. Test tokens with no real value. Hedera testnet only
///         (chain id 296).
/// @dev Lets judges and other teams claim Collateral_Asset (tBTC) from their own wallets, so they can open
///      a Loan as the Borrower and any rescue fee an agent earns from them is revenue from an account the
///      builder does not control (Requirements 24.1-24.4).
///
///      The faucet does not mint. The owner pre-funds it with an existing TestToken balance and every claim
///      transfers `claimAmount` out of that balance.
///
///      Rate limit: each account may claim once, then again only after `CLAIM_INTERVAL` (24 hours) has
///      passed since its last successful claim (a sliding window, not a calendar day). A claim made too
///      early reverts with ClaimTooSoon(nextClaimAt) so the UI can show the exact time (Requirement 24.3).
///      With a fixed claimAmount, any window shorter than 24 hours therefore contains at most one claim
///      per account.
///
///      Trust assumptions: the owner can change claimAmount (capped by MAX_CLAIM) and withdraw the balance.
///      The limit is per address, so one person with many addresses can claim many times; that is
///      acceptable for valueless test tokens and is why the faucet never mints.
contract TestTokenFaucet {
    // ---------------------------------------------------------------------
    // Constants and immutables
    // ---------------------------------------------------------------------

    /// @notice Hedera testnet EVM chain id. Writes revert on any other chain.
    uint256 public constant HEDERA_TESTNET_CHAIN_ID = 296;

    /// @notice Minimum time between two claims by the same account.
    uint256 public constant CLAIM_INTERVAL = 24 hours;

    /// @notice Upper bound on claimAmount, in token base units (1,000,000 tokens at 18 decimals).
    /// @dev Bounds a mistyped setClaimAmount so one claim can never drain a large faucet balance.
    uint256 public constant MAX_CLAIM = 1_000_000e18;

    /// @notice The test token this faucet hands out.
    IFaucetToken public immutable token;

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    /// @notice A write was sent on a chain other than Hedera testnet.
    /// @param chainId The chain id the call ran on.
    error WrongChain(uint256 chainId);
    /// @notice The account claimed less than 24 hours ago.
    /// @param nextClaimAt Unix time (seconds) from which the account may claim again.
    error ClaimTooSoon(uint256 nextClaimAt);
    /// @notice The faucet holds less than one claim. The owner must top it up.
    /// @param balance The faucet's current token balance.
    /// @param needed The claim amount.
    error FaucetEmpty(uint256 balance, uint256 needed);
    /// @notice A claim amount of zero or above MAX_CLAIM was supplied.
    /// @param amount The rejected amount.
    /// @param max MAX_CLAIM.
    error InvalidClaimAmount(uint256 amount, uint256 max);
    /// @notice The caller is not the owner.
    error NotOwner(address caller);
    /// @notice The caller is not the pending owner.
    error NotPendingOwner(address caller);
    /// @notice A required address is zero.
    error ZeroAddress();
    /// @notice The token returned false from transfer.
    error TransferFailed();

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    /// @notice Emitted on every successful claim.
    /// @param account The claimer, which received the tokens.
    /// @param amount The amount sent.
    /// @param nextClaimAt Unix time from which `account` may claim again.
    event Claimed(address indexed account, uint256 amount, uint256 nextClaimAt);
    /// @notice Emitted when the claim amount changes (also at deployment, from 0).
    event ClaimAmountSet(uint256 previousAmount, uint256 newAmount);
    /// @notice Emitted when the owner withdraws tokens from the faucet.
    event Withdrawn(address indexed to, uint256 amount);
    /// @notice Emitted when the owner starts a two-step ownership transfer.
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    /// @notice Emitted when ownership moves (also at deployment, from the zero address).
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------

    /// @notice Faucet owner: sets the claim amount and withdraws the balance.
    address public owner;
    /// @notice Account that may call acceptOwnership, or address(0).
    address public pendingOwner;
    /// @notice Amount sent per claim, in token base units.
    uint256 public claimAmount;

    /// @notice Unix time from which `account` may claim again. 0 if it has never claimed.
    mapping(address account => uint256 timestamp) public nextClaimAt;

    // ---------------------------------------------------------------------
    // Constructor and modifiers
    // ---------------------------------------------------------------------

    /// @notice Deploys the faucet. Fund it afterwards by transferring `token_` to this contract.
    /// @param token_ The TestToken to hand out. Must be non-zero.
    /// @param claimAmount_ Amount per claim. Must be in (0, MAX_CLAIM].
    /// @param owner_ The faucet owner. Must be non-zero.
    constructor(IFaucetToken token_, uint256 claimAmount_, address owner_) {
        if (address(token_) == address(0) || owner_ == address(0)) revert ZeroAddress();
        _checkClaimAmount(claimAmount_);
        token = token_;
        owner = owner_;
        claimAmount = claimAmount_;
        emit OwnershipTransferred(address(0), owner_);
        emit ClaimAmountSet(0, claimAmount_);
    }

    /// @dev Writes are Hedera testnet only.
    modifier onlyHedera() {
        if (block.chainid != HEDERA_TESTNET_CHAIN_ID) revert WrongChain(block.chainid);
        _;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _;
    }

    // ---------------------------------------------------------------------
    // Public claim
    // ---------------------------------------------------------------------

    /// @notice Sends `claimAmount` tokens to the caller. Once per account per 24 hours.
    /// @dev Checks-effects-interactions: the next claim time is stored before the transfer.
    /// @return amount The amount sent.
    function claim() external onlyHedera returns (uint256 amount) {
        uint256 next = nextClaimAt[msg.sender];
        if (block.timestamp < next) revert ClaimTooSoon(next);

        amount = claimAmount;
        uint256 balance = token.balanceOf(address(this));
        if (balance < amount) revert FaucetEmpty(balance, amount);

        next = block.timestamp + CLAIM_INTERVAL;
        nextClaimAt[msg.sender] = next;
        emit Claimed(msg.sender, amount, next);

        if (!token.transfer(msg.sender, amount)) revert TransferFailed();
    }

    // ---------------------------------------------------------------------
    // Owner actions
    // ---------------------------------------------------------------------

    /// @notice Sets the amount per claim. Owner only. Does not reset any account's next claim time.
    /// @param newAmount The new amount. Must be in (0, MAX_CLAIM].
    function setClaimAmount(uint256 newAmount) external onlyHedera onlyOwner {
        _checkClaimAmount(newAmount);
        emit ClaimAmountSet(claimAmount, newAmount);
        claimAmount = newAmount;
    }

    /// @notice Sends `amount` tokens from the faucet to `to`. Owner only.
    /// @param to The recipient. Must be non-zero.
    /// @param amount The amount to send. Reverts in the token if above the faucet balance.
    function withdraw(address to, uint256 amount) external onlyHedera onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        emit Withdrawn(to, amount);
        if (!token.transfer(to, amount)) revert TransferFailed();
    }

    /// @notice Starts a two-step ownership transfer. Owner only. address(0) cancels a pending transfer.
    /// @param newOwner The account that may call acceptOwnership.
    function transferOwnership(address newOwner) external onlyHedera onlyOwner {
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    /// @notice Completes the ownership transfer. Pending owner only.
    function acceptOwnership() external onlyHedera {
        if (msg.sender != pendingOwner) revert NotPendingOwner(msg.sender);
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        delete pendingOwner;
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @notice True when a claim by `account` would succeed now: right chain, 24 hours since its last
    ///         claim, and enough balance for one claim.
    /// @param account The account to check.
    function canClaim(address account) external view returns (bool) {
        return block.chainid == HEDERA_TESTNET_CHAIN_ID && block.timestamp >= nextClaimAt[account]
            && token.balanceOf(address(this)) >= claimAmount;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _checkClaimAmount(uint256 amount) private pure {
        if (amount == 0 || amount > MAX_CLAIM) revert InvalidClaimAmount(amount, MAX_CLAIM);
    }
}
