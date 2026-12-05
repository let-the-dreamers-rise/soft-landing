// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Deploys the Soft Landing market to Hedera testnet (EVM chain id 296) through the hashio JSON-RPC relay and
// writes every address to deployments/testnet.json (repo root). Task 4.5, Requirements 1.6, 24.2, 24.3.
//
// Run from contracts/, with EVM_PRIVATE_KEY (0x-prefixed ECDSA key of a funded Hedera testnet account) in the env:
//
//   forge script script/Deploy.s.sol --rpc-url https://testnet.hashio.io/api --broadcast --slow
//
// Notes for hashio:
// - No --legacy and no --with-gas-price are needed. The relay accepts EIP-1559 (type 2) transactions and answers
//   eth_gasPrice / eth_feeHistory with the network's fixed gas price, which forge reads on its own.
// - --slow sends one transaction at a time and waits for its receipt. The relay can reject a burst of
//   transactions with consecutive nonces, and the mints below must land after the token deploys.
// - Hedera charges at least 80 % of the gas limit, so forge's default 130 % estimate overpays a little. Add
//   --gas-estimate-multiplier 110 to keep more test HBAR. A full deploy costs a few test HBAR.
// - Source verification (HashScan reads Sourcify), per contract:
//     forge verify-contract <address> src/LendingPool.sol:LendingPool --chain-id 296 \
//       --verifier sourcify --verifier-url https://server-verify.hashscan.io/
//
// Every token here is a test token with no real value, and SimulatedFeed is a LABELLED SIMULATION: an
// owner-set price, not a market price. The JSON marks both.

import {Script} from "forge-std/Script.sol";
import {TestToken} from "../src/TestToken.sol";
import {SimulatedFeed} from "../src/SimulatedFeed.sol";
import {LendingPool, IERC20Minimal} from "../src/LendingPool.sol";
import {TestTokenFaucet, IFaucetToken} from "../src/TestTokenFaucet.sol";

