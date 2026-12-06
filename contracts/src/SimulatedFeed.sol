// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPriceFeed} from "./IPriceFeed.sol";

/// @title SimulatedFeed
/// @notice LABELLED SIMULATION. This is an owner-set test price, not a market price.
///         isSimulated() always returns true, and the Cockpit_UI must show "Simulated price" next to
///         every price and Health_Factor read from this feed, and "Crash simulation" while
///         crashActive() is true (Requirements 2.3, 2.5, 2.6).
/// @dev Used when Pyth is unreachable and for Judge_Mode markets. Prices are Test_Stablecoin per
///      1 collateral unit, 1e18 fixed point.
///
///      Two modes:
///      - Static: latestPrice() returns the last value passed to the constructor or setPrice().
///      - Crash simulation: startCrash() records a start price, a target price and a duration. From
///        that block on, latestPrice() moves linearly with block.timestamp from the start price to the
///        target price over [crashStart, crashEnd], then holds at the target. One owner transaction
///        drives the whole path, so no price-push loop is needed and every value is reproducible from
///        the CrashStarted event alone.
///
///      setPrice() cancels any crash in progress. Calling startCrash() during a crash replaces it.
///      Rounding is toward the start price, so the path is monotonic and never leaves
///      [min(start, target), max(start, target)].
contract SimulatedFeed is IPriceFeed {
    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    /// @notice The caller is not the feed owner.
    error NotOwner();
    /// @notice A price of zero was supplied. A zero price would make every loan look worthless.
    error ZeroPrice();
    /// @notice A crash duration of zero was supplied. Use setPrice() for an instant change.
    error ZeroDuration();
    /// @notice Ownership cannot move to the zero address (it would lock the feed forever).
    error ZeroAddress();

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    /// @notice Emitted when the owner sets a static price (also at deployment).
    event PriceSet(uint256 priceWad);
    /// @notice Emitted when the owner starts a crash simulation.
    /// @param startPriceWad Price at `startTime`.
    /// @param targetPriceWad Price at `startTime + duration` and afterwards.
    /// @param startTime block.timestamp of the startCrash transaction.
    /// @param duration Length of the linear path, in seconds.
    event CrashStarted(uint256 startPriceWad, uint256 targetPriceWad, uint256 startTime, uint256 duration);
    /// @notice Emitted when ownership moves (also at deployment, from the zero address).
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------

    /// @notice The only account allowed to change the price.
    address public owner;

    /// @notice Start of the current crash path (block.timestamp), or 0 if no crash is set.
    uint64 public crashStart;
    /// @notice End of the current crash path; the price holds at targetPrice from here on. 0 if none.
    uint64 public crashEnd;
    /// @notice Price at crashStart, 1e18 fixed point. 0 if no crash is set.
    uint256 public startPrice;
    /// @notice Price at and after crashEnd, 1e18 fixed point. 0 if no crash is set.
    uint256 public targetPrice;

    /// @dev Price returned outside an active crash. startCrash() sets it to the target, so the
    ///      hold after crashEnd needs no extra branch.
    uint256 private _price;

    // ---------------------------------------------------------------------
    // Constructor and modifiers
    // ---------------------------------------------------------------------

    /// @notice Deploys the feed with a static price and makes the deployer the owner.
    /// @param initialPriceWad Starting price, 1e18 fixed point. Must be non-zero.
    constructor(uint256 initialPriceWad) {
        if (initialPriceWad == 0) revert ZeroPrice();
        owner = msg.sender;
        _price = initialPriceWad;
        emit OwnershipTransferred(address(0), msg.sender);
        emit PriceSet(initialPriceWad);
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    // ---------------------------------------------------------------------
    // Owner actions
    // ---------------------------------------------------------------------

    /// @notice Sets a static price and cancels any crash simulation. Owner only.
    /// @param priceWad New price, 1e18 fixed point. Must be non-zero.
    function setPrice(uint256 priceWad) external onlyOwner {
        if (priceWad == 0) revert ZeroPrice();
        _price = priceWad;
        delete crashStart;
        delete crashEnd;
        delete startPrice;
        delete targetPrice;
        emit PriceSet(priceWad);
    }

    /// @notice Starts a crash simulation from now. Owner only. Replaces any crash in progress.
    /// @dev The price moves linearly from `startPriceWad` to `targetPriceWad` over
    ///      [block.timestamp, block.timestamp + duration], then holds at `targetPriceWad`.
    ///      A target above the start gives a rising path; the maths is symmetric.
    /// @param startPriceWad Price at the start of the path. Must be non-zero.
    /// @param targetPriceWad Price at the end of the path and afterwards. Must be non-zero.
    /// @param duration Path length in seconds. Must be non-zero.
    function startCrash(uint256 startPriceWad, uint256 targetPriceWad, uint64 duration) external onlyOwner {
        if (startPriceWad == 0 || targetPriceWad == 0) revert ZeroPrice();
        if (duration == 0) revert ZeroDuration();
        uint64 start = uint64(block.timestamp);
        crashStart = start;
        crashEnd = start + duration; // checked: reverts if the end time does not fit in uint64
        startPrice = startPriceWad;
        targetPrice = targetPriceWad;
        _price = targetPriceWad;
        emit CrashStarted(startPriceWad, targetPriceWad, start, duration);
    }

    /// @notice Hands the feed to a new owner. Owner only.
    /// @param newOwner The new owner. Must be non-zero.
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IPriceFeed
    /// @dev During a crash: start + (target - start) * elapsed / duration, computed without overflow
    ///      for any uint256 prices and rounded toward the start price.
    function latestPrice() external view returns (uint256 priceWad) {
        if (!crashActive()) return _price;

        // A read can run against a block timestamped before the crash transaction (the JSON-RPC relay
        // simulates calls on its latest known block). Before the start, the crash has not moved yet.
        if (block.timestamp <= crashStart) return startPrice;
        uint256 elapsed = block.timestamp - crashStart;
        uint256 duration = crashEnd - crashStart;
        uint256 from = startPrice;
        uint256 to = targetPrice;

        if (to < from) return from - _scale(from - to, elapsed, duration);
        return from + _scale(to - from, elapsed, duration);
    }

    /// @inheritdoc IPriceFeed
    /// @dev Always true. Every price from this contract is simulated and must be labelled.
    function isSimulated() external pure returns (bool) {
        return true;
    }

    /// @notice True from crashStart until (not including) crashEnd. Drives the "Crash simulation" label.
    /// @dev After crashEnd the price holds at targetPrice and this returns false.
    function crashActive() public view returns (bool) {
        return crashEnd != 0 && block.timestamp < crashEnd;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    /// @dev floor(diff * elapsed / duration) for elapsed < duration < 2^64, without overflow.
    ///      Split diff = q * duration + r: the result is q * elapsed + floor(r * elapsed / duration).
    ///      q * elapsed <= diff, and r * elapsed < 2^128, so neither term can overflow.
    function _scale(uint256 diff, uint256 elapsed, uint256 duration) private pure returns (uint256) {
        return (diff / duration) * elapsed + ((diff % duration) * elapsed) / duration;
    }
}
