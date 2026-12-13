// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix resolver record interface
/// @notice Resolution is read from the resolver contract stored on the registry record.
/// @dev Reads are gated on the name being active in the registry, so an expired name resolves
///      to nothing even if a record still exists in storage. Writes are gated on the caller
///      being the current owner or an approved operator of a live name.
interface IArabixResolver {
    /// @notice EVM address this name points to (zero when unset or the name is not active).
    function addr(bytes32 labelhash) external view returns (address);

    /// @notice Content hash (IPFS/IPNS, multihash encoded) for decentralized websites.
    function contenthash(bytes32 labelhash) external view returns (bytes memory);

    /// @notice Free-form text record, e.g. "url", "email", "avatar".
    function text(bytes32 labelhash, string calldata key) external view returns (string memory);

    /// @notice Custom metadata record outside the standard text keys.
    function metadata(bytes32 labelhash, string calldata key) external view returns (string memory);

    function setAddr(bytes32 labelhash, address value) external;
    function setContenthash(bytes32 labelhash, bytes calldata value) external;
    function setText(bytes32 labelhash, string calldata key, string calldata value) external;
    function setMetadata(bytes32 labelhash, string calldata key, string calldata value) external;

    /// @notice Drop every record for a labelhash. Registry only, used on reclaim.
    function clear(bytes32 labelhash) external;
}
