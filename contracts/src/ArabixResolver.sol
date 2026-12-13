// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {IArabixRegistry} from "./interfaces/IArabixRegistry.sol";
import {IArabixResolver} from "./interfaces/IArabixResolver.sol";

/// @title Arabix Resolver
/// @notice Records for .arabix names: EVM address, content hash, text records and custom
///         metadata, keyed by labelhash (the same value as the registry tokenId).
/// @dev Authorization is asked of the registry on every write, so a transfer immediately
///      removes the previous owner's write access and an expired name accepts no writes.
///      Reads are gated on the name being active, so an expired name resolves to nothing even
///      before its records are cleared. `clear` is restricted to the registry, which calls it
///      when a lapsed name is reclaimed.
contract ArabixResolver is Ownable2Step, IArabixResolver {
    /// @notice Upper bound on text plus metadata keys per name, so `clear` stays bounded.
    uint256 public constant MAX_RECORDS_PER_NAME = 32;

    IArabixRegistry public registry;

    mapping(bytes32 labelhash => address) private _addresses;
    mapping(bytes32 labelhash => bytes) private _contenthashes;
    mapping(bytes32 labelhash => mapping(string key => string value)) private _texts;
    mapping(bytes32 labelhash => mapping(string key => string value)) private _metadata;
    mapping(bytes32 labelhash => string[] keys) private _textKeys;
    mapping(bytes32 labelhash => string[] keys) private _metadataKeys;

    error ZeroAddress();
    error NotAuthorized();
    error NotRegistry(address caller);
    error TooManyRecords(uint256 count);

    event AddrChanged(bytes32 indexed labelhash, address addr);
    event ContenthashChanged(bytes32 indexed labelhash, bytes contenthash);
    event TextChanged(bytes32 indexed labelhash, string indexed key, string value);
    event MetadataChanged(bytes32 indexed labelhash, string indexed key, string value);
    event RecordsCleared(bytes32 indexed labelhash);
    event RegistryChanged(address indexed previousRegistry, address indexed newRegistry);

    constructor(IArabixRegistry registry_, address initialOwner) Ownable(initialOwner) {
        if (address(registry_) == address(0)) revert ZeroAddress();
        registry = registry_;
    }

    modifier onlyNameOperator(bytes32 labelhash) {
        uint256 tokenId = uint256(labelhash);
        if (!registry.isAuthorizedForName(tokenId, msg.sender)) revert NotAuthorized();
        _;
    }

    modifier onlyRegistry() {
        if (msg.sender != address(registry)) revert NotRegistry(msg.sender);
        _;
    }

    // ---------------------------------------------------------------------
    // Writes
    // ---------------------------------------------------------------------

    /// @notice Set the EVM address this name points to.
    function setAddr(bytes32 labelhash, address value) external onlyNameOperator(labelhash) {
        _addresses[labelhash] = value;
        emit AddrChanged(labelhash, value);
    }

    /// @notice Set the content hash (multihash) for a decentralized website.
    function setContenthash(bytes32 labelhash, bytes calldata value) external onlyNameOperator(labelhash) {
        _contenthashes[labelhash] = value;
        emit ContenthashChanged(labelhash, value);
    }

    /// @notice Set a standard text record, for example "url", "email" or "avatar".
    function setText(bytes32 labelhash, string calldata key, string calldata value)
        external
        onlyNameOperator(labelhash)
    {
        _trackKey(_textKeys[labelhash], key);
        _texts[labelhash][key] = value;
        emit TextChanged(labelhash, key, value);
    }

    /// @notice Set a custom metadata record outside the standard text keys.
    function setMetadata(bytes32 labelhash, string calldata key, string calldata value)
        external
        onlyNameOperator(labelhash)
    {
        _trackKey(_metadataKeys[labelhash], key);
        _metadata[labelhash][key] = value;
        emit MetadataChanged(labelhash, key, value);
    }

    /// @inheritdoc IArabixResolver
    /// @dev Registry only. Deletes the address, the content hash and every tracked text and
    ///      metadata key, so a reclaimed name starts with no inherited targets.
    function clear(bytes32 labelhash) external onlyRegistry {
        delete _addresses[labelhash];
        delete _contenthashes[labelhash];

        string[] storage textKeys = _textKeys[labelhash];
        for (uint256 i = 0; i < textKeys.length; i++) {
            delete _texts[labelhash][textKeys[i]];
        }
        delete _textKeys[labelhash];

        string[] storage metadataKeys = _metadataKeys[labelhash];
        for (uint256 i = 0; i < metadataKeys.length; i++) {
            delete _metadata[labelhash][metadataKeys[i]];
        }
        delete _metadataKeys[labelhash];

        emit RecordsCleared(labelhash);
    }

    // ---------------------------------------------------------------------
    // Reads
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixResolver
    function addr(bytes32 labelhash) external view returns (address) {
        if (!_active(labelhash)) return address(0);
        return _addresses[labelhash];
    }

    /// @inheritdoc IArabixResolver
    function contenthash(bytes32 labelhash) external view returns (bytes memory) {
        if (!_active(labelhash)) return "";
        return _contenthashes[labelhash];
    }

    /// @inheritdoc IArabixResolver
    function text(bytes32 labelhash, string calldata key) external view returns (string memory) {
        if (!_active(labelhash)) return "";
        return _texts[labelhash][key];
    }

    /// @inheritdoc IArabixResolver
    function metadata(bytes32 labelhash, string calldata key) external view returns (string memory) {
        if (!_active(labelhash)) return "";
        return _metadata[labelhash][key];
    }

    /// @notice True when the name is live in the registry, which is what gates every read.
    function isResolvable(bytes32 labelhash) external view returns (bool) {
        return _active(labelhash);
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    /// @notice Point the resolver at the registry it asks about ownership and expiry.
    function setRegistry(IArabixRegistry newRegistry) external onlyOwner {
        if (address(newRegistry) == address(0)) revert ZeroAddress();
        emit RegistryChanged(address(registry), address(newRegistry));
        registry = newRegistry;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _active(bytes32 labelhash) private view returns (bool) {
        return registry.isActive(uint256(labelhash));
    }

    function _trackKey(string[] storage keys, string calldata key) private {
        for (uint256 i = 0; i < keys.length; i++) {
            if (keccak256(bytes(keys[i])) == keccak256(bytes(key))) return;
        }
        if (keys.length >= MAX_RECORDS_PER_NAME) revert TooManyRecords(keys.length);
        keys.push(key);
    }
}
