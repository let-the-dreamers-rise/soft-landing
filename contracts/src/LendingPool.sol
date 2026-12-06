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
/// @dev This contract holds the loan book, the mandate and the Top_Up_Reserve (Requirements 1, 3, 11.9),
///      the protocol fee hook used by rescue settlement and liquidation refunds (Requirement 23.2), and
///      the Rescue_Round market (Requirements 4, 7, 8).
///
///      Rescue_Round lifecycle (all times are block.timestamp, seconds):
///
///        openRescueRound      commit        reveal (anyone)     accept (borrower/delegate)   settleAuto / closeRound
///        1 ≤ HF < 1.05   [openedAt, endTime) [endTime, revealEnd) [revealEnd, consentEnd)     [consentEnd, ...)
///                           30 s                60 s                30 s
///
///      1. openRescueRound (anyone) snapshots the mandate's Max_Rescue_Fee and Target_HF into the round
///         and sets Loan.openRoundId, which locks the mandate (Requirement 3.6). endTime maps to the drand
///         quicknet round that agents tlock-encrypt their bids to (packages/core/src/seal.ts).
///      2. Rescuers post a Sealed_Bid to the HCS Bid_Topic and commit keccak256(abi.encode(roundId,
///         bidder, bps, salt)) here before endTime. The contract never sees ciphertext and does not
///         verify tlock decryption; it only knows how many bids exist and who made them.
///      3. After endTime anyone (the Settler, a rescuer, the borrower, a judge) can decrypt the public
///         Bid_Topic and reveal. A bid whose payload is not revealed by revealEnd is excluded and
///         recorded as Unrevealed, so hiding the best bid is visible on-chain (Requirement 7.8).
///      4. finalize picks the lowest revealed fee at or below the snapshot cap, ties to the earliest
///         commitment. The borrower or the Agent_Delegate accepts in the Consent_Window; after it,
///         anyone may settle if the mandate allows auto-accept and HF ≤ Auto_Accept_HF, otherwise
///         anyone may close the round.
///      5. Settlement pulls the repay from the winner. If that transfer fails, the bid is marked Failed
///         and the next-lowest valid bid gets a fresh Consent_Window (Requirement 8.9).
///
///      Liquidation_Auction (Requirements 15, 16), when HF < 1:
///
///        openLiquidation      commit           reveal (anyone)       settleLiquidation / backstopLiquidation
///        HF < 1          [openedAt, endTime) [endTime, revealEnd)  [revealEnd, ...)  (anyone, no consent)
///
///      Bids are discounts in bps, capped at MAX_BONUS_BPS. The lowest discount wins (earliest commit on
///      a tie), repays the whole debt, takes repay · (1 + discount) of collateral, and the unused bonus
///      repay · (Max_Bonus − discount) goes to the borrower in the same transaction, less the protocol
///      fee. With no valid bid, anyone may backstop at Max_Bonus with a refund of 0.
///
///      Round ids come from one counter shared by rescue rounds and liquidation auctions, so a
///      Bid_Commitment (which does not hash the kind) can never be replayed across auction types.
///
///      Risk parameters (WAD = 1e18, BPS = 10_000):
///      - LT = 0.80: HF = collateral value · LT / debt (HFMath.healthFactor, rounded down).
///      - MAX_BONUS_BPS = 10 %: the most a liquidator can ever take. LT · (1 + MaxBonus) < 1 is enforced
///        in the constructor, so seizing debt · (1 + MaxBonus) never needs more collateral than an HF 1
///        loan holds.
///      - MIN_OPEN_HF = 1.20: opening and withdrawing must leave at least this HF.
///      - RESCUE_THRESHOLD = 1.05: rescue rounds open below it, so a mandate's Target_HF must be above it.
///
///      Conventions: loan ids and round ids start at 1, so 0 means "none" (also for openRoundId).
///      Every external state-changing function checks the chain id. Every function that calls a token
///      or the price feed holds the reentrancy lock; commit and reveal make no external calls.
///      Storage is final before any token is sent. The one deliberate exception is the winner's
///      repay pull in rescue and liquidation settlement, which runs first because its success decides which branch executes
///      (settle, or fall back to the next bid); it is a call to the pool's own immutable debtAsset
///      under the lock, and every check (collateral, HF after) runs before it.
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

    /// @notice Auction type of a round. Liquidation is the liquidation fallback (Requirement 15); both
    ///         kinds share one round-id counter and the commit / reveal rules.
    enum RoundKind {
        Rescue,
        Liquidation
    }

    /// @notice Stored lifecycle state of a round.
    /// @dev None: no round has this id. Open: from opening until it settles or closes (bidding,
    ///      reveal and consent all happen while Open). Settled: a rescue executed. Closed: ended
    ///      with no settlement (see CloseReason).
    enum RoundState {
        None,
        Open,
        Settled,
        Closed
    }

    /// @notice Phase of a round as the UI and the voice agent see it. The numeric values map one to one
    ///         to the TypeScript `RoundPhase` in packages/core/src/mandateGuard.ts:
    ///         0 'none', 1 'bidding', 2 'revealing', 3 'consent', 4 'closed', 5 'settling'.
    /// @dev Consent means the borrower or delegate can call accept right now: the round is in
    ///      [revealEnd, consentEnd) and has (or, once finalized, will have) a winning bid. Closed
    ///      covers settled and closed rounds, rounds with no valid bid, and rounds past consentEnd,
    ///      where only settleAuto or closeRound can still act. Settling is liquidation only: an Open
    ///      Liquidation_Auction past revealEnd, where anyone may call settleLiquidation or, with no
    ///      winner, backstopLiquidation.
    enum RoundPhase {
        None,
        Bidding,
        Revealing,
        Consent,
        Closed,
        Settling
    }

    /// @notice Status of one committed bid.
    /// @dev Committed: hash stored, not yet revealed. Revealed: payload matched, fee stored.
    ///      Unrevealed: still unrevealed when the round was finalized, excluded (Requirement 7.8).
    ///      OverMaxFee: revealed above the round's snapshot cap, excluded. Failed: won, but the repay
    ///      transfer failed at settlement, excluded (Requirement 8.9).
    enum BidStatus {
        Committed,
        Revealed,
        Unrevealed,
        OverMaxFee,
        Failed
    }

    /// @notice Why a round ended without a settlement.
    /// @dev NoValidBids: nothing revealed at or below the cap. AllBidsFailed: every valid winner's
    ///      repay transfer failed. ConsentExpired: the Consent_Window passed with no accept and
    ///      auto-accept did not apply. Recovered: at settlement the loan was already at or above
    ///      Target_HF (for example after a top-up), so no rescue was needed.
    enum CloseReason {
        NoValidBids,
        AllBidsFailed,
        ConsentExpired,
        Recovered
    }

    /// @notice One sealed-bid round (Requirement 4.4). Fields are ordered for storage packing.
    /// @param loanId The loan being rescued.
    /// @param kind Rescue or Liquidation. A liquidation round stores maxFeeBps = MAX_BONUS_BPS (the
    ///        discount cap), consentEnd = revealEnd (no consent) and targetHF = 0 (unused).
    /// @param state Stored lifecycle state.
    /// @param finalized True once winner selection ran (unrevealed and over-cap bids are recorded).
    /// @param bidCount Number of commitments, at most MAX_BIDS. Bid indexes run 0..bidCount-1 in
    ///        commit order, which is the tie-break order.
    /// @param winner Index of the current winning bid, or NO_WINNER.
    /// @param maxFeeBps Snapshot of Max_Rescue_Fee when the round opened: the cap on the winning fee.
    /// @param openedAt Opening time.
    /// @param endTime Commitments close; the Reveal_Window opens. openedAt + ROUND_DURATION.
    /// @param revealEnd The Reveal_Window closes; winner selection and consent open.
    ///        endTime + REVEAL_WINDOW.
    /// @param consentEnd The Consent_Window closes. revealEnd + CONSENT_WINDOW at opening; reset to
    ///        now + CONSENT_WINDOW when a winner's transfer fails and the next bid is offered.
    /// @param drandRound The drand quicknet round published at or after endTime; Sealed_Bids are
    ///        tlock-encrypted to it.
    /// @param targetHF Snapshot of Target_Health_Factor when the round opened, WAD.
    struct Round {
        uint256 loanId;
        RoundKind kind;
        RoundState state;
        bool finalized;
        uint8 bidCount;
        uint8 winner;
        uint16 maxFeeBps;
        uint64 openedAt;
        uint64 endTime;
        uint64 revealEnd;
        uint64 consentEnd;
        uint64 drandRound;
        uint256 targetHF;
    }

    /// @notice One committed bid (Requirement 7.1). Its index in the round is its commit order.
    /// @param bidder The account that committed (msg.sender), which pays the repay if it wins.
    /// @param committedAt block.timestamp of the commitment.
    /// @param feeBps The revealed fee in bps; 0 until revealed.
    /// @param status See BidStatus.
    /// @param commitment keccak256(abi.encode(roundId, bidder, uint16 feeBps, bytes32 salt)).
    struct Bid {
        address bidder;
        uint64 committedAt;
        uint16 feeBps;
        BidStatus status;
        bytes32 commitment;
    }

    /// @dev Amounts of one rescue settlement, computed and checked before any token moves (memory only).
    /// @param winner The winning bidder.
    /// @param feeBps Its fee in bps.
    /// @param repay Debt it repays.
    /// @param out Collateral removed from the loan.
    /// @param feePortion out minus the repay's value in collateral: the only part the protocol fee
    ///        applies to.
    /// @param collateralAfter Loan collateral after the rescue.
    /// @param debtAfter Loan debt after the rescue.
    struct RescueAmounts {
        address winner;
        uint16 feeBps;
        uint256 repay;
        uint256 out;
        uint256 feePortion;
        uint256 collateralAfter;
        uint256 debtAfter;
    }

    /// @dev Amounts of one liquidation attempt (memory only). seized == toWinner + refund
    ///      (HFMath.liquidationSplit); the protocol fee is then taken out of refund.
    struct LiquidationAmounts {
        address winner;
        uint16 discountBps;
        uint256 repay;
        uint256 seized;
        uint256 toWinner;
        uint256 refund;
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

    /// @notice Rescue_Round bidding duration: commitments are accepted for this long after opening.
    uint256 public constant ROUND_DURATION = 30;
    /// @notice Reveal_Window: anyone may reveal for this long after endTime.
    uint256 public constant REVEAL_WINDOW = 60;
    /// @notice Consent_Window: the borrower or delegate may accept for this long after revealEnd (and
    ///         again after a winner's transfer fails).
    uint256 public constant CONSENT_WINDOW = 30;
    /// @notice After consentEnd, while auto-accept applies, closeRound waits this long so settleAuto
    ///         can run. After it, anyone may close, so a settlement that keeps reverting (for example a
    ///         loan crashed so far that no rescue fits) can never lock the mandate.
    uint256 public constant AUTO_SETTLE_GRACE = 30;
    /// @notice Most commitments per round. Bounds every loop over a round's bids.
    uint8 public constant MAX_BIDS = 16;
    /// @notice Sentinel for Round.winner: no winning bid.
    uint8 public constant NO_WINNER = type(uint8).max;
    /// @notice drand quicknet genesis time (Unix seconds of round 1). Same as packages/core/src/seal.ts.
    uint256 public constant DRAND_QUICKNET_GENESIS = 1692803367;
    /// @notice drand quicknet period in seconds.
    uint256 public constant DRAND_QUICKNET_PERIOD = 3;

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

    // Rescue_Round errors (Requirements 4, 7, 8)

    /// @notice No round has this id.
    error RoundNotFound(uint256 roundId);
    /// @notice The round has already settled or closed.
    error RoundNotOpen(uint256 roundId, RoundState state);
    /// @notice The round is not a rescue round (accept / settleAuto / closeRound are rescue only).
    error NotRescueRound(uint256 roundId);
    /// @notice The loan already has an open round (Requirement 4.3).
    error RoundAlreadyOpen(uint256 loanId, uint256 openRoundId);
    /// @notice A rescue round opens only when minimum ≤ HF < maximum (Requirements 4.1, 4.2).
    /// @param healthFactor The loan's HF now, WAD.
    /// @param minimum 1.0, WAD (below it the loan is liquidatable, not rescuable).
    /// @param maximum RESCUE_THRESHOLD, WAD.
    error HealthFactorOutsideRescueBand(uint256 healthFactor, uint256 minimum, uint256 maximum);
    /// @notice The time is before drand quicknet genesis, so it has no drand round.
    error BeforeDrandGenesis(uint256 time, uint256 genesis);
    /// @notice Commitments closed at endTime (Requirement 7.2).
    error BiddingClosed(uint256 roundId, uint256 endTime);
    /// @notice A zero commitment was supplied.
    error ZeroCommitment();
    /// @notice This bidder already committed in this round (one commitment per bidder).
    error AlreadyCommitted(uint256 roundId, address bidder);
    /// @notice The round already holds MAX_BIDS commitments.
    error RoundFull(uint256 roundId, uint256 maxBids);
    /// @notice Reveals are accepted only in [endTime, revealEnd) (Requirement 7.3).
    error NotInRevealWindow(uint256 roundId, uint256 time, uint256 endTime, uint256 revealEnd);
    /// @notice The bidder has no commitment in this round (Requirement 7.5).
    error NoCommitment(uint256 roundId, address bidder);
    /// @notice The revealed payload does not hash to the bidder's commitment (Requirements 7.5, 7.6).
    error CommitmentMismatch(uint256 roundId, address bidder);
    /// @notice The bid was already revealed.
    error AlreadyRevealed(uint256 roundId, address bidder);
    /// @notice Winner selection waits until the Reveal_Window has closed (Requirement 8.1).
    error RevealWindowOpen(uint256 roundId, uint256 revealEnd);
    /// @notice finalize already ran for this round.
    error AlreadyFinalized(uint256 roundId);
    /// @notice accept is allowed only in [revealEnd, consentEnd) (Requirement 8.3).
    error NotInConsentWindow(uint256 roundId, uint256 time, uint256 revealEnd, uint256 consentEnd);
    /// @notice settleAuto and closeRound wait until the Consent_Window has closed.
    error ConsentWindowOpen(uint256 roundId, uint256 consentEnd);
    /// @notice Auto-accept needs mandate.autoAccept and HF ≤ autoAcceptHF (Requirement 8.4).
    error AutoAcceptNotAllowed(uint256 roundId, bool autoAccept, uint256 healthFactor, uint256 autoAcceptHF);
    /// @notice Auto-accept applies, so closeRound waits until `closableAt` to let settleAuto run.
    error AutoAcceptPending(uint256 roundId, uint256 closableAt);
    /// @notice The rescue would leave HF below the round's Target_HF (Requirement 8.10).
    error RescueBelowTarget(uint256 healthFactorAfter, uint256 targetHF);
    /// @notice The rescue would pay out more collateral than the loan holds (the loan crashed too far
    ///         for any rescue at this fee).
    error InsufficientCollateral(uint256 needed, uint256 available);
    /// @notice The repay pull ran out of gas. Reverts instead of marking the bid Failed, so a caller
    ///         cannot knock out the winning bid by sending too little gas.
    error InsufficientGasForTransfer();

    // Liquidation_Auction errors (Requirements 15, 16)

    /// @notice A Liquidation_Auction opens only when HF < 1 (Requirement 15.1).
    error NotLiquidatable(uint256 loanId, uint256 healthFactor);
    /// @notice The round is not a liquidation round.
    error NotLiquidationRound(uint256 roundId);
    /// @notice A winning bid is still standing, so the backstop must wait: call settleLiquidation.
    error LiquidationHasWinner(uint256 roundId, uint8 index);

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

    // Rescue_Round events. Together they let anyone rebuild every round from logs alone.

    /// @notice Mayday: a round opened (Requirement 4.4). The Watcher relays this to the Bid_Topic.
    /// @param endTime Commitments close; Sealed_Bids must be tlock-encrypted to `drandRound`.
    /// @param maxFeeBps Snapshot of Max_Rescue_Fee: the highest fee that can win.
    /// @param targetHF Snapshot of Target_HF, WAD: where the rescue must land the loan.
    event RoundOpened(
        uint256 indexed roundId,
        uint256 indexed loanId,
        RoundKind kind,
        uint64 endTime,
        uint64 drandRound,
        uint16 maxFeeBps,
        uint256 targetHF
    );
    /// @notice A bidder committed. `index` is the commit order (the tie-break order).
    event BidCommitted(
        uint256 indexed roundId, address indexed bidder, uint8 index, bytes32 commitment, uint64 committedAt
    );
    /// @notice A bid was revealed by `revealer` (anyone) and its fee recorded.
    event BidRevealed(
        uint256 indexed roundId, address indexed bidder, uint8 index, uint16 feeBps, address revealer
    );
    /// @notice At finalize, a bid was excluded from winner selection: `status` is Unrevealed or
    ///         OverMaxFee (Requirement 7.8).
    event BidExcluded(uint256 indexed roundId, address indexed bidder, uint8 index, BidStatus status);
    /// @notice `bidder` is the current winner and the borrower may accept until `consentEnd`. Emitted
    ///         at finalize and again each time a failed winner hands over to the next bid.
    event WinnerSelected(
        uint256 indexed roundId, address indexed bidder, uint8 index, uint16 feeBps, uint64 consentEnd
    );
    /// @notice The winner's repay transfer failed; the bid is excluded (Requirement 8.9). `reason` is
    ///         the token's revert data.
    event RescueBidFailed(
        uint256 indexed roundId, address indexed bidder, uint8 index, uint16 feeBps, bytes reason
    );
    /// @notice The rescue executed (Requirement 8.12). The loan lost exactly `collateralOut`: the
    ///         rescuer received collateralOut − protocolFee and feeRecipient received protocolFee.
    /// @param repay Test_Stablecoin the rescuer repaid.
    /// @param collateralOut Collateral removed from the loan: repay · (1 + feeBps) / price.
    /// @param protocolFee Collateral sent to feeRecipient, a share of the fee portion only.
    event RescueSettled(
        uint256 indexed roundId,
        uint256 indexed loanId,
        address indexed winner,
        uint16 feeBps,
        uint256 repay,
        uint256 collateralOut,
        uint256 protocolFee
    );
    /// @notice The round ended with no settlement (Requirement 8.11).
    event RoundClosed(uint256 indexed roundId, uint256 indexed loanId, CloseReason reason);
    /// @notice Every committed bid was revealed after the bidding ended, so the Reveal_Window closed
    ///         early at `revealEnd` and consent (or liquidation settlement) opened at once.
    event RevealWindowClosedEarly(uint256 indexed roundId, uint64 revealEnd, uint64 consentEnd);

    // Liquidation_Auction events (Requirements 15, 16)

    /// @notice A Liquidation_Auction opened for a loan below HF 1. Emitted after RoundOpened.
    /// @param maxBonusBps The highest discount that can win (Max_Bonus).
    /// @param healthFactor The loan's HF at opening, WAD.
    event LiquidationOpened(
        uint256 indexed roundId,
        uint256 indexed loanId,
        uint64 endTime,
        uint64 drandRound,
        uint16 maxBonusBps,
        uint256 healthFactor
    );
    /// @notice The auction settled (Requirements 15.5-15.7). The loan lost exactly `seized`:
    ///         the winner received seized − borrowerRefund − protocolFee, the borrower received
    ///         borrowerRefund and feeRecipient received protocolFee.
    /// @param repay Test_Stablecoin the winner repaid (the loan's whole debt).
    /// @param seized Collateral removed from the loan: repay · (1 + Max_Bonus) / price, capped.
    /// @param borrowerRefund Collateral paid to the borrower in this transaction, after the protocol fee.
    ///        Gross refund = borrowerRefund + protocolFee = repay · (Max_Bonus − discount) / price.
    /// @param protocolFee Collateral sent to feeRecipient, a share of the refund only.
    event LiquidationSettled(
        uint256 indexed roundId,
        uint256 indexed loanId,
        address indexed winner,
        uint16 discountBps,
        uint256 repay,
        uint256 seized,
        uint256 borrowerRefund,
        uint256 protocolFee
    );
    /// @notice A Backstop_Liquidation at Max_Bonus executed (Requirement 16.2). `borrowerRefund` is
    ///         always 0: no auction bid competed the bonus down.
    event BackstopLiquidation(
        uint256 indexed roundId,
        uint256 indexed loanId,
        address indexed liquidator,
        uint256 repay,
        uint256 seized,
        uint256 borrowerRefund
    );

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

    /// @notice Number of rounds opened, rescue and liquidation together. Round ids run 1..roundCount.
    uint256 public roundCount;

    mapping(uint256 roundId => Round) internal _rounds;
    mapping(uint256 roundId => mapping(uint256 index => Bid)) internal _bids;
    /// @dev index + 1 of the bidder's bid in the round, 0 if none.
    mapping(uint256 roundId => mapping(address bidder => uint256 slot)) internal _bidSlot;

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
        nonReentrant
        onlyHedera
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
    function repay(uint256 loanId, uint256 amt) external nonReentrant onlyHedera {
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
    function withdraw(uint256 loanId, uint256 amt) external nonReentrant onlyHedera {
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
    function updateMandate(uint256 loanId, Mandate calldata m) external nonReentrant onlyHedera {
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
    function depositReserve(uint256 loanId, uint256 amt) external nonReentrant onlyHedera {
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
    function topUp(uint256 loanId, uint256 amt) external nonReentrant onlyHedera {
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
    function withdrawReserve(uint256 loanId, uint256 amt) external nonReentrant onlyHedera {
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
    // Rescue_Round: open, commit, reveal (Requirements 3.6, 4.1-4.4, 7.1-7.8)
    // ---------------------------------------------------------------------

    /// @notice Mayday: opens a Rescue_Round for a loan with 1 ≤ HF < RESCUE_THRESHOLD. Anyone may
    ///         call (Requirement 4.1); the Watcher does so within seconds of the price move.
    /// @dev Snapshots Max_Rescue_Fee and Target_HF into the round and sets Loan.openRoundId, which
    ///      blocks updateMandate until the round ends (Requirement 3.6). Emits RoundOpened.
    ///      Reverts RoundAlreadyOpen (Requirement 4.3) or HealthFactorOutsideRescueBand
    ///      (Requirement 4.2).
    /// @return roundId The new round's id.
    function openRescueRound(uint256 loanId) external nonReentrant onlyHedera returns (uint256 roundId) {
        Loan storage loan = _loan(loanId);
        uint256 openId = loan.openRoundId;
        if (openId != 0) revert RoundAlreadyOpen(loanId, openId);
        uint256 hf = HFMath.healthFactor(loan.collateral, priceFeed.latestPrice(), loan.debt, LT);
        if (hf < HFMath.WAD || hf >= RESCUE_THRESHOLD) {
            revert HealthFactorOutsideRescueBand(hf, HFMath.WAD, RESCUE_THRESHOLD);
        }

        // Timestamps fit in uint64 until the year 584 billion, and the drand round is below endTime.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 openedAt = uint64(block.timestamp);
        uint64 endTime = openedAt + uint64(ROUND_DURATION);
        uint64 revealEnd = endTime + uint64(REVEAL_WINDOW);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 drandRound = uint64(drandRoundForEndTime(endTime));
        uint16 maxFeeBps = loan.mandate.maxRescueFeeBps;
        uint256 targetHF = loan.mandate.targetHF;

        roundId = ++roundCount;
        _rounds[roundId] = Round({
            loanId: loanId,
            kind: RoundKind.Rescue,
            state: RoundState.Open,
            finalized: false,
            bidCount: 0,
            winner: NO_WINNER,
            maxFeeBps: maxFeeBps,
            openedAt: openedAt,
            endTime: endTime,
            revealEnd: revealEnd,
            consentEnd: revealEnd + uint64(CONSENT_WINDOW),
            drandRound: drandRound,
            targetHF: targetHF
        });
        loan.openRoundId = roundId;

        emit RoundOpened(roundId, loanId, RoundKind.Rescue, endTime, drandRound, maxFeeBps, targetHF);
    }

    /// @notice Records the caller's Bid_Commitment before the round's endTime (Requirements 7.1, 7.2).
    /// @dev msg.sender is the bidder and the account that pays the repay if it wins. One commitment per
    ///      bidder, at most MAX_BIDS per round; the commit index is the tie-break order. The commitment
    ///      is bidCommitment(roundId, msg.sender, feeBps, salt); binding roundId and bidder into the
    ///      hash means a commitment copied from another round or another bidder can never be revealed.
    ///      Makes no external calls.
    ///
    ///      Known limit (testnet): a commitment costs only gas, so sybil accounts could fill all
    ///      MAX_BIDS slots and never reveal. The round then closes with NoValidBids, the mandate unlocks
    ///      and the loan can get a new round or fall to liquidation; no funds are at risk, but the
    ///      rescue is delayed. The mainnet roadmap adds a commit bond, refunded on reveal.
    /// @param commitment keccak256(abi.encode(roundId, bidder, uint16 feeBps, bytes32 salt)).
    function commit(uint256 roundId, bytes32 commitment) external onlyHedera {
        Round storage rd = _openRound(roundId);
        if (block.timestamp >= rd.endTime) revert BiddingClosed(roundId, rd.endTime);
        if (commitment == bytes32(0)) revert ZeroCommitment();
        if (_bidSlot[roundId][msg.sender] != 0) revert AlreadyCommitted(roundId, msg.sender);
        uint8 index = rd.bidCount;
        if (index >= MAX_BIDS) revert RoundFull(roundId, MAX_BIDS);

        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 committedAt = uint64(block.timestamp); // fits until the year 584 billion
        rd.bidCount = index + 1;
        _bidSlot[roundId][msg.sender] = uint256(index) + 1;
        _bids[roundId][index] = Bid({
            bidder: msg.sender,
            committedAt: committedAt,
            feeBps: 0,
            status: BidStatus.Committed,
            commitment: commitment
        });
        emit BidCommitted(roundId, msg.sender, index, commitment, committedAt);
    }

    /// @notice Reveals `bidder`'s bid. Anyone may call during [endTime, revealEnd) (Requirement 7.3),
    ///         typically the Settler after decrypting the public Bid_Topic at the drand round.
    /// @dev Requires bidCommitment(roundId, bidder, feeBps, salt) to equal the stored commitment
    ///      (Requirements 7.4, 7.5). The fee is stored as revealed even if it is above the round's cap;
    ///      finalize then excludes it as OverMaxFee. Makes no external calls.
    function reveal(uint256 roundId, address bidder, uint16 feeBps, bytes32 salt) external onlyHedera {
        Round storage rd = _openRound(roundId);
        if (block.timestamp < rd.endTime || block.timestamp >= rd.revealEnd) {
            revert NotInRevealWindow(roundId, block.timestamp, rd.endTime, rd.revealEnd);
        }
        uint256 slot = _bidSlot[roundId][bidder];
        if (slot == 0) revert NoCommitment(roundId, bidder);
        uint256 index;
        unchecked {
            index = slot - 1;
        }
        Bid storage b = _bids[roundId][index];
        if (b.status != BidStatus.Committed) revert AlreadyRevealed(roundId, bidder);
        if (bidCommitment(roundId, bidder, feeBps, salt) != b.commitment) revert CommitmentMismatch(roundId, bidder);

        b.feeBps = feeBps;
        b.status = BidStatus.Revealed;
        // forge-lint: disable-next-line(unsafe-typecast)
        emit BidRevealed(roundId, bidder, uint8(index), feeBps, msg.sender); // index < MAX_BIDS
        _closeRevealIfComplete(roundId, rd);
    }

    /// @dev Early close of the Reveal_Window: once bidding has ended (no new commitment is possible)
    ///      and every committed bid is revealed, waiting longer cannot change the outcome. The window
    ///      then ends now, and the Consent_Window (rescue) or permissionless settlement (liquidation)
    ///      starts at once. The Consent_Window keeps its full length. A round with an unrevealed bid
    ///      keeps the full 60 s window, so a slow honest revealer is never cut off.
    function _closeRevealIfComplete(uint256 roundId, Round storage rd) private {
        uint8 count = rd.bidCount; // <= MAX_BIDS
        for (uint8 i; i < count; ++i) {
            if (_bids[roundId][i].status == BidStatus.Committed) return;
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp);
        rd.revealEnd = nowTs;
        rd.consentEnd = rd.kind == RoundKind.Rescue ? nowTs + uint64(CONSENT_WINDOW) : nowTs;
        emit RevealWindowClosedEarly(roundId, nowTs, rd.consentEnd);
    }

    // ---------------------------------------------------------------------
    // Rescue_Round: winner, consent, settlement (Requirements 8.1-8.12)
    // ---------------------------------------------------------------------

    /// @notice Runs winner selection once the Reveal_Window has closed. Anyone may call; accept,
    ///         settleAuto and closeRound also run it implicitly.
    /// @dev Marks unrevealed bids Unrevealed and revealed bids above the snapshot cap OverMaxFee (each
    ///      with BidExcluded), then picks the lowest remaining fee, ties to the earliest commitment
    ///      (Requirements 7.8, 8.1, 8.2). Emits WinnerSelected, or closes the round with NoValidBids.
    function finalize(uint256 roundId) external nonReentrant onlyHedera {
        Round storage rd = _openRound(roundId);
        if (rd.finalized) revert AlreadyFinalized(roundId);
        if (block.timestamp < rd.revealEnd) revert RevealWindowOpen(roundId, rd.revealEnd);
        _finalize(roundId, rd);
    }

    /// @notice The borrower or Agent_Delegate accepts the winning rescue during [revealEnd, consentEnd)
    ///         (Requirement 8.3). This is the on-chain half of "land it".
    /// @dev Finalizes first if needed. Does not revert when the rescue cannot go ahead for a reason
    ///      the caller could not prevent; instead it records the outcome and returns false:
    ///      - no valid bid: the round closes (NoValidBids);
    ///      - the loan already recovered to Target_HF: the round closes (Recovered);
    ///      - the winner's repay transfer failed: the bid is marked Failed and the next-lowest valid
    ///        bid is offered with a new Consent_Window, so accept again (Requirement 8.9).
    ///      Reverts RescueBelowTarget or InsufficientCollateral if the settlement itself is unsafe.
    /// @return settled True if the rescue executed (RescueSettled was emitted).
    function accept(uint256 roundId) external nonReentrant onlyHedera returns (bool settled) {
        Round storage rd = _rescueRound(roundId);
        Loan storage loan = _loans[rd.loanId];
        if (msg.sender != loan.borrower) {
            address delegate = loan.mandate.delegate;
            if (delegate == address(0) || msg.sender != delegate) revert NotBorrowerOrDelegate(rd.loanId, msg.sender);
        }
        if (block.timestamp < rd.revealEnd || block.timestamp >= rd.consentEnd) {
            revert NotInConsentWindow(roundId, block.timestamp, rd.revealEnd, rd.consentEnd);
        }
        return _finalizeAndSettle(roundId, rd, loan, priceFeed.latestPrice());
    }

    /// @notice Settles without consent after the Consent_Window, when the mandate allows auto-accept and
    ///         the loan's HF is at or below Auto_Accept_HF (Requirement 8.4). Anyone may call.
    /// @dev Same outcomes and return value as accept. The mandate cannot change during the round, so
    ///      the live mandate is the one in force at opening.
    /// @return settled True if the rescue executed.
    function settleAuto(uint256 roundId) external nonReentrant onlyHedera returns (bool settled) {
        Round storage rd = _rescueRound(roundId);
        if (block.timestamp < rd.consentEnd) revert ConsentWindowOpen(roundId, rd.consentEnd);
        Loan storage loan = _loans[rd.loanId];
        uint256 price = priceFeed.latestPrice();
        uint256 hf = HFMath.healthFactor(loan.collateral, price, loan.debt, LT);
        if (!_autoAcceptApplies(loan.mandate, hf)) {
            revert AutoAcceptNotAllowed(roundId, loan.mandate.autoAccept, hf, loan.mandate.autoAcceptHF);
        }
        return _finalizeAndSettle(roundId, rd, loan, price);
    }

    /// @notice Closes a round with no settlement after the Consent_Window (Requirement 8.11). Anyone may
    ///         call. Clears Loan.openRoundId, which unlocks the mandate.
    /// @dev Finalizes first if needed (which may itself close the round with NoValidBids). While
    ///      auto-accept applies, reverts AutoAcceptPending until consentEnd + AUTO_SETTLE_GRACE so
    ///      settleAuto gets first go; after that the round can always be closed.
    function closeRound(uint256 roundId) external nonReentrant onlyHedera {
        Round storage rd = _rescueRound(roundId);
        uint256 consentEnd = rd.consentEnd;
        if (block.timestamp < consentEnd) revert ConsentWindowOpen(roundId, consentEnd);
        if (!rd.finalized) {
            _finalize(roundId, rd);
            if (rd.state != RoundState.Open) return;
        }
        Loan storage loan = _loans[rd.loanId];
        uint256 closableAt = consentEnd + AUTO_SETTLE_GRACE;
        if (block.timestamp < closableAt) {
            uint256 hf = HFMath.healthFactor(loan.collateral, priceFeed.latestPrice(), loan.debt, LT);
            if (_autoAcceptApplies(loan.mandate, hf)) revert AutoAcceptPending(roundId, closableAt);
        }
        _close(roundId, rd, CloseReason.ConsentExpired);
    }

    // ---------------------------------------------------------------------
    // Liquidation_Auction (Requirements 15, 16, 23.2)
    // ---------------------------------------------------------------------

    /// @notice Opens a sealed Liquidation_Auction for a loan with HF < 1 (Requirement 15.1). Anyone may
    ///         call. The loan must have no open round: a rescue round that expired without settling is
    ///         closed first with closeRound, which anyone may call.
    /// @dev Same 30 s commit and 60 s reveal windows as a rescue round, through the shared commit and
    ///      reveal (Requirement 15.3). A bid's `feeBps` is the liquidator's discount; the round's cap is
    ///      MAX_BONUS_BPS, so a revealed discount above Max_Bonus is excluded as OverMaxFee. There is no
    ///      Consent_Window: consentEnd = revealEnd and settlement is permissionless from revealEnd.
    ///      Sets Loan.openRoundId, which locks the mandate and blocks a rescue round until it ends.
    ///      Emits RoundOpened (kind Liquidation, so logs alone rebuild every round) and LiquidationOpened.
    /// @return roundId The new round's id, from the counter shared with rescue rounds.
    function openLiquidation(uint256 loanId) external nonReentrant onlyHedera returns (uint256 roundId) {
        Loan storage loan = _loan(loanId);
        uint256 openId = loan.openRoundId;
        if (openId != 0) revert RoundAlreadyOpen(loanId, openId);
        uint256 hf = HFMath.healthFactor(loan.collateral, priceFeed.latestPrice(), loan.debt, LT);
        if (hf >= HFMath.WAD) revert NotLiquidatable(loanId, hf);

        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 openedAt = uint64(block.timestamp); // fits until the year 584 billion
        uint64 endTime = openedAt + uint64(ROUND_DURATION);
        uint64 revealEnd = endTime + uint64(REVEAL_WINDOW);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 drandRound = uint64(drandRoundForEndTime(endTime)); // below endTime
        uint16 cap = uint16(MAX_BONUS_BPS);

        roundId = ++roundCount;
        _rounds[roundId] = Round({
            loanId: loanId,
            kind: RoundKind.Liquidation,
            state: RoundState.Open,
            finalized: false,
            bidCount: 0,
            winner: NO_WINNER,
            maxFeeBps: cap,
            openedAt: openedAt,
            endTime: endTime,
            revealEnd: revealEnd,
            consentEnd: revealEnd,
            drandRound: drandRound,
            targetHF: 0
        });
        loan.openRoundId = roundId;

        emit RoundOpened(roundId, loanId, RoundKind.Liquidation, endTime, drandRound, cap, 0);
        emit LiquidationOpened(roundId, loanId, endTime, drandRound, cap, hf);
    }

    /// @notice Settles a Liquidation_Auction with the winning bid. Anyone may call from revealEnd; no
    ///         consent is needed (Requirements 15.4, 15.5).
    /// @dev Finalizes first if needed: the lowest revealed discount at or below Max_Bonus wins, ties to
    ///      the earliest commitment. The winner repays the loan's whole debt R and receives
    ///      R · (1 + discount) of collateral; the rest of the Max_Bonus seizure,
    ///      R · (Max_Bonus − discount), goes back to the borrower in the same transaction, less the
    ///      protocol fee on Borrower_Refunds (HFMath.liquidationSplit, Requirements 15.6, 15.7, 23.2).
    ///      Collateral left over after the seizure stays in the loan, which now has no debt, so the
    ///      borrower can withdraw it.
    ///
    ///      If the winner's repay transfer fails, its bid is marked Failed (RescueBidFailed) and the next
    ///      best bid is tried in the same transaction. With no bid left this returns false and
    ///      backstopLiquidation becomes available. If the loan is no longer below HF 1 (price recovered,
    ///      debt repaid or a top-up), the round closes with Recovered and this returns false.
    /// @return settled True if the liquidation executed (LiquidationSettled was emitted).
    function settleLiquidation(uint256 roundId) external nonReentrant onlyHedera returns (bool settled) {
        (Round storage rd, Loan storage loan, uint256 price) = _liquidationRound(roundId);
        if (rd.state != RoundState.Open) return false;
        while (rd.winner != NO_WINNER) {
            if (_tryLiquidate(roundId, rd, loan, price)) return true;
        }
    }

    /// @notice Backstop_Liquidation (Requirement 16): when the auction ended with no valid bid, or every
    ///         winner's transfer failed, any account may liquidate at Max_Bonus. The caller repays the
    ///         whole debt and receives R · (1 + Max_Bonus) of collateral (capped at the loan's
    ///         collateral); the Borrower_Refund is 0 and BackstopLiquidation says so.
    /// @dev Reverts LiquidationHasWinner while a winning bid is still standing: call settleLiquidation,
    ///      which either settles it or marks it Failed. If the loan is no longer below HF 1 the round
    ///      closes with Recovered and this returns false. The caller must approve the debt first; a
    ///      failed pull reverts the whole call.
    /// @return liquidated True if the backstop executed.
    function backstopLiquidation(uint256 roundId) external nonReentrant onlyHedera returns (bool liquidated) {
        (Round storage rd, Loan storage loan, uint256 price) = _liquidationRound(roundId);
        if (rd.state != RoundState.Open) return false;
        if (rd.winner != NO_WINNER) revert LiquidationHasWinner(roundId, rd.winner);
        uint256 repay = loan.debt;
        (uint256 seized,,) = HFMath.liquidationSplit(loan.collateral, price, repay, MAX_BONUS_BPS, MAX_BONUS_BPS);
        uint256 loanId = rd.loanId;
        _applyLiquidation(rd, loan, repay, seized);
        emit BackstopLiquidation(roundId, loanId, msg.sender, repay, seized, 0);
        _pullToken(debtAsset, msg.sender, repay);
        _pushToken(collateralAsset, msg.sender, seized);
        return true;
    }

    // ---------------------------------------------------------------------
    // Owner
    // ---------------------------------------------------------------------

    /// @notice Adds `amt` of Test_Stablecoin lending liquidity from the owner. Owner only.
    function fundLiquidity(uint256 amt) external nonReentrant onlyHedera onlyOwner {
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

    /// @notice The full round record. Reverts RoundNotFound.
    function getRound(uint256 roundId) external view returns (Round memory) {
        return _round(roundId);
    }

    /// @notice Every bid in the round, in commit order (index i is the i-th commitment). Reverts
    ///         RoundNotFound.
    function getBids(uint256 roundId) external view returns (Bid[] memory bids) {
        uint256 count = _round(roundId).bidCount;
        bids = new Bid[](count);
        for (uint256 i; i < count; ++i) {
            bids[i] = _bids[roundId][i];
        }
    }

    /// @notice The round's phase for the UI and voice agent; see RoundPhase. Never reverts: an unknown
    ///         id is RoundPhase.None.
    function roundPhase(uint256 roundId) external view returns (RoundPhase) {
        Round storage rd = _rounds[roundId];
        RoundState state = rd.state;
        if (state == RoundState.None) return RoundPhase.None;
        if (state != RoundState.Open) return RoundPhase.Closed;
        if (block.timestamp < rd.endTime) return RoundPhase.Bidding;
        if (block.timestamp < rd.revealEnd) return RoundPhase.Revealing;
        if (rd.kind == RoundKind.Liquidation) return RoundPhase.Settling;
        if (block.timestamp >= rd.consentEnd) return RoundPhase.Closed;
        // Open and finalized implies a winner (finalize closes rounds without one).
        if (rd.finalized) return RoundPhase.Consent;
        (bool found,) = _bestBid(roundId, rd);
        return found ? RoundPhase.Consent : RoundPhase.Closed;
    }

    /// @notice The bid that wins right now: the stored winner once finalized, otherwise the bid
    ///         finalize would pick from the reveals so far. Backs the voice agent's "has a winner" check.
    /// @return found False if no bid qualifies (or the round does not exist).
    /// @return index The bid's index in getBids.
    /// @return bidder The bid's account.
    /// @return feeBps The bid's fee.
    function winningBid(uint256 roundId)
        external
        view
        returns (bool found, uint8 index, address bidder, uint16 feeBps)
    {
        Round storage rd = _rounds[roundId];
        if (rd.state == RoundState.None) return (false, NO_WINNER, address(0), 0);
        if (rd.finalized) {
            index = rd.winner;
            found = index != NO_WINNER;
        } else {
            (found, index) = _bestBid(roundId, rd);
        }
        if (found) {
            Bid storage b = _bids[roundId][index];
            bidder = b.bidder;
            feeBps = b.feeBps;
        }
    }

    /// @notice Test_Stablecoin a rescuer at `feeBps` would repay right now: the amount it must approve
    ///         to the pool. Uses the open round's Target_HF snapshot, else the mandate's Target_HF.
    /// @dev 0 if the loan is already at or above Target_HF. The live price moves the quote, so a rescuer
    ///      should approve with headroom. Reverts LoanNotFound.
    function repayQuote(uint256 loanId, uint256 feeBps) external view returns (uint256 repayAmount) {
        Loan storage loan = _loan(loanId);
        uint256 openId = loan.openRoundId;
        uint256 target = openId != 0 ? _rounds[openId].targetHF : loan.mandate.targetHF;
        return HFMath.rescueRepay(loan.collateral, priceFeed.latestPrice(), loan.debt, LT, target, feeBps);
    }

    /// @notice The Bid_Commitment for a bid: keccak256(abi.encode(roundId, bidder, feeBps, salt)).
    /// @dev Matches commitment() in packages/core/src/bidCodec.ts byte for byte. The bid kind is not
    ///      hashed; round ids are unique across kinds.
    function bidCommitment(uint256 roundId, address bidder, uint16 feeBps, bytes32 salt)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(roundId, bidder, feeBps, salt));
    }

    /// @notice The drand quicknet round published at or after `endTime`:
    ///         ceil((endTime − genesis) / period) + 1. Matches roundForEndTime in
    ///         packages/core/src/seal.ts. Reverts BeforeDrandGenesis if endTime < genesis.
    function drandRoundForEndTime(uint256 endTime) public pure returns (uint256) {
        if (endTime < DRAND_QUICKNET_GENESIS) revert BeforeDrandGenesis(endTime, DRAND_QUICKNET_GENESIS);
        return (endTime - DRAND_QUICKNET_GENESIS + DRAND_QUICKNET_PERIOD - 1) / DRAND_QUICKNET_PERIOD + 1;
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
    // Internal: rounds
    // ---------------------------------------------------------------------

    /// @dev Records unrevealed and over-cap bids as excluded, then selects the winner in the same pass:
    ///      the lowest fee among Revealed bids at or below the cap. Iterating in commit order with a
    ///      strict `<` gives ties to the earliest commitment. Closes a rescue round if nothing qualifies;
    ///      a liquidation round stays Open with no winner, ready for backstopLiquidation.
    function _finalize(uint256 roundId, Round storage rd) private {
        rd.finalized = true;
        uint8 count = rd.bidCount; // ≤ MAX_BIDS
        uint256 cap = rd.maxFeeBps;
        uint8 best = NO_WINNER;
        uint256 bestFee = type(uint256).max;
        for (uint8 i; i < count; ++i) {
            Bid storage b = _bids[roundId][i];
            BidStatus status = b.status;
            if (status == BidStatus.Committed) {
                b.status = BidStatus.Unrevealed;
                emit BidExcluded(roundId, b.bidder, i, BidStatus.Unrevealed);
            } else if (status == BidStatus.Revealed) {
                uint256 fee = b.feeBps;
                if (fee > cap) {
                    b.status = BidStatus.OverMaxFee;
                    emit BidExcluded(roundId, b.bidder, i, BidStatus.OverMaxFee);
                } else if (fee < bestFee) {
                    best = i;
                    bestFee = fee;
                }
            }
        }
        if (best == NO_WINNER) {
            // A liquidation with no valid bid stays Open for backstopLiquidation (Requirement 16.1).
            if (rd.kind == RoundKind.Rescue) _close(roundId, rd, CloseReason.NoValidBids);
            return;
        }
        rd.winner = best;
        Bid storage w = _bids[roundId][best];
        emit WinnerSelected(roundId, w.bidder, best, w.feeBps, rd.consentEnd);
    }

    /// @dev The bid finalize would pick now: lowest fee among Revealed bids at or below the cap, ties
    ///      to the earliest. Also used after a failure, when Failed bids are no longer Revealed.
    function _bestBid(uint256 roundId, Round storage rd) private view returns (bool found, uint8 index) {
        uint8 count = rd.bidCount; // ≤ MAX_BIDS
        uint256 cap = rd.maxFeeBps;
        uint256 bestFee = type(uint256).max;
        for (uint8 i; i < count; ++i) {
            Bid storage b = _bids[roundId][i];
            if (b.status != BidStatus.Revealed) continue;
            uint256 fee = b.feeBps;
            if (fee <= cap && fee < bestFee) {
                found = true;
                index = i;
                bestFee = fee;
            }
        }
    }

    /// @dev Finalizes if needed, then settles the winner. Returns false if the round closed or the
    ///      winner failed instead.
    function _finalizeAndSettle(uint256 roundId, Round storage rd, Loan storage loan, uint256 price)
        private
        returns (bool)
    {
        if (!rd.finalized) {
            _finalize(roundId, rd);
            if (rd.state != RoundState.Open) return false;
        }
        return _settle(roundId, rd, loan, price);
    }

    /// @dev Rescue_Settlement (Requirements 8.5-8.10, 8.12, 23.2).
    ///      1. r = rescueRepay(C, p, D, LT, snapshot Target_HF, winning fee), from live state. r == 0
    ///         means the loan is already at or above target: close with Recovered.
    ///      2. out = collateralOut(r, fee, p). Check out ≤ C and HF after ≥ Target_HF before any call.
    ///      3. Pull r from the winner. On failure: mark Failed, offer the next bid, return false.
    ///      4. Effects, then pay out. The protocol fee is a share of the fee portion only:
    ///         feePortion = out − collateralOut(r, 0, p), the collateral above the repay's value.
    ///         The rescuer gets out − protocolFee, feeRecipient gets protocolFee, so collateral removed
    ///         from the loan equals collateral paid out exactly (Requirement 8.8).
    function _settle(uint256 roundId, Round storage rd, Loan storage loan, uint256 price) private returns (bool) {
        Bid storage b = _bids[roundId][rd.winner];
        RescueAmounts memory a = _rescueAmounts(loan, b, rd.targetHF, price);
        if (a.repay == 0) {
            _close(roundId, rd, CloseReason.Recovered);
            return false;
        }

        {
            (bool pulled, bytes memory reason) = _tryPullToken(debtAsset, a.winner, a.repay);
            if (!pulled) {
                b.status = BidStatus.Failed;
                emit RescueBidFailed(roundId, a.winner, rd.winner, a.feeBps, reason);
                _offerNextBid(roundId, rd);
                return false;
            }
        }

        (, uint256 protocolFee) = _takeProtocolFee(FeeKind.RescueFee, a.feePortion);
        loan.collateral = a.collateralAfter;
        loan.debt = a.debtAfter;
        loan.openRoundId = 0;
        rd.state = RoundState.Settled;
        unchecked {
            totalCollateral -= a.out; // totalCollateral ≥ loan collateral ≥ out
            totalDebt -= a.repay; // totalDebt ≥ loan debt ≥ repay
        }
        _payRescue(roundId, rd.loanId, a, protocolFee);
        return true;
    }

    /// @dev Steps 1 and 2 of _settle: the repay, the collateral out and the fee portion, with the
    ///      collateral and Target_HF checks. Returns repay == 0 if the loan is already at target.
    function _rescueAmounts(Loan storage loan, Bid storage b, uint256 targetHF, uint256 price)
        private
        view
        returns (RescueAmounts memory a)
    {
        a.winner = b.bidder;
        a.feeBps = b.feeBps;
        uint256 collateral = loan.collateral;
        uint256 debt = loan.debt;
        a.repay = HFMath.rescueRepay(collateral, price, debt, LT, targetHF, a.feeBps);
        if (a.repay == 0) return a;

        a.out = HFMath.collateralOut(a.repay, a.feeBps, price);
        if (a.out > collateral) revert InsufficientCollateral(a.out, collateral);
        unchecked {
            a.collateralAfter = collateral - a.out; // checked above
            a.debtAfter = debt - a.repay; // rescueRepay caps at debt
        }
        uint256 hfAfter = HFMath.healthFactor(a.collateralAfter, price, a.debtAfter, LT);
        if (hfAfter < targetHF) revert RescueBelowTarget(hfAfter, targetHF);
        // collateralOut is monotonic in the fee, so out ≥ the fee-free payout and this cannot underflow.
        a.feePortion = a.out - HFMath.collateralOut(a.repay, 0, price);
    }

    /// @dev Step 4 of _settle, after all effects: emits RescueSettled and sends the collateral.
    function _payRescue(uint256 roundId, uint256 loanId, RescueAmounts memory a, uint256 protocolFee) private {
        emit RescueSettled(roundId, loanId, a.winner, a.feeBps, a.repay, a.out, protocolFee);
        unchecked {
            _pushToken(collateralAsset, a.winner, a.out - protocolFee); // protocolFee ≤ feePortion ≤ out
        }
        if (protocolFee != 0) _pushToken(collateralAsset, feeRecipient, protocolFee);
    }

    /// @dev After a failed winner: offer the next-lowest valid bid with a fresh Consent_Window under the
    ///      same consent rules (Requirement 8.9), or close with AllBidsFailed.
    function _offerNextBid(uint256 roundId, Round storage rd) private {
        (bool found, uint8 next) = _bestBid(roundId, rd);
        if (!found) {
            rd.winner = NO_WINNER;
            _close(roundId, rd, CloseReason.AllBidsFailed);
            return;
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 consentEnd = uint64(block.timestamp + CONSENT_WINDOW); // fits until the year 584 billion
        rd.winner = next;
        rd.consentEnd = consentEnd;
        Bid storage b = _bids[roundId][next];
        emit WinnerSelected(roundId, b.bidder, next, b.feeBps, consentEnd);
    }

    /// @dev Ends the round with no settlement and unlocks the mandate.
    function _close(uint256 roundId, Round storage rd, CloseReason reason) private {
        rd.state = RoundState.Closed;
        uint256 loanId = rd.loanId;
        _loans[loanId].openRoundId = 0;
        emit RoundClosed(roundId, loanId, reason);
    }

    /// @dev Auto-accept applies when the mandate allows it and HF ≤ Auto_Accept_HF (Requirement 8.4).
    function _autoAcceptApplies(Mandate storage m, uint256 hf) private view returns (bool) {
        return m.autoAccept && hf <= m.autoAcceptHF;
    }

    /// @dev The round, or RoundNotFound.
    function _round(uint256 roundId) internal view returns (Round storage rd) {
        rd = _rounds[roundId];
        if (rd.state == RoundState.None) revert RoundNotFound(roundId);
    }

    /// @dev The round if it is Open, else RoundNotFound / RoundNotOpen.
    function _openRound(uint256 roundId) internal view returns (Round storage rd) {
        rd = _round(roundId);
        if (rd.state != RoundState.Open) revert RoundNotOpen(roundId, rd.state);
    }

    /// @dev The round if it is an Open rescue round.
    function _rescueRound(uint256 roundId) internal view returns (Round storage rd) {
        rd = _openRound(roundId);
        if (rd.kind != RoundKind.Rescue) revert NotRescueRound(roundId);
    }

    /// @dev Shared entry checks for settleLiquidation and backstopLiquidation: an Open liquidation
    ///      round, at or after revealEnd. Finalizes if needed. If the loan is no longer below HF 1 at
    ///      the live price, closes the round with Recovered (the caller sees state != Open).
    function _liquidationRound(uint256 roundId)
        private
        returns (Round storage rd, Loan storage loan, uint256 price)
    {
        rd = _openRound(roundId);
        if (rd.kind != RoundKind.Liquidation) revert NotLiquidationRound(roundId);
        if (block.timestamp < rd.revealEnd) revert RevealWindowOpen(roundId, rd.revealEnd);
        if (!rd.finalized) _finalize(roundId, rd);
        loan = _loans[rd.loanId];
        price = priceFeed.latestPrice();
        if (HFMath.healthFactor(loan.collateral, price, loan.debt, LT) >= HFMath.WAD) {
            _close(roundId, rd, CloseReason.Recovered);
        }
    }

    /// @dev One settlement attempt with the current winner (Requirements 15.4-15.7, 23.2).
    ///      Amounts come from HFMath.liquidationSplit at the live price, repaying the whole debt. The repay
    ///      pull runs first because it decides the branch. On success: protocol fee on the refund,
    ///      effects, LiquidationSettled, then winner, borrower and feeRecipient are paid, so the loan
    ///      loses exactly `seized`. On failure: the bid is marked Failed and the next best bid becomes
    ///      the winner (or NO_WINNER), and this returns false.
    function _tryLiquidate(uint256 roundId, Round storage rd, Loan storage loan, uint256 price)
        private
        returns (bool)
    {
        uint8 index = rd.winner;
        Bid storage b = _bids[roundId][index];
        LiquidationAmounts memory a;
        a.winner = b.bidder;
        a.discountBps = b.feeBps;
        a.repay = loan.debt;
        (a.seized, a.toWinner, a.refund) =
            HFMath.liquidationSplit(loan.collateral, price, a.repay, MAX_BONUS_BPS, a.discountBps);

        (bool pulled, bytes memory reason) = _tryPullToken(debtAsset, a.winner, a.repay);
        if (!pulled) {
            b.status = BidStatus.Failed;
            emit RescueBidFailed(roundId, a.winner, index, a.discountBps, reason);
            _nextLiquidationWinner(roundId, rd);
            return false;
        }

        (uint256 netRefund, uint256 protocolFee) = _takeProtocolFee(FeeKind.BorrowerRefund, a.refund);
        uint256 loanId = rd.loanId;
        _applyLiquidation(rd, loan, a.repay, a.seized);
        emit LiquidationSettled(
            roundId, loanId, a.winner, a.discountBps, a.repay, a.seized, netRefund, protocolFee
        );
        _pushToken(collateralAsset, a.winner, a.toWinner);
        if (netRefund != 0) _pushToken(collateralAsset, loan.borrower, netRefund);
        if (protocolFee != 0) _pushToken(collateralAsset, feeRecipient, protocolFee);
        return true;
    }

    /// @dev After a failed liquidation winner: the next best valid bid wins (no consent window, so it is
    ///      tried in the same transaction), or NO_WINNER, which opens the backstop.
    function _nextLiquidationWinner(uint256 roundId, Round storage rd) private {
        (bool found, uint8 next) = _bestBid(roundId, rd);
        if (!found) {
            rd.winner = NO_WINNER;
            return;
        }
        rd.winner = next;
        Bid storage nb = _bids[roundId][next];
        emit WinnerSelected(roundId, nb.bidder, next, nb.feeBps, rd.consentEnd);
    }

    /// @dev Effects of a liquidation, before any token moves: the whole debt is repaid, `seized` leaves
    ///      the loan, the round settles and the mandate unlocks.
    function _applyLiquidation(Round storage rd, Loan storage loan, uint256 repay, uint256 seized) private {
        loan.collateral -= seized; // liquidationSplit caps seized at the loan's collateral
        loan.debt = 0;
        loan.openRoundId = 0;
        rd.state = RoundState.Settled;
        unchecked {
            totalCollateral -= seized; // totalCollateral ≥ loan collateral ≥ seized
            totalDebt -= repay; // totalDebt ≥ loan debt == repay
        }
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

    /// @dev transferFrom(from, pool, amount) that reports failure instead of reverting, so a rescuer
    ///      that cannot pay is skipped rather than blocking the round (Requirement 8.9). Success has the
    ///      same meaning as in _callToken (no return data from a contract, or a true word).
    ///      Gas griefing guard: if the call failed and at most 1/63 of the gas is left, the token ran out
    ///      of gas (EIP-150 keeps 1/64 back), so revert the whole transaction rather than blame the
    ///      bidder. A genuine token revert returns with most of the gas unspent.
    /// @return ok True if the tokens moved.
    /// @return reason The token's return or revert data, for RescueBidFailed.
    function _tryPullToken(IERC20Minimal token, address from, uint256 amount)
        private
        returns (bool ok, bytes memory reason)
    {
        uint256 gasBefore = gasleft();
        (bool success, bytes memory ret) =
            address(token).call(abi.encodeCall(IERC20Minimal.transferFrom, (from, address(this), amount)));
        if (!success) {
            if (gasleft() <= gasBefore / 63) revert InsufficientGasForTransfer();
            return (false, ret);
        }
        if (ret.length == 0) return (address(token).code.length != 0, ret);
        // Compare the first word with 1 rather than abi.decode as bool, which would revert on junk.
        return (ret.length >= 32 && abi.decode(ret, (uint256)) == 1, ret);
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
