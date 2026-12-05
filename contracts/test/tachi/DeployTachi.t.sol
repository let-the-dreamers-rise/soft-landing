// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DeployTachi} from "../../script/DeployTachi.s.sol";

/// @title DeployTachiTest
/// @notice Runs script/DeployTachi.s.sol under Tachi Signet's chain id (Requirement 26.2, 26.11): both contracts
///         deployed and wired, the deployer owns the token, and the JSON holds the same addresses.
contract DeployTachiTest is Test {
    /// @dev Anvil's first well-known test key. Never funded on any real network.
    string internal constant KEY_HEX = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

    string internal path;

    function setUp() public {
        vm.chainId(1_413_695_561);
        path = string.concat(vm.projectRoot(), "/../deployments/.deploy-tachi-test.json");
        vm.setEnv("EVM_PRIVATE_KEY", KEY_HEX);
        vm.setEnv("TACHI_DEPLOYMENTS_FILE", path);
    }

    function test_Run_DeploysAndWritesJson() public {
        DeployTachi script = new DeployTachi();
        DeployTachi.Deployment memory d = script.run();
        address deployer = vm.addr(vm.parseUint(KEY_HEX));

        assertEq(d.deployer, deployer);
        assertEq(d.token.owner(), deployer, "deployer can mint Vault_Collateral");
        assertEq(address(d.vault.token()), address(d.token));

        string memory json = vm.readFile(path);
        assertEq(vm.parseJsonUint(json, ".chainId"), 1_413_695_561);
        assertEq(vm.parseJsonAddress(json, ".contracts.VaultToken"), address(d.token));
        assertEq(vm.parseJsonAddress(json, ".contracts.RescueVault"), address(d.vault));
        vm.removeFile(path);
    }

    function test_RevertWhen_NotTachiSignet() public {
        vm.chainId(296);
        DeployTachi script = new DeployTachi();
        vm.expectRevert(abi.encodeWithSelector(DeployTachi.WrongChain.selector, 296));
        script.run();
    }
}
