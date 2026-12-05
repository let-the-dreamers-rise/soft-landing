// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title TestToken
/// @notice Test token with no real value. Hedera testnet only.
/// @dev Minimal hand-written ERC-20 with 18 decimals and owner-only minting. Soft Landing deploys two
///      instances: tBTC (Collateral_Asset) and tUSD (Test_Stablecoin). An allowance of type(uint256).max
///      is treated as infinite and is never decremented by transferFrom.
contract TestToken {
    /// @notice Thrown when a caller other than the owner calls an owner-only function.
    error NotOwner();

    /// @notice Thrown when an account tries to move more tokens than it holds.
    /// @param account The account whose balance is too low.
    /// @param balance The account's current balance.
    /// @param needed The amount the operation required.
    error InsufficientBalance(address account, uint256 balance, uint256 needed);

    /// @notice Thrown when a spender tries to move more tokens than it is allowed to.
    /// @param spender The account spending on the owner's behalf.
    /// @param allowance The spender's current allowance.
    /// @param needed The amount the operation required.
    error InsufficientAllowance(address spender, uint256 allowance, uint256 needed);

    /// @notice Thrown when a recipient, spender, or mint target is the zero address.
    error ZeroAddress();

    /// @notice Emitted when `value` tokens move from `from` to `to`. Mints use `from == address(0)`.
    /// @param from The sender, or the zero address for a mint.
    /// @param to The recipient.
    /// @param value The amount moved.
    event Transfer(address indexed from, address indexed to, uint256 value);

    /// @notice Emitted when `owner` sets the allowance of `spender` to `value`.
    /// @param owner The token holder.
    /// @param spender The account allowed to spend.
    /// @param value The new allowance.
    event Approval(address indexed owner, address indexed spender, uint256 value);

    /// @notice Number of decimals used for display. Always 18.
    uint8 public constant decimals = 18;

    /// @notice The only account allowed to mint. Set to the deployer.
    address public immutable owner;

    /// @notice Token name, for example "Test Bitcoin".
    string public name;

    /// @notice Token symbol, for example "tBTC".
    string public symbol;

    /// @notice Total amount of tokens in existence.
    uint256 public totalSupply;

    /// @notice Token balance of each account.
    mapping(address account => uint256 balance) public balanceOf;

    /// @notice Remaining amount `spender` may move on behalf of `holder`.
    mapping(address holder => mapping(address spender => uint256 amount)) public allowance;

    /// @notice Restricts a function to the owner.
    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @notice Deploys the token and makes the deployer its owner.
    /// @param name_ Token name.
    /// @param symbol_ Token symbol.
    constructor(string memory name_, string memory symbol_) {
        name = name_;
        symbol = symbol_;
        owner = msg.sender;
    }

    /// @notice Creates `amount` new tokens for `to`. Owner only.
    /// @param to The recipient of the new tokens.
    /// @param amount The amount to mint.
    function mint(address to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        totalSupply += amount;
        // Cannot overflow: balanceOf[to] <= totalSupply, which was checked above.
        unchecked {
            balanceOf[to] += amount;
        }
        emit Transfer(address(0), to, amount);
    }

    /// @notice Moves `amount` tokens from the caller to `to`.
    /// @param to The recipient.
    /// @param amount The amount to move.
    /// @return Always true; failures revert.
    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    /// @notice Sets the caller's allowance for `spender` to `amount`.
    /// @dev Pass type(uint256).max for an infinite allowance that transferFrom never decrements.
    /// @param spender The account allowed to spend.
    /// @param amount The new allowance.
    /// @return Always true; failures revert.
    function approve(address spender, uint256 amount) external returns (bool) {
        if (spender == address(0)) revert ZeroAddress();
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    /// @notice Moves `amount` tokens from `from` to `to` using the caller's allowance.
    /// @dev The allowance is left unchanged when it equals type(uint256).max.
    /// @param from The account tokens move from.
    /// @param to The recipient.
    /// @param amount The amount to move.
    /// @return Always true; failures revert.
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            if (allowed < amount) revert InsufficientAllowance(msg.sender, allowed, amount);
            unchecked {
                allowance[from][msg.sender] = allowed - amount;
            }
        }
        _transfer(from, to, amount);
        return true;
    }

    /// @dev Moves tokens between accounts after checking the recipient and the sender's balance.
    /// @param from The sender.
    /// @param to The recipient.
    /// @param amount The amount to move.
    function _transfer(address from, address to, uint256 amount) private {
        if (to == address(0)) revert ZeroAddress();
        uint256 fromBalance = balanceOf[from];
        if (fromBalance < amount) revert InsufficientBalance(from, fromBalance, amount);
        // Cannot overflow or underflow: the balance check above and the totalSupply cap bound both sides.
        unchecked {
            balanceOf[from] = fromBalance - amount;
            balanceOf[to] += amount;
        }
        emit Transfer(from, to, amount);
    }
}
