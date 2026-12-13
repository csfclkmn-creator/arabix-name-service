// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix marketplace surface
/// @notice First-party, non-custodial sale of .arabix names: the seller keeps the NFT and lists
///         a price; a buyer pays in an accepted ERC-20 (USDC on Base) and the name transfers in
///         the same transaction.
/// @dev Listings are not escrowed. The seller keeps the token and grants the marketplace an
///      ERC-721 approval, which is what lets a sale settle. Every guard the contract enforces is
///      listed in docs/marketplace.md, including what happens on expiry, transfer and revocation.
interface IArabixMarketplace {
    struct Listing {
        address seller;
        address token;
        uint128 price;
        uint64 expiresAt;
        uint64 listedAt;
        /// @dev Fee in basis points frozen when the listing was created. A later fee change
        ///      cannot raise the cut taken from an existing listing.
        uint16 feeBps;
    }

    event Listed(
        uint256 indexed tokenId, address indexed seller, address indexed token, uint256 price, uint64 expiresAt
    );
    event ListingUpdated(uint256 indexed tokenId, uint256 price, uint64 expiresAt);
    event Delisted(uint256 indexed tokenId, address indexed seller);
    event ListingPruned(uint256 indexed tokenId, address indexed seller, uint8 reason);
    event Sold(
        uint256 indexed tokenId,
        address indexed seller,
        address indexed buyer,
        address token,
        uint256 price,
        uint256 fee,
        uint256 sellerProceeds
    );
    event FeeUpdated(uint16 previousFeeBps, uint16 newFeeBps);
    event RolesChanged(address indexed previousRoles, address indexed newRoles);

    function list(uint256 tokenId, address token, uint256 price, uint64 expiresAt) external;
    function updateListing(uint256 tokenId, uint256 price, uint64 expiresAt) external;
    function delist(uint256 tokenId) external;
    function buy(uint256 tokenId, uint256 maxPrice) external returns (uint256 paid);
    function prune(uint256 tokenId) external;
    function listingOf(uint256 tokenId) external view returns (Listing memory);
    function isListingLive(uint256 tokenId) external view returns (bool);
    function quoteSale(uint256 tokenId)
        external
        view
        returns (uint256 price, uint256 fee, uint256 sellerProceeds, uint16 feeBps);
}
