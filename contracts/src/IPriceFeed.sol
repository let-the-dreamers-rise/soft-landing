// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
/// @notice Price source for the LendingPool.
interface IPriceFeed {
    /// @return priceWad collateral price in Test_Stablecoin per 1 collateral unit, 1e18 fixed point
    function latestPrice() external view returns (uint256 priceWad);
    /// @return true if the price is simulated (must be labelled in the UI)
    function isSimulated() external view returns (bool);
}
