// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Deploys the guarded RescueVault and its Vault_Collateral token (VaultToken, "Test tBTC on Tachi Signet") to
// Tachi Bitcoin Signet (EVM chain id 1413695561, Cancun, at most 1,000,000 gas per transaction) and writes the
// addresses to deployments/tachi-signet.json (repo root). Task 16.1 / 16.3, Requirement 26.
//
// Run from contracts/, with EVM_PRIVATE_KEY (key of an account holding signet sats for gas) and TACHI_RPC_URL:
//
//   forge script script/DeployTachi.s.sol --rpc-url $TACHI_RPC_URL --broadcast --slow --gas-estimate-multiplier 105
//
// --gas-estimate-multiplier 105 matters: forge's default gas limit is 130 % of the estimate, and 130 % of the
// RescueVault deploy (about 935,000 gas) is above Tachi's 1,000,000 cap, so the node would reject the transaction.
// The build must use the optimizer (foundry.toml); without it the RescueVault deploy needs about 1,720,000 gas.
//
// The token has no real value. The link to the Hedera Lending_Pool is made off-chain by the Vault_Agent.

import {Script} from "forge-std/Script.sol";
import {VaultToken} from "../src/tachi/VaultToken.sol";
import {RescueVault} from "../src/tachi/RescueVault.sol";

/// @title DeployTachi
/// @notice Deploys VaultToken and RescueVault on Tachi Signet and records them in deployments/tachi-signet.json.
contract DeployTachi is Script {
    /// @notice Tachi Bitcoin Signet chain id (0x54434849, "TCHI").
    uint256 public constant TACHI_SIGNET_CHAIN_ID = 1_413_695_561;

    /// @notice The script ran on a chain other than Tachi Signet.
    error WrongChain(uint256 chainId);

    /// @notice Everything one deploy produced.
    struct Deployment {
        address deployer;
        VaultToken token;
        RescueVault vault;
    }

    /// @notice Entry point for `forge script`. TACHI_DEPLOYMENTS_FILE overrides the output path.
    function run() external returns (Deployment memory d) {
        _requireTachi();
        uint256 key = vm.envUint("EVM_PRIVATE_KEY");

        vm.startBroadcast(key);
        d = deploy(vm.addr(key));
        vm.stopBroadcast();

        write(
            d,
            vm.envOr("TACHI_DEPLOYMENTS_FILE", string.concat(vm.projectRoot(), "/../deployments/tachi-signet.json"))
        );
    }

    /// @notice Deploys the token (owned by the sender of the create) and the vault. Two transactions, each under
    ///         the 1,000,000 gas cap.
    function deploy(address deployer) public returns (Deployment memory d) {
        _requireTachi();
        d.deployer = deployer;
        d.token = new VaultToken();
        d.vault = new RescueVault(address(d.token));
    }

    /// @notice Writes `d` to `path` as JSON.
    function write(Deployment memory d, string memory path) public {
        string memory c = "tachiContracts";
        vm.serializeAddress(c, "VaultToken", address(d.token));
        string memory contractsJson = vm.serializeAddress(c, "RescueVault", address(d.vault));

        string memory r = "tachiRoot";
        vm.serializeString(r, "network", "tachi-signet");
        vm.serializeUint(r, "chainId", block.chainid);
        vm.serializeString(r, "explorer", "https://signet.tachibtcscan.com");
        vm.serializeAddress(r, "deployer", d.deployer);
        vm.serializeUint(r, "deployedAtBlock", block.number);
        vm.serializeUint(r, "deployedAtTimestamp", block.timestamp);
        vm.serializeString(r, "vaultCollateral", "Test tBTC on Tachi Signet: a test token with no real value.");
        string memory json = vm.serializeString(r, "contracts", contractsJson);

        if (!vm.exists(string.concat(vm.projectRoot(), "/../deployments"))) {
            vm.createDir(string.concat(vm.projectRoot(), "/../deployments"), true);
        }
        vm.writeJson(json, path);
    }

    function _requireTachi() internal view {
        if (block.chainid != TACHI_SIGNET_CHAIN_ID) revert WrongChain(block.chainid);
    }
}
