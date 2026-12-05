// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
interface IPriceFeed {
    /// @return priceWad collateral price in Test_Stablecoin per 1 collateral unit, 1e18 fixed point
    function latestPrice() external view returns (uint256 priceWad);
    function isSimulated() external view returns (bool);
}
