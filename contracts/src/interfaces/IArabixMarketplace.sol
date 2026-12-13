// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Marketplace adapter surface (architecture only, not implemented)
/// @notice Names are plain ERC-721 tokens, so any ERC-721 marketplace can list them.
/// @dev This interface exists so a first-party marketplace can be added later without
///      changing the registry. Nothing here is deployed or implemented in the skeleton.
interface IArabixMarketplace {
    struct Listing {
        uint256 tokenId;
        address seller;
        uint256 price;
        uint64 expiresAt;
    }

    event Listed(uint256 indexed tokenId, address indexed seller, uint256 price, uint64 expiresAt);
    event Delisted(uint256 indexed tokenId);

    function list(uint256 tokenId, uint256 price, uint64 expiresAt) external;
    function delist(uint256 tokenId) external;
    function buy(uint256 tokenId) external payable;
    function listingOf(uint256 tokenId) external view returns (Listing memory);
}
