// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LendingPool, IERC20Minimal} from "../../src/LendingPool.sol";
import {IPriceFeed} from "../../src/IPriceFeed.sol";

/// @notice Test-only harness that exposes LendingPool internals. Never deployed.
contract LendingPoolHarness is LendingPool {
    constructor(IERC20Minimal collateralAsset_, IERC20Minimal debtAsset_, IPriceFeed priceFeed_, address owner_)
        LendingPool(collateralAsset_, debtAsset_, priceFeed_, owner_)
    {}

    /// @notice External wrapper around the internal protocol fee split.
    function takeProtocolFee(FeeKind kind, uint256 amount) external returns (uint256 net, uint256 fee) {
        return _takeProtocolFee(kind, amount);
    }

    /// @notice Sets Loan.openRoundId directly so mandate-lock tests do not need a full round.
    ///         LendingPoolRounds.t.sol covers the real openRescueRound path.
    function setOpenRoundId(uint256 loanId, uint256 roundId) external {
        _loan(loanId).openRoundId = roundId;
    }
}
