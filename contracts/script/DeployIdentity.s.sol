// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AgentIdentityRegistry} from "../src/AgentIdentityRegistry.sol";

/// @notice Deploys the ERC-8004 AgentIdentityRegistry to Hedera testnet (chain 296) through hashio.
///         forge script script/DeployIdentity.s.sol --rpc-url hedera_testnet --broadcast
///         Then verify on HashScan (Sourcify): see docs/AGENTS.md.
contract DeployIdentity is Script {
    function run() external returns (AgentIdentityRegistry reg) {
        require(block.chainid == 296, "Hedera testnet (296) only");
        uint256 pk = vm.envUint("EVM_PRIVATE_KEY");
        vm.startBroadcast(pk);
        reg = new AgentIdentityRegistry();
        vm.stopBroadcast();
        console2.log("AgentIdentityRegistry", address(reg));
        string memory json = vm.serializeAddress("identity", "AgentIdentityRegistry", address(reg));
        vm.writeJson(json, "../deployments/identity-testnet.json");
    }
}
