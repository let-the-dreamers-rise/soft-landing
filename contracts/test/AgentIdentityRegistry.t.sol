// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentIdentityRegistry} from "../src/AgentIdentityRegistry.sol";

contract AgentIdentityRegistryTest is Test {
    AgentIdentityRegistry internal reg;
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function setUp() public {
        reg = new AgentIdentityRegistry();
    }

    function _register(address who) internal returns (uint256 id) {
        AgentIdentityRegistry.MetadataEntry[] memory m = new AgentIdentityRegistry.MetadataEntry[](3);
        m[0] = AgentIdentityRegistry.MetadataEntry("hederaAccount", bytes("0.0.5001"));
        m[1] = AgentIdentityRegistry.MetadataEntry("ensName", bytes("undercutter.rescuers.softlanding.eth"));
        m[2] = AgentIdentityRegistry.MetadataEntry("quoteEndpoint", bytes("https://svc.example/quote/undercutter"));
        vm.prank(who);
        id = reg.register("data:application/json;base64,e30=", m);
    }

    function test_registerStoresAccountEnsAndEndpoint() public {
        uint256 id = _register(alice);
        assertEq(id, 1);
        assertEq(reg.ownerOf(id), alice);
        assertEq(reg.balanceOf(alice), 1);
        assertEq(string(reg.getMetadata(id, "hederaAccount")), "0.0.5001");
        assertEq(string(reg.getMetadata(id, "ensName")), "undercutter.rescuers.softlanding.eth");
        assertEq(string(reg.getMetadata(id, "quoteEndpoint")), "https://svc.example/quote/undercutter");
        assertEq(reg.tokenURI(id), "data:application/json;base64,e30=");
        assertEq(reg.getAgentWallet(id), alice);
    }

    function test_overloadsIncrementIds() public {
        vm.startPrank(alice);
        assertEq(reg.register(), 1);
        assertEq(reg.register("ipfs://x"), 2);
        vm.stopPrank();
        assertEq(reg.totalAgents(), 2);
    }

    function test_onlyOwnerUpdates() public {
        uint256 id = _register(alice);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(AgentIdentityRegistry.NotOwnerOrApproved.selector, id, bob));
        reg.setMetadata(id, "ensName", bytes("evil.eth"));
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(AgentIdentityRegistry.NotOwnerOrApproved.selector, id, bob));
        reg.setAgentURI(id, "x");
        vm.prank(alice);
        reg.setAgentURI(id, "ipfs://new");
        assertEq(reg.tokenURI(id), "ipfs://new");
    }

    function test_reservedWalletKeyCannotBeSet() public {
        uint256 id = _register(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AgentIdentityRegistry.ReservedKey.selector, "agentWallet"));
        reg.setMetadata(id, "agentWallet", abi.encodePacked(bob));
    }

    function test_setAgentWalletNeedsSignatureOfNewWallet() public {
        uint256 id = _register(alice);
        (address wallet, uint256 pk) = makeAddrAndKey("wallet");
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest = keccak256(
            abi.encodePacked("\x19\x01", reg.domainSeparator(), keccak256(abi.encode(reg.SET_WALLET_TYPEHASH(), id, wallet, deadline)))
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);

        vm.prank(alice);
        vm.expectRevert(AgentIdentityRegistry.InvalidWalletSignature.selector);
        reg.setAgentWallet(id, bob, deadline, abi.encodePacked(r, s, v));

        vm.prank(alice);
        reg.setAgentWallet(id, wallet, deadline, abi.encodePacked(r, s, v));
        assertEq(reg.getAgentWallet(id), wallet);

        vm.warp(deadline + 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AgentIdentityRegistry.SignatureExpired.selector, deadline));
        reg.setAgentWallet(id, wallet, deadline, abi.encodePacked(r, s, v));
    }

    function test_transferClearsWallet() public {
        uint256 id = _register(alice);
        vm.prank(alice);
        reg.transferFrom(alice, bob, id);
        assertEq(reg.ownerOf(id), bob);
        assertEq(reg.getAgentWallet(id), address(0));
        assertEq(reg.balanceOf(alice), 0);
    }

    function test_unknownAgentReverts() public {
        vm.expectRevert(abi.encodeWithSelector(AgentIdentityRegistry.UnknownAgent.selector, 9));
        reg.tokenURI(9);
    }

    function test_interfaces() public view {
        assertTrue(reg.supportsInterface(0x80ac58cd));
        assertTrue(reg.supportsInterface(0x5b5e139f));
        assertFalse(reg.supportsInterface(0xdeadbeef));
    }

    function testFuzz_metadataRoundTrip(string calldata key, bytes calldata value) public {
        vm.assume(keccak256(bytes(key)) != keccak256("agentWallet"));
        uint256 id = _register(alice);
        vm.prank(alice);
        reg.setMetadata(id, key, value);
        assertEq(reg.getMetadata(id, key), value);
    }
}
