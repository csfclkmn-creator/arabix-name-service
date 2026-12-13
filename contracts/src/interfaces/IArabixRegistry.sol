// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix registry surface
/// @notice Expiry, resolver pointer and authorization for .arabix names.
/// @dev The registry holds no funds and is not itself an ERC-721. Ownership lives in
///      ArabixNFT, payments flow through ArabixRegistrar into ArabixTreasury, and only the
///      registrar may create or extend a record. tokenId == labelhash of the normalized label.
interface IArabixRegistry {
    struct Record {
        address resolver;
        uint64 expiry;
    }

    event Registered(uint256 indexed tokenId, string label, address indexed owner, uint64 expiry, uint256 paid);
    event Renewed(uint256 indexed tokenId, string label, uint64 expiry, uint256 paid);
    event ResolverChanged(uint256 indexed tokenId, address indexed resolver);
    event Reclaimed(uint256 indexed tokenId, string label, address indexed newOwner);
    event RegistrarChanged(address indexed previousRegistrar, address indexed newRegistrar);
    event ResolverContractChanged(address indexed previousResolver, address indexed newResolver);
    event GracePeriodChanged(uint64 previousGracePeriod, uint64 newGracePeriod);
    event MinLabelLengthChanged(uint256 previousMinLabelLength, uint256 newMinLabelLength);
    event RolesChanged(address indexed previousRoles, address indexed newRoles);

    function available(string calldata label) external view returns (bool);
    function record(uint256 tokenId) external view returns (Record memory);
    function labelOf(uint256 tokenId) external view returns (string memory);
    function tokenIdOf(string calldata label) external pure returns (uint256);
    function expired(uint256 tokenId) external view returns (bool);
    function isActive(uint256 tokenId) external view returns (bool);
    function isNameOperator(uint256 tokenId, address account) external view returns (bool);
    function isAuthorizedForName(uint256 tokenId, address account) external view returns (bool);
    function setResolver(uint256 tokenId, address resolver) external;
    function create(string calldata normalizedLabel, address owner, address resolver, uint64 termYears, uint256 paid)
        external
        returns (uint256 tokenId);
    function extend(string calldata normalizedLabel, uint64 termYears, uint256 paid) external returns (uint64 expiry);
    function gracePeriod() external view returns (uint64);
    function minLabelLength() external view returns (uint256);
}
