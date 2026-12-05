// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {TestTokenFaucet} from "../src/TestTokenFaucet.sol";

/// @title DeployTest
/// @notice Runs script/Deploy.s.sol end to end under chain id 296 (Task 4.5, Requirements 1.6, 24.2, 24.3):
///         every contract deployed and wired, faucet and pool funded, ownership on the deployer key, and the
///         deployment JSON readable with the exact addresses.
contract DeployTest is Test {
    /// @dev Anvil's first well-known test key. Never funded on any real network.
    string internal constant KEY_HEX = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

    string internal path;

    function setUp() public {
        vm.chainId(296);
        // Write to a scratch file so the test never overwrites the real deployments/testnet.json.
        path = string.concat(vm.projectRoot(), "/../deployments/.deploy-test.json");
        vm.setEnv("EVM_PRIVATE_KEY", KEY_HEX);
        vm.setEnv("DEPLOYMENTS_FILE", path);
    }

    function test_Run_DeploysFundsAndWritesJson() public {
        Deploy script = new Deploy();
        Deploy.Deployment memory d = script.run();
        address deployer = vm.addr(vm.parseUint(KEY_HEX));

        // Ownership: the deployer key owns everything, so the services can mint, crash the feed, and run the pool.
        assertEq(d.deployer, deployer);
        assertEq(d.tbtc.owner(), deployer);
        assertEq(d.tusd.owner(), deployer);
        assertEq(d.feed.owner(), deployer);
        assertEq(d.pool.owner(), deployer);
        assertEq(d.faucet.owner(), deployer);

        // Wiring.
        assertEq(d.tbtc.symbol(), "tBTC");
        assertEq(d.tusd.symbol(), "tUSD");
        assertEq(address(d.pool.collateralAsset()), address(d.tbtc));
        assertEq(address(d.pool.debtAsset()), address(d.tusd));
        assertEq(address(d.pool.priceFeed()), address(d.feed));
        assertEq(address(d.faucet.token()), address(d.tbtc));

        // Parameters and funding.
        assertEq(d.feed.latestPrice(), 60_000e18);
        assertTrue(d.feed.isSimulated(), "feed must be labelled simulated");
        assertEq(d.pool.availableLiquidity(), script.POOL_LIQUIDITY());
        assertEq(d.tbtc.balanceOf(address(d.faucet)), script.FAUCET_FUNDING());
        assertEq(d.faucet.claimAmount(), script.FAUCET_CLAIM());

        // A visitor's own wallet can claim tBTC once, then has to wait 24 hours (Requirements 24.2, 24.3).
        address visitor = makeAddr("visitor");
        vm.prank(visitor);
        d.faucet.claim();
        assertEq(d.tbtc.balanceOf(visitor), script.FAUCET_CLAIM());
        vm.prank(visitor);
        vm.expectRevert(abi.encodeWithSelector(TestTokenFaucet.ClaimTooSoon.selector, block.timestamp + 24 hours));
        d.faucet.claim();

        // The JSON holds the same addresses, so packages/core and the UI read the real deployment.
        string memory json = vm.readFile(path);
        assertEq(vm.parseJsonUint(json, ".chainId"), 296);
        assertEq(vm.parseJsonAddress(json, ".deployer"), deployer);
        assertEq(vm.parseJsonAddress(json, ".contracts.tBTC"), address(d.tbtc));
        assertEq(vm.parseJsonAddress(json, ".contracts.tUSD"), address(d.tusd));
        assertEq(vm.parseJsonAddress(json, ".contracts.SimulatedFeed"), address(d.feed));
        assertEq(vm.parseJsonAddress(json, ".contracts.LendingPool"), address(d.pool));
        assertEq(vm.parseJsonAddress(json, ".contracts.TestTokenFaucet"), address(d.faucet));
        assertEq(vm.parseJsonString(json, ".params.initialPriceWad"), vm.toString(uint256(60_000e18)));
        assertEq(vm.parseJsonString(json, ".params.poolLiquidity"), vm.toString(script.POOL_LIQUIDITY()));
        vm.removeFile(path);
    }

    function test_RevertWhen_NotHederaTestnet() public {
        vm.chainId(1);
        Deploy script = new Deploy();
        vm.expectRevert(abi.encodeWithSelector(Deploy.WrongChain.selector, 1));
        script.run();
    }
}