/// @title Deploy
/// @notice Deploys tBTC, tUSD, SimulatedFeed, LendingPool and the tBTC TestTokenFaucet, funds the faucet and the
///         pool by minting, and records the result in deployments/testnet.json.
contract Deploy is Script {
    /// @notice Hedera testnet EVM chain id. The script refuses to run anywhere else.
    uint256 public constant HEDERA_TESTNET_CHAIN_ID = 296;

    /// @notice Starting SimulatedFeed price: 60,000 tUSD per tBTC, 1e18 fixed point.
    uint256 public constant INITIAL_PRICE = 60_000e18;

    /// @notice tBTC sent per faucet claim (once per account per 24 hours).
    uint256 public constant FAUCET_CLAIM = 1e18;

    /// @notice tBTC minted into the faucet at deploy time (1,000 claims).
    uint256 public constant FAUCET_FUNDING = 1_000e18;

    /// @notice tUSD lending liquidity minted into the pool at deploy time.
    uint256 public constant POOL_LIQUIDITY = 1_000_000e18;

    /// @notice The script ran on a chain other than Hedera testnet.
    error WrongChain(uint256 chainId);

    /// @notice Everything one deploy produced.
    struct Deployment {
        address deployer;
        TestToken tbtc;
        TestToken tusd;
        SimulatedFeed feed;
        LendingPool pool;
        TestTokenFaucet faucet;
    }

    /// @notice Entry point for `forge script`. Broadcasts from EVM_PRIVATE_KEY and writes the deployment file.
    /// @dev DEPLOYMENTS_FILE overrides the output path (the deploy test uses it to avoid touching testnet.json).
    function run() external returns (Deployment memory d) {
        _requireHedera();
        uint256 key = vm.envUint("EVM_PRIVATE_KEY");
        address deployer = vm.addr(key);

        vm.startBroadcast(key);
        d = deploy(deployer);
        vm.stopBroadcast();

        string memory path =
            vm.envOr("DEPLOYMENTS_FILE", string.concat(vm.projectRoot(), "/../deployments/testnet.json"));
        write(d, path);
    }

    /// @notice Deploys and funds the market. `deployer` owns the pool and the faucet; the tokens and the feed are
    ///         owned by the account that sends the creates (the broadcaster under `forge script`).
    function deploy(address deployer) public returns (Deployment memory d) {
        _requireHedera();
        d.deployer = deployer;
        d.tbtc = new TestToken("Test Bitcoin", "tBTC");
        d.tusd = new TestToken("Test USD", "tUSD");
        d.feed = new SimulatedFeed(INITIAL_PRICE);
        d.pool = new LendingPool(IERC20Minimal(address(d.tbtc)), IERC20Minimal(address(d.tusd)), d.feed, deployer);
        d.faucet = new TestTokenFaucet(IFaucetToken(address(d.tbtc)), FAUCET_CLAIM, deployer);

        // The faucet never mints; it hands out this pre-minted balance (Requirement 24.2).
        d.tbtc.mint(address(d.faucet), FAUCET_FUNDING);
        // Lending liquidity is the pool's tUSD balance (LendingPool.availableLiquidity).
        d.tusd.mint(address(d.pool), POOL_LIQUIDITY);
    }

    /// @notice Writes `d` to `path` as JSON. Token amounts are decimal strings so JavaScript reads them exactly.
    function write(Deployment memory d, string memory path) public {
        string memory c = "contracts";
        vm.serializeAddress(c, "tBTC", address(d.tbtc));
        vm.serializeAddress(c, "tUSD", address(d.tusd));
        vm.serializeAddress(c, "SimulatedFeed", address(d.feed));
        vm.serializeAddress(c, "LendingPool", address(d.pool));
        string memory contractsJson = vm.serializeAddress(c, "TestTokenFaucet", address(d.faucet));

        string memory p = "params";
        vm.serializeString(p, "initialPriceWad", vm.toString(INITIAL_PRICE));
        vm.serializeString(p, "faucetClaimAmount", vm.toString(FAUCET_CLAIM));
        vm.serializeString(p, "faucetFunding", vm.toString(FAUCET_FUNDING));
        string memory paramsJson = vm.serializeString(p, "poolLiquidity", vm.toString(POOL_LIQUIDITY));

        string memory s = "simulated";
        vm.serializeString(s, "SimulatedFeed", "Owner-set test price, not a market price. Label it in the UI.");
        string memory simulatedJson =
            vm.serializeString(s, "tokens", "tBTC and tUSD are test tokens with no real value.");

        string memory r = "root";
        vm.serializeString(r, "network", "hedera-testnet");
        vm.serializeUint(r, "chainId", block.chainid);
        vm.serializeString(r, "rpcUrl", "https://testnet.hashio.io/api");
        vm.serializeString(r, "explorer", "https://hashscan.io/testnet");
        vm.serializeAddress(r, "deployer", d.deployer);
        vm.serializeUint(r, "deployedAtBlock", block.number);
        vm.serializeUint(r, "deployedAtTimestamp", block.timestamp);
        vm.serializeString(r, "contracts", contractsJson);
        vm.serializeString(r, "params", paramsJson);
        string memory json = vm.serializeString(r, "simulated", simulatedJson);

        _ensureParentDir(path);
        vm.writeJson(json, path);
    }

    function _requireHedera() internal view {
        if (block.chainid != HEDERA_TESTNET_CHAIN_ID) revert WrongChain(block.chainid);
    }

    /// @dev vm.writeJson does not create directories.
    function _ensureParentDir(string memory path) internal {
        bytes memory b = bytes(path);
        uint256 i = b.length;
        while (i > 0 && b[i - 1] != "/" && b[i - 1] != "\\") --i;
        if (i <= 1) return;
        bytes memory dir = new bytes(i - 1);
        for (uint256 j; j < i - 1; ++j) dir[j] = b[j];
        if (!vm.exists(string(dir))) vm.createDir(string(dir), true);
    }
}
