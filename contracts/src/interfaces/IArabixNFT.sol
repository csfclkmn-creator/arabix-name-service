// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix NFT surface
/// @notice The ERC-721 that carries name ownership. Only the registry may mint or burn.
/// @dev Reads are the standard ERC-721 reads the registry and the resolver use to answer
///      "who controls this name right now". Ownership is never cached outside this contract.
interface IArabixNFT {
    function ownerOf(uint256 tokenId) external view returns (address owner);
    function getApproved(uint256 tokenId) external view returns (address operator);
    function isApprovedForAll(address owner, address operator) external view returns (bool);
    function exists(uint256 tokenId) external view returns (bool);
    /// @notice Plain ERC-721 transfer. The marketplace uses it so a sale moves ownership without
    ///         a receiver callback between the sale and the payment.
    function transferFrom(address from, address to, uint256 tokenId) external;
    function mint(address to, uint256 tokenId) external;
    function burn(uint256 tokenId) external;
}
