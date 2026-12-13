// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix registry surface
/// @notice Ownership, expiry and resolver pointers for .arabix names.
/// @dev The registry is ERC-721 compatible; tokenId == labelhash of the normalized label.
interface IArabixRegistry {
    struct Record {
        address resolver;
        uint64 expiry;
    }

    event Registered(uint256 indexed tokenId, string label, address indexed owner, uint64 expiry, uint256 paid);
    event Renewed(uint256 indexed tokenId, string label, uint64 expiry, uint256 paid);
    event ResolverChanged(uint256 indexed tokenId, address indexed resolver);
    event Reclaimed(uint256 indexed tokenId, string label, address indexed newOwner);

    function available(string calldata label) external view returns (bool);
    function register(string calldata label, address owner, address resolver, uint64 termYears)
        external
        payable
        returns (uint256 tokenId);
    function renew(string calldata label, uint64 termYears) external payable;
    function record(uint256 tokenId) external view returns (Record memory);
    function setResolver(uint256 tokenId, address resolver) external;
    function labelOf(uint256 tokenId) external view returns (string memory);
}
