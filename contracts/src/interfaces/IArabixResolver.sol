// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix resolver record interface
/// @notice Resolution is read from the resolver contract stored on the registry record.
/// @dev Skeleton: only the read surface the gateway and clients need is fixed here.
interface IArabixResolver {
    /// @notice EVM address this name points to (zero when unset).
    function addr(bytes32 labelhash) external view returns (address);

    /// @notice Content hash (IPFS/IPNS, multihash encoded) for decentralized websites.
    function contenthash(bytes32 labelhash) external view returns (bytes memory);

    /// @notice Free-form text record, e.g. "url", "email", "avatar".
    function text(bytes32 labelhash, string calldata key) external view returns (string memory);
}
