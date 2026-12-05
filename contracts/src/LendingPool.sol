// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPriceFeed} from "./IPriceFeed.sol";
import {HFMath} from "./lib/HFMath.sol";

/// @dev The ERC-20 subset the pool calls. Return values are checked in _callToken, so tokens that
///      return nothing (USDT-style) also work.
interface IERC20Minimal {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @title LendingPool
/// @notice Soft Landing's lending market: borrowers lock a Collateral_Asset (tBTC), borrow the
///         Test_Stablecoin (tUSD) that the owner funds, and attach a Rescue_Mandate: the on-chain limits
///         that bound every rescue, every agent and every voice command for that loan.
///         Hedera testnet only (chain id 296). Test tokens with no real value.
/// @dev This contract holds the loan book, the mandate and the Top_Up_Reserve (Requirements 1, 3, 11.9)
///      plus the protocol fee hook used by rescue settlement and liquidation refunds (Requirement 23.2).
///      Rescue rounds (commit, reveal, settle) build on `Loan.openRoundId` and `_takeProtocolFee`.
///
///      Risk parameters (WAD = 1e18, BPS = 10_000):
///      - LT = 0.80: HF = collateral value · LT / debt (HFMath.healthFactor, rounded down).
///      - MAX_BONUS_BPS = 10 %: the most a liquidator can ever take. LT · (1 + MaxBonus) < 1 is enforced
///        in the constructor, so seizing debt · (1 + MaxBonus) never needs more collateral than an HF 1
///        loan holds.
///      - MIN_OPEN_HF = 1.20: opening and withdrawing must leave at least this HF.
///      - RESCUE_THRESHOLD = 1.05: rescue rounds open below it, so a mandate's Target_HF must be above it.
///
///      Conventions: loan ids start at 1, so 0 means "none" (also for openRoundId). Every external
///      state-changing function checks the chain id and the reentrancy lock, and follows
///      checks-effects-interactions: storage is final before any token moves.
///
///      Integration note for lending protocols: the pool is self-contained; it reads one IPriceFeed and
///      two ERC-20s and exposes the loan book through getLoan / healthFactor and events, so the rescue
///      auction can be adopted by swapping in an existing market's oracle and assets.
contract LendingPool {
    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    /// @notice A borrower's on-chain rescue limits (Requirement 3.1).
    /// @param maxRescueFeeBps Max_Rescue_Fee: the highest rescue fee the borrower will pay, in bps.
    ///        Must be below MAX_BONUS_BPS, so a rescue always costs less than a liquidation.
    /// @param targetHF Target_Health_Factor, WAD: where a rescue must land the loan. Must be above
    ///        RESCUE_THRESHOLD.
    /// @param autoAccept True if the winning bid may settle without consent after the Consent_Window.
    /// @param autoAcceptHF Auto_Accept_Health_Factor, WAD: auto-accept applies only at or below this HF.
    /// @param delegate Agent_Delegate: the voice agent's account. May accept rescues and call topUp
    ///        within perCommandTopUp. address(0) means no delegate.
    /// @param perCommandTopUp Most collateral the delegate may move from the reserve in one topUp call.
    struct Mandate {
        uint16 maxRescueFeeBps;
        uint256 targetHF;
        bool autoAccept;
        uint256 autoAcceptHF;
        address delegate;
        uint256 perCommandTopUp;
    }

    /// @notice One loan.
    /// @param borrower Owner of the loan. address(0) means the loan does not exist.
    /// @param collateral Collateral_Asset locked against the debt (18 decimals).
    /// @param debt Test_Stablecoin owed (18 decimals). No interest accrues.
    /// @param mandate The Rescue_Mandate.
    /// @param reserve Top_Up_Reserve: Collateral_Asset parked in the pool that topUp can move into
    ///        `collateral`. It does not count towards the Health_Factor until moved.
    /// @param openRoundId The Rescue_Round open for this loan, or 0 if none.
    struct Loan {
        address borrower;
        uint256 collateral;
        uint256 debt;
        Mandate mandate;
        uint256 reserve;
        uint256 openRoundId;
    }

    /// @notice What a protocol fee was charged on. Both are amounts that today's liquidations hand to
    ///         bots; Soft Landing charges a share of them, never of principal.
    enum FeeKind {
        RescueFee,
        BorrowerRefund
    }

    // ---------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------

    /// @notice Hedera testnet EVM chain id. Writes revert on any other chain (Requirement 1.6).
    uint256 public constant HEDERA_TESTNET_CHAIN_ID = 296;
    /// @notice Liquidation threshold, WAD (80 %).
    uint256 public constant LT = 0.8e18;
    /// @notice Max_Bonus: the largest liquidation bonus, in bps (10 %).
    uint256 public constant MAX_BONUS_BPS = 1000;
    /// @notice Minimum Health_Factor after openLoan or withdraw, WAD (1.20).
    uint256 public constant MIN_OPEN_HF = 1.2e18;
    /// @notice Rescue_Threshold, WAD (1.05). Rescue rounds open when 1 ≤ HF < 1.05.
    uint256 public constant RESCUE_THRESHOLD = 1.05e18;
    /// @notice Highest protocol fee the owner can set, in bps of the rescue fee or refund (20 %).
    uint256 public constant MAX_PROTOCOL_FEE_BPS = 2000;

    uint256 private constant _UNLOCKED = 1;
    uint256 private constant _LOCKED = 2;

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    /// @notice A write was sent on a chain other than Hedera testnet.
    error WrongChain(uint256 chainId);
    /// @notice The caller is not the owner.
    error NotOwner(address caller);
    /// @notice The caller is not the pending owner.
    error NotPendingOwner(address caller);
    /// @notice A required address is zero.
    error ZeroAddress();
    /// @notice An amount of zero was supplied.
    error ZeroAmount();
    /// @notice The collateral and debt tokens are the same.
    error SameToken();
    /// @notice LT · (1 + MaxBonus) ≥ 1: a full liquidation could need more collateral than exists.
    error UnsafeRiskParameters(uint256 ltWad, uint256 maxBonusBps);
    /// @notice No loan has this id.
    error LoanNotFound(uint256 loanId);
    /// @notice Only the loan's borrower may call this.
    error NotBorrower(uint256 loanId, address caller);
    /// @notice Only the loan's borrower or its Agent_Delegate may call this.
    error NotBorrowerOrDelegate(uint256 loanId, address caller);
    /// @notice The action would leave the Health_Factor below the minimum opening Health_Factor.
    /// @param healthFactor The HF the action would leave, WAD.
    /// @param minimum MIN_OPEN_HF, WAD.
    error HealthFactorBelowMinimum(uint256 healthFactor, uint256 minimum);
    /// @notice The pool does not hold enough Test_Stablecoin for this borrow.
    error InsufficientLiquidity(uint256 available, uint256 requested);
    /// @notice The repay amount is larger than the loan's debt.
    error RepayExceedsDebt(uint256 amount, uint256 debt);
    /// @notice The withdrawal is larger than the loan's collateral.
    error WithdrawExceedsCollateral(uint256 amount, uint256 collateral);
    /// @notice Target_HF must be above RESCUE_THRESHOLD (Requirement 3.2).
    error TargetHealthFactorTooLow(uint256 targetHF, uint256 rescueThreshold);
    /// @notice Max_Rescue_Fee must be below MAX_BONUS_BPS (Requirement 3.3).
    error RescueFeeNotBelowMaxBonus(uint256 maxRescueFeeBps, uint256 maxBonusBps);
    /// @notice The mandate cannot change while a Rescue_Round is open (Requirement 3.6).
    error MandateLocked(uint256 loanId, uint256 openRoundId);
    /// @notice The delegate asked to move more than the mandate's per-command limit (Requirement 11.9).
    error TopUpExceedsPerCommandLimit(uint256 amount, uint256 perCommandTopUp);
    /// @notice The amount is larger than the loan's Top_Up_Reserve.
    error ExceedsReserve(uint256 amount, uint256 reserve);
    /// @notice The protocol fee is above MAX_PROTOCOL_FEE_BPS.
    error ProtocolFeeTooHigh(uint256 bps, uint256 cap);
    /// @notice A function was re-entered while the pool was mid-call.
    error ReentrantCall();
    /// @notice A token call returned false or the token has no code.
    error TokenTransferFailed(address token);

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    /// @notice A loan was opened. `healthFactor` is the HF at opening, WAD.
    event LoanOpened(
        uint256 indexed loanId, address indexed borrower, uint256 collateral, uint256 debt, uint256 healthFactor
    );
    /// @notice Debt was repaid by `payer` (anyone may repay).
    event Repaid(uint256 indexed loanId, address indexed payer, uint256 amount, uint256 debtAfter);
    /// @notice The borrower withdrew collateral.
    event Withdrawn(uint256 indexed loanId, address indexed borrower, uint256 amount, uint256 collateralAfter);
    /// @notice The loan's Rescue_Mandate was set (at opening) or updated.
    event MandateUpdated(uint256 indexed loanId, Mandate mandate);
    /// @notice The borrower added collateral to the Top_Up_Reserve.
    event ReserveDeposited(uint256 indexed loanId, uint256 amount, uint256 reserveAfter);
    /// @notice `caller` (borrower or delegate) moved reserve into collateral. `healthFactor` is the HF
    ///         after, WAD, so a voice agent can read the result straight from the receipt.
    event ToppedUp(
        uint256 indexed loanId, address indexed caller, uint256 amount, uint256 reserveAfter, uint256 healthFactor
    );
    /// @notice The borrower took collateral back out of the Top_Up_Reserve.
    event ReserveWithdrawn(uint256 indexed loanId, uint256 amount, uint256 reserveAfter);
    /// @notice The owner changed the protocol fee or its recipient.
    event ProtocolFeeUpdated(uint256 bps, address indexed recipient);
    /// @notice A protocol fee of `fee` was taken from `amount` (a rescue fee or a borrower refund).
    event ProtocolFeeCharged(FeeKind indexed kind, uint256 amount, uint256 fee);
    /// @notice The owner added Test_Stablecoin lending liquidity.
    event LiquidityFunded(address indexed from, uint256 amount);
    /// @notice Two-step ownership transfer started.
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    /// @notice Ownership moved (also at deployment, from the zero address).
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------

    /// @notice Collateral_Asset (tBTC).
    IERC20Minimal public immutable collateralAsset;
    /// @notice Test_Stablecoin lent by the pool (tUSD).
    IERC20Minimal public immutable debtAsset;
    /// @notice Price source: debt units per 1 collateral unit, WAD.
    IPriceFeed public immutable priceFeed;

    /// @notice Pool owner: funds liquidity and sets the protocol fee.
    address public owner;
    /// @notice Account that may call acceptOwnership, or address(0).
    address public pendingOwner;

    /// @notice Protocol fee, in bps of each rescue fee and borrower refund. 0 by default.
    uint256 public protocolFeeBps;
    /// @notice Receives protocol fees.
    address public feeRecipient;

    /// @notice Number of loans opened. Loan ids run from 1 to loanCount.
    uint256 public loanCount;
    /// @notice Sum of all loans' collateral.
    uint256 public totalCollateral;
    /// @notice Sum of all loans' Top_Up_Reserve.
    uint256 public totalReserve;
    /// @notice Sum of all loans' debt.
    uint256 public totalDebt;

    mapping(uint256 loanId => Loan) internal _loans;

    uint256 private _lock = _UNLOCKED;

    // ---------------------------------------------------------------------
    // Modifiers
    // ---------------------------------------------------------------------

    /// @dev Writes are Hedera testnet only (Requirement 1.6).
    modifier onlyHedera() {
        if (block.chainid != HEDERA_TESTNET_CHAIN_ID) revert WrongChain(block.chainid);
        _;
    }

    /// @dev Simple storage-slot reentrancy lock (works on any EVM version Hedera runs).
    modifier nonReentrant() {
        if (_lock == _LOCKED) revert ReentrantCall();
        _lock = _LOCKED;
        _;
        _lock = _UNLOCKED;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _;
    }

    // ---------------------------------------------------------------------
    // Constructor
    // ---------------------------------------------------------------------

    /// @notice Deploys a pool for one collateral / debt pair.
    /// @param collateralAsset_ Collateral_Asset (tBTC).
    /// @param debtAsset_ Test_Stablecoin (tUSD).
    /// @param priceFeed_ Price source (SimulatedFeed or PythAdapter).
    /// @param owner_ Pool owner.
    constructor(IERC20Minimal collateralAsset_, IERC20Minimal debtAsset_, IPriceFeed priceFeed_, address owner_) {
        if (
            address(collateralAsset_) == address(0) || address(debtAsset_) == address(0)
                || address(priceFeed_) == address(0) || owner_ == address(0)
        ) revert ZeroAddress();
        if (address(collateralAsset_) == address(debtAsset_)) revert SameToken();
        if (LT * (HFMath.BPS + MAX_BONUS_BPS) >= HFMath.WAD * HFMath.BPS) {
            revert UnsafeRiskParameters(LT, MAX_BONUS_BPS);
        }
        collateralAsset = collateralAsset_;
        debtAsset = debtAsset_;
        priceFeed = priceFeed_;
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
    }

    // ---------------------------------------------------------------------
    // Loans (Requirement 1)
    // ---------------------------------------------------------------------

    /// @notice Deposits `collateralAmt`, borrows `borrowAmt` and stores the Rescue_Mandate `m`.
    /// @dev The caller must approve `collateralAmt` of collateralAsset first. Reverts
    ///      HealthFactorBelowMinimum if the loan would open below MIN_OPEN_HF (Requirement 1.2).
    /// @return loanId The new loan's id.
    function openLoan(uint256 collateralAmt, uint256 borrowAmt, Mandate calldata m)
        external
        onlyHedera
        nonReentrant
        returns (uint256 loanId)
    {
        if (collateralAmt == 0 || borrowAmt == 0) revert ZeroAmount();
        _validateMandate(m);
        uint256 available = debtAsset.balanceOf(address(this));
        if (borrowAmt > available) revert InsufficientLiquidity(available, borrowAmt);
        uint256 hf = HFMath.healthFactor(collateralAmt, priceFeed.latestPrice(), borrowAmt, LT);
        if (hf < MIN_OPEN_HF) revert HealthFactorBelowMinimum(hf, MIN_OPEN_HF);

        loanId = ++loanCount;
        Loan storage loan = _loans[loanId];
        loan.borrower = msg.sender;
        loan.collateral = collateralAmt;
        loan.debt = borrowAmt;
        loan.mandate = m;
        totalCollateral += collateralAmt;
        totalDebt += borrowAmt;

        emit LoanOpened(loanId, msg.sender, collateralAmt, borrowAmt, hf);
        emit MandateUpdated(loanId, m);

        _pullToken(collateralAsset, msg.sender, collateralAmt);
        _pushToken(debtAsset, msg.sender, borrowAmt);
    }

    /// @notice Repays `amt` of a loan's debt. Anyone may repay any loan (Requirement 1.3).
    /// @dev The caller must approve `amt` of debtAsset first.
    function repay(uint256 loanId, uint256 amt) external onlyHedera nonReentrant {
        Loan storage loan = _loan(loanId);
        if (amt == 0) revert ZeroAmount();
        uint256 debt = loan.debt;
        if (amt > debt) revert RepayExceedsDebt(amt, debt);

        unchecked {
            loan.debt = debt - amt;
            totalDebt -= amt; // totalDebt ≥ debt ≥ amt
        }
        emit Repaid(loanId, msg.sender, amt, debt - amt);

        _pullToken(debtAsset, msg.sender, amt);
    }

    /// @notice Withdraws `amt` of collateral to the borrower, keeping HF ≥ MIN_OPEN_HF
    ///         (Requirement 1.4). With no debt, all collateral can be withdrawn.
    function withdraw(uint256 loanId, uint256 amt) external onlyHedera nonReentrant {
        Loan storage loan = _borrowerLoan(loanId);
        if (amt == 0) revert ZeroAmount();
        uint256 collateral = loan.collateral;
        if (amt > collateral) revert WithdrawExceedsCollateral(amt, collateral);
        uint256 after_;
        unchecked {
            after_ = collateral - amt;
        }
        uint256 hf = HFMath.healthFactor(after_, priceFeed.latestPrice(), loan.debt, LT);
        if (hf < MIN_OPEN_HF) revert HealthFactorBelowMinimum(hf, MIN_OPEN_HF);

        loan.collateral = after_;
        unchecked {
            totalCollateral -= amt;
        }
        emit Withdrawn(loanId, msg.sender, amt, after_);

        _pushToken(collateralAsset, msg.sender, amt);
    }

    // ---------------------------------------------------------------------
    // Rescue_Mandate (Requirement 3)
    // ---------------------------------------------------------------------

    /// @notice Replaces the loan's Rescue_Mandate. Borrower only (Requirements 3.4, 3.5). Blocked while
    ///         a Rescue_Round is open, so the round's fee cap and target cannot move (Requirement 3.6).
    function updateMandate(uint256 loanId, Mandate calldata m) external onlyHedera nonReentrant {
        Loan storage loan = _borrowerLoan(loanId);
        if (loan.openRoundId != 0) revert MandateLocked(loanId, loan.openRoundId);
        _validateMandate(m);
        loan.mandate = m;
        emit MandateUpdated(loanId, m);
    }

    // ---------------------------------------------------------------------
    // Top_Up_Reserve (Requirements 3.1, 11.9)
    // ---------------------------------------------------------------------

    /// @notice Parks `amt` of collateralAsset in the loan's Top_Up_Reserve. Borrower only.
    /// @dev The caller must approve `amt` of collateralAsset first. The reserve does not count towards
    ///      the HF until topUp moves it.
    function depositReserve(uint256 loanId, uint256 amt) external onlyHedera nonReentrant {
        Loan storage loan = _borrowerLoan(loanId);
        if (amt == 0) revert ZeroAmount();
        uint256 reserveAfter = loan.reserve + amt;
        loan.reserve = reserveAfter;
        totalReserve += amt;
        emit ReserveDeposited(loanId, amt, reserveAfter);

        _pullToken(collateralAsset, msg.sender, amt);
    }

    /// @notice Moves `amt` from the Top_Up_Reserve into the loan's collateral, raising its HF.
    /// @dev The on-chain backstop for voice commands (Requirement 11.9): the Agent_Delegate is capped at
    ///      mandate.perCommandTopUp per call, and nobody can move more than the reserve. The borrower,
    ///      signing directly, is limited only by the reserve. No tokens move; this is a ledger change.
    function topUp(uint256 loanId, uint256 amt) external onlyHedera nonReentrant {
        Loan storage loan = _loan(loanId);
        address borrower = loan.borrower;
        if (msg.sender != borrower) {
            address delegate = loan.mandate.delegate;
            if (delegate == address(0) || msg.sender != delegate) revert NotBorrowerOrDelegate(loanId, msg.sender);
            if (amt > loan.mandate.perCommandTopUp) {
                revert TopUpExceedsPerCommandLimit(amt, loan.mandate.perCommandTopUp);
            }
        }
        if (amt == 0) revert ZeroAmount();
        uint256 reserve = loan.reserve;
        if (amt > reserve) revert ExceedsReserve(amt, reserve);

        uint256 reserveAfter;
        unchecked {
            reserveAfter = reserve - amt;
            totalReserve -= amt;
        }
        loan.reserve = reserveAfter;
        uint256 collateralAfter = loan.collateral + amt;
        loan.collateral = collateralAfter;
        totalCollateral += amt;

        emit ToppedUp(
            loanId,
            msg.sender,
            amt,
            reserveAfter,
            HFMath.healthFactor(collateralAfter, priceFeed.latestPrice(), loan.debt, LT)
        );
    }

    /// @notice Returns `amt` of the Top_Up_Reserve to the borrower. Borrower only.
    function withdrawReserve(uint256 loanId, uint256 amt) external onlyHedera nonReentrant {
        Loan storage loan = _borrowerLoan(loanId);
        if (amt == 0) revert ZeroAmount();
        uint256 reserve = loan.reserve;
        if (amt > reserve) revert ExceedsReserve(amt, reserve);
        uint256 reserveAfter;
        unchecked {
            reserveAfter = reserve - amt;
            totalReserve -= amt;
        }
        loan.reserve = reserveAfter;
        emit ReserveWithdrawn(loanId, amt, reserveAfter);

        _pushToken(collateralAsset, msg.sender, amt);
    }

    // ---------------------------------------------------------------------
    // Owner
    // ---------------------------------------------------------------------

    /// @notice Adds `amt` of Test_Stablecoin lending liquidity from the owner. Owner only.
    function fundLiquidity(uint256 amt) external onlyHedera nonReentrant onlyOwner {
        if (amt == 0) revert ZeroAmount();
        emit LiquidityFunded(msg.sender, amt);
        _pullToken(debtAsset, msg.sender, amt);
    }

    /// @notice Sets the protocol fee (Requirement 23.2). Owner only. Capped at MAX_PROTOCOL_FEE_BPS.
    /// @param bps Share of each rescue fee and borrower refund, in bps. 0 turns the fee off.
    /// @param recipient Receives the fee. Must be non-zero when bps > 0.
    function setProtocolFee(uint256 bps, address recipient) external onlyHedera onlyOwner {
        if (bps > MAX_PROTOCOL_FEE_BPS) revert ProtocolFeeTooHigh(bps, MAX_PROTOCOL_FEE_BPS);
        if (bps != 0 && recipient == address(0)) revert ZeroAddress();
        protocolFeeBps = bps;
        feeRecipient = recipient;
        emit ProtocolFeeUpdated(bps, recipient);
    }

    /// @notice Starts a two-step ownership transfer. Owner only. address(0) cancels a pending transfer.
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

    /// @notice The loan's Health_Factor at the current Price_Feed price, WAD (Requirement 1.5).
    ///         type(uint256).max when the loan has no debt.
    function healthFactor(uint256 loanId) external view returns (uint256) {
        Loan storage loan = _loan(loanId);
        return HFMath.healthFactor(loan.collateral, priceFeed.latestPrice(), loan.debt, LT);
    }

    /// @notice The full loan record, including the Rescue_Mandate and reserve.
    function getLoan(uint256 loanId) external view returns (Loan memory) {
        return _loan(loanId);
    }

    /// @notice Test_Stablecoin the pool can lend right now.
    function availableLiquidity() external view returns (uint256) {
        return debtAsset.balanceOf(address(this));
    }

    // ---------------------------------------------------------------------
    // Internal: protocol fee (Requirement 23.2)
    // ---------------------------------------------------------------------

    /// @notice Splits `amount` (a rescue fee or a borrower refund) into the part kept by its owner and
    ///         the protocol fee, and emits ProtocolFeeCharged.
    /// @dev fee = floor(amount · protocolFeeBps / BPS), so rounding favours the rescuer or borrower.
    ///      Only accounting: the caller sends `fee` to feeRecipient and `net` to the payee in the same
    ///      transaction. Emits on every call (fee may be 0) so indexers see every charge point.
    /// @return net amount − fee.
    /// @return fee The protocol's share.
    function _takeProtocolFee(FeeKind kind, uint256 amount) internal returns (uint256 net, uint256 fee) {
        fee = HFMath.mulDiv(amount, protocolFeeBps, HFMath.BPS);
        unchecked {
            net = amount - fee; // protocolFeeBps ≤ 2000 < BPS, so fee ≤ amount
        }
        emit ProtocolFeeCharged(kind, amount, fee);
    }

    // ---------------------------------------------------------------------
    // Internal: helpers
    // ---------------------------------------------------------------------

    /// @dev Rejects mandates that would let a rescue cost as much as a liquidation or land the loan
    ///      back inside the rescue zone (Requirements 3.2, 3.3).
    function _validateMandate(Mandate calldata m) internal pure {
        if (m.targetHF <= RESCUE_THRESHOLD) revert TargetHealthFactorTooLow(m.targetHF, RESCUE_THRESHOLD);
        if (m.maxRescueFeeBps >= MAX_BONUS_BPS) revert RescueFeeNotBelowMaxBonus(m.maxRescueFeeBps, MAX_BONUS_BPS);
    }

    /// @dev The loan, or LoanNotFound.
    function _loan(uint256 loanId) internal view returns (Loan storage loan) {
        loan = _loans[loanId];
        if (loan.borrower == address(0)) revert LoanNotFound(loanId);
    }

    /// @dev The loan, if msg.sender is its borrower.
    function _borrowerLoan(uint256 loanId) internal view returns (Loan storage loan) {
        loan = _loan(loanId);
        if (msg.sender != loan.borrower) revert NotBorrower(loanId, msg.sender);
    }

    function _pullToken(IERC20Minimal token, address from, uint256 amount) internal {
        _callToken(token, abi.encodeCall(IERC20Minimal.transferFrom, (from, address(this), amount)));
    }

    function _pushToken(IERC20Minimal token, address to, uint256 amount) internal {
        _callToken(token, abi.encodeCall(IERC20Minimal.transfer, (to, amount)));
    }

    /// @dev Calls the token and bubbles its revert reason (e.g. TestToken.InsufficientAllowance), so
    ///      failures stay descriptive. Accepts no return data or a true bool.
    function _callToken(IERC20Minimal token, bytes memory data) private {
        (bool ok, bytes memory ret) = address(token).call(data);
        if (!ok) {
            if (ret.length == 0) revert TokenTransferFailed(address(token));
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
        if (ret.length == 0) {
            if (address(token).code.length == 0) revert TokenTransferFailed(address(token));
        } else if (ret.length < 32 || !abi.decode(ret, (bool))) {
            revert TokenTransferFailed(address(token));
        }
    }
}
