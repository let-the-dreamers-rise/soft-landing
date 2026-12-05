// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AgentIdentityRegistry
/// @notice ERC-8004 Identity Registry for Soft Landing agents on Hedera testnet (chain 296): an
///         ERC-721 whose token id is the agentId and whose tokenURI is the agent registration file.
///         Soft Landing stores, per agent, the agent's Hedera account, ENS name and Rescue_Quote_API
///         endpoint as on-chain metadata (keys "hederaAccount", "ensName", "quoteEndpoint"), so the
///         ENSIP-25 `agent-registration[<registry>][<agentId>]` record on Sepolia can point here.
/// @dev Self-contained (no external libraries). Implements ERC-721 core + metadata, the ERC-8004
///      register / setAgentURI / getMetadata / setMetadata functions, and the reserved agentWallet key
///      with EIP-712 (EOA) or ERC-1271 (contract) proof of control. Requirements 25.1.
contract AgentIdentityRegistry {
    // ------------------------------------------------------------------------------------------
    // Types, events, errors
    // ------------------------------------------------------------------------------------------

    struct MetadataEntry {
        string metadataKey;
        bytes metadataValue;
    }

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);
    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
    event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy);
    event MetadataSet(uint256 indexed agentId, string indexed indexedMetadataKey, string metadataKey, bytes metadataValue);

    error NotOwnerOrApproved(uint256 agentId, address caller);
    error UnknownAgent(uint256 agentId);
    error ReservedKey(string key);
    error ZeroAddress();
    error WrongFrom(address from, address owner);
    error UnsafeRecipient(address to);
    error SignatureExpired(uint256 deadline);
    error InvalidWalletSignature();

    // ------------------------------------------------------------------------------------------
    // Storage
    // ------------------------------------------------------------------------------------------

    string public constant name = "Soft Landing Agent Identity";
    string public constant symbol = "SLAGENT";
    string private constant AGENT_WALLET = "agentWallet";

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 public constant SET_WALLET_TYPEHASH =
        keccak256("SetAgentWallet(uint256 agentId,address newWallet,uint256 deadline)");

    uint256 public totalAgents;
    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;
    mapping(uint256 => address) private _approvals;
    mapping(address => mapping(address => bool)) public isApprovedForAll;
    mapping(uint256 => string) private _uris;
    mapping(uint256 => mapping(string => bytes)) private _metadata;
    mapping(uint256 => address) private _wallets;

    // ------------------------------------------------------------------------------------------
    // ERC-8004 registration
    // ------------------------------------------------------------------------------------------

    function register(string calldata agentURI, MetadataEntry[] calldata metadata) external returns (uint256 agentId) {
        agentId = _mint(msg.sender, agentURI);
        for (uint256 i = 0; i < metadata.length; i++) {
            _setMetadata(agentId, metadata[i].metadataKey, metadata[i].metadataValue);
        }
    }

    function register(string calldata agentURI) external returns (uint256 agentId) {
        agentId = _mint(msg.sender, agentURI);
    }

    function register() external returns (uint256 agentId) {
        agentId = _mint(msg.sender, "");
    }

    function setAgentURI(uint256 agentId, string calldata newURI) external {
        _requireAuthorised(agentId);
        _uris[agentId] = newURI;
        emit URIUpdated(agentId, newURI, msg.sender);
    }

    function tokenURI(uint256 agentId) external view returns (string memory) {
        _requireExists(agentId);
        return _uris[agentId];
    }

    function getMetadata(uint256 agentId, string calldata metadataKey) external view returns (bytes memory) {
        _requireExists(agentId);
        if (_isReserved(metadataKey)) return abi.encodePacked(_wallets[agentId]);
        return _metadata[agentId][metadataKey];
    }

    function setMetadata(uint256 agentId, string calldata metadataKey, bytes calldata metadataValue) external {
        _requireAuthorised(agentId);
        _setMetadata(agentId, metadataKey, metadataValue);
    }

    // ------------------------------------------------------------------------------------------
    // agentWallet (reserved key)
    // ------------------------------------------------------------------------------------------

    function getAgentWallet(uint256 agentId) external view returns (address) {
        _requireExists(agentId);
        return _wallets[agentId];
    }

    function unsetAgentWallet(uint256 agentId) external {
        _requireAuthorised(agentId);
        _setWallet(agentId, address(0));
    }

    /// @notice Sets the payment wallet after the new wallet signs
    ///         SetAgentWallet(agentId, newWallet, deadline) under this contract's EIP-712 domain.
    function setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes calldata signature) external {
        _requireAuthorised(agentId);
        if (newWallet == address(0)) revert ZeroAddress();
        if (block.timestamp > deadline) revert SignatureExpired(deadline);
        bytes32 digest = keccak256(
            abi.encodePacked("\x19\x01", domainSeparator(), keccak256(abi.encode(SET_WALLET_TYPEHASH, agentId, newWallet, deadline)))
        );
        if (!_validSignature(newWallet, digest, signature)) revert InvalidWalletSignature();
        _setWallet(agentId, newWallet);
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256(bytes(name)), keccak256("1"), block.chainid, address(this)));
    }

    // ------------------------------------------------------------------------------------------
    // ERC-721
    // ------------------------------------------------------------------------------------------

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 // ERC-165
            || id == 0x80ac58cd // ERC-721
            || id == 0x5b5e139f; // ERC-721 Metadata
    }

    function balanceOf(address owner) external view returns (uint256) {
        if (owner == address(0)) revert ZeroAddress();
        return _balances[owner];
    }

    function ownerOf(uint256 agentId) public view returns (address owner) {
        owner = _owners[agentId];
        if (owner == address(0)) revert UnknownAgent(agentId);
    }

    function getApproved(uint256 agentId) external view returns (address) {
        _requireExists(agentId);
        return _approvals[agentId];
    }

    function approve(address to, uint256 agentId) external {
        address owner = ownerOf(agentId);
        if (msg.sender != owner && !isApprovedForAll[owner][msg.sender]) revert NotOwnerOrApproved(agentId, msg.sender);
        _approvals[agentId] = to;
        emit Approval(owner, to, agentId);
    }

    function setApprovalForAll(address operator, bool approved) external {
        isApprovedForAll[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    function transferFrom(address from, address to, uint256 agentId) public {
        address owner = ownerOf(agentId);
        if (from != owner) revert WrongFrom(from, owner);
        if (to == address(0)) revert ZeroAddress();
        _requireAuthorised(agentId);
        delete _approvals[agentId];
        unchecked {
            _balances[from]--;
            _balances[to]++;
        }
        _owners[agentId] = to;
        // ERC-8004: a transfer clears agentWallet; the new owner must re-verify it.
        _setWallet(agentId, address(0));
        emit Transfer(from, to, agentId);
    }

    function safeTransferFrom(address from, address to, uint256 agentId) external {
        safeTransferFrom(from, to, agentId, "");
    }

    function safeTransferFrom(address from, address to, uint256 agentId, bytes memory data) public {
        transferFrom(from, to, agentId);
        if (to.code.length > 0) {
            try IERC721Receiver(to).onERC721Received(msg.sender, from, agentId, data) returns (bytes4 ret) {
                if (ret != IERC721Receiver.onERC721Received.selector) revert UnsafeRecipient(to);
            } catch {
                revert UnsafeRecipient(to);
            }
        }
    }

    // ------------------------------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------------------------------

    function _mint(address to, string memory agentURI) private returns (uint256 agentId) {
        agentId = ++totalAgents;
        _owners[agentId] = to;
        unchecked {
            _balances[to]++;
        }
        _uris[agentId] = agentURI;
        emit Transfer(address(0), to, agentId);
        _setWallet(agentId, to);
        emit Registered(agentId, agentURI, to);
    }

    function _setMetadata(uint256 agentId, string calldata key, bytes calldata value) private {
        if (_isReserved(key)) revert ReservedKey(key);
        _metadata[agentId][key] = value;
        emit MetadataSet(agentId, key, key, value);
    }

    function _setWallet(uint256 agentId, address wallet) private {
        _wallets[agentId] = wallet;
        emit MetadataSet(agentId, AGENT_WALLET, AGENT_WALLET, abi.encodePacked(wallet));
    }

    function _isReserved(string memory key) private pure returns (bool) {
        return keccak256(bytes(key)) == keccak256(bytes(AGENT_WALLET));
    }

    function _requireExists(uint256 agentId) private view {
        if (_owners[agentId] == address(0)) revert UnknownAgent(agentId);
    }

    function _requireAuthorised(uint256 agentId) private view {
        address owner = ownerOf(agentId);
        if (msg.sender != owner && _approvals[agentId] != msg.sender && !isApprovedForAll[owner][msg.sender]) {
            revert NotOwnerOrApproved(agentId, msg.sender);
        }
    }

    function _validSignature(address signer, bytes32 digest, bytes calldata signature) private view returns (bool) {
        if (signer.code.length > 0) {
            (bool ok, bytes memory ret) =
                signer.staticcall(abi.encodeWithSelector(0x1626ba7e, digest, signature)); // ERC-1271 isValidSignature
            return ok && ret.length >= 32 && abi.decode(ret, (bytes4)) == 0x1626ba7e;
        }
        if (signature.length != 65) return false;
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        // Reject malleable high-s signatures (EIP-2).
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return false;
        address recovered = ecrecover(digest, v, r, s);
        return recovered != address(0) && recovered == signer;
    }
}

interface IERC721Receiver {
    function onERC721Received(address operator, address from, uint256 tokenId, bytes calldata data) external returns (bytes4);
}
