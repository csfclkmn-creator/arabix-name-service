// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IArabixMarketplace} from "./interfaces/IArabixMarketplace.sol";
import {IArabixNFT} from "./interfaces/IArabixNFT.sol";
import {IArabixRegistry} from "./interfaces/IArabixRegistry.sol";
import {IArabixRoles} from "./interfaces/IArabixRoles.sol";
import {IArabixTokenTreasury} from "./interfaces/IArabixTokenTreasury.sol";

/// @title Arabix marketplace
/// @notice Non-custodial sale of .arabix names for an accepted ERC-20 (USDC on Base).
/// @dev Ownership never leaves the seller until the sale settles: the marketplace holds no NFT,
///      and it holds the buyer's payment only inside the sale transaction (it ends at zero). A
///      sale is one transaction that moves the NFT from the seller to the buyer, pays the seller
///      and pulls the fee into the treasury.
///
///      Guards, all enforced here rather than in the UI:
///      - Only the current owner can list, and only while the name is active (not expired).
///      - A listing needs the marketplace's ERC-721 approval, so a listed name is actually
///        sellable; revoking the approval makes the sale revert instead of half-settling.
///      - One listing per token. `buy` deletes the listing before moving anything, so a second
///        buy in the same block (or a reentrant one) finds nothing to buy.
///      - `buy` re-reads ownership, liveness and approval. A name transferred away, or one that
///        expired, cannot settle even if the listing is still stored.
///      - A listing cannot outlive the name: `expiresAt` is capped at the registry's expiry.
///      - The buyer passes `maxPrice`, so a price raised between page load and signature cannot
///        charge more than the buyer saw.
///      - The fee in basis points is frozen at list time and can only go down, never up.
///
///      Royalties: ERC-721 has no royalty hook, and ERC-2981 is an informational signal that a
///      plain `transferFrom` does not honour. This contract assumes no royalty on an ordinary
///      ERC-721 transfer. See docs/marketplace.md for what a royalty policy would require.
contract ArabixMarketplace is Ownable2Step, ReentrancyGuard, IArabixMarketplace {
    using SafeERC20 for IERC20;

    uint16 public constant MAX_FEE_BPS = 1_000; // 10% ceiling, whatever the owner sets
    uint16 public constant DEFAULT_FEE_BPS = 250; // 2.5%
    uint256 public constant MAX_PRICE = type(uint128).max;

    /// @notice Ownership of the names being sold. Immutable, so no owner key can redirect sales.
    IArabixNFT public immutable nft;
    /// @notice Lifecycle authority: answers "is this name active right now".
    IArabixRegistry public immutable registry;
    /// @notice Fee recipient and the allowlist of accepted payment tokens.
    IArabixTokenTreasury public immutable treasury;

    /// @notice Marketplace fee in basis points, applied to new listings.
    uint16 public feeBps = DEFAULT_FEE_BPS;

    /// @notice Delegated operational role set, or zero when no delegation is configured.
    /// @dev Only `setFeeBps` consults it. The fee can still never exceed `MAX_FEE_BPS`, and a
    ///      frozen listing fee can still only go down.
    IArabixRoles public roles;

    mapping(uint256 tokenId => Listing) private _listings;

    error ZeroAddress();
    error NotListed(uint256 tokenId);
    error NotNameOwner(uint256 tokenId, address caller);
    error NotListingSeller(uint256 tokenId, address caller);
    error NameNotActive(uint256 tokenId);
    error ListingExpired(uint256 tokenId, uint64 expiresAt);
    error InvalidListingExpiry(uint64 expiresAt);
    error ListingOutlivesName(uint64 expiresAt, uint64 nameExpiry);
    error InvalidPrice(uint256 price);
    error MarketplaceNotApproved(uint256 tokenId);
    error TokenNotAccepted(address token);
    error PriceAboveMax(uint256 price, uint256 maxPrice);
    error SellerNoLongerOwner(uint256 tokenId, address seller);
    error CannotBuyOwnListing();
    error FeeTooHigh(uint16 feeBps);
    error NotPrunable(uint256 tokenId);
    error TransferMismatch(uint256 declared, uint256 received);
    error NotOperator(address caller);

    constructor(IArabixNFT nft_, IArabixRegistry registry_, IArabixTokenTreasury treasury_, address initialOwner)
        Ownable(initialOwner)
    {
        if (address(nft_) == address(0) || address(registry_) == address(0) || address(treasury_) == address(0)) {
            revert ZeroAddress();
        }
        nft = nft_;
        registry = registry_;
        treasury = treasury_;
    }

    // ---------------------------------------------------------------------
    // Listing
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixMarketplace
    /// @dev The listing is a statement of intent plus an approval, not a transfer. The seller
    ///      keeps the NFT, keeps resolving it, and can cancel at any time.
    function list(uint256 tokenId, address token, uint256 price, uint64 expiresAt) external nonReentrant {
        if (nft.ownerOf(tokenId) != msg.sender) revert NotNameOwner(tokenId, msg.sender);
        _requireListable(tokenId, token, price, expiresAt);

        _listings[tokenId] = Listing({
            seller: msg.sender,
            token: token,
            price: uint128(price),
            expiresAt: expiresAt,
            listedAt: uint64(block.timestamp),
            feeBps: feeBps
        });

        emit Listed(tokenId, msg.sender, token, price, expiresAt);
    }

    /// @inheritdoc IArabixMarketplace
    /// @dev Changing the price or the deadline keeps the fee that was frozen at list time.
    function updateListing(uint256 tokenId, uint256 price, uint64 expiresAt) external nonReentrant {
        Listing storage listing = _listings[tokenId];
        if (listing.seller == address(0)) revert NotListed(tokenId);
        if (listing.seller != msg.sender) revert NotListingSeller(tokenId, msg.sender);
        _requireListable(tokenId, listing.token, price, expiresAt);

        listing.price = uint128(price);
        listing.expiresAt = expiresAt;

        emit ListingUpdated(tokenId, price, expiresAt);
    }

    /// @inheritdoc IArabixMarketplace
    function delist(uint256 tokenId) external nonReentrant {
        Listing memory listing = _listings[tokenId];
        if (listing.seller == address(0)) revert NotListed(tokenId);
        if (listing.seller != msg.sender) revert NotListingSeller(tokenId, msg.sender);

        delete _listings[tokenId];
        emit Delisted(tokenId, msg.sender);
    }

    /// @notice Clear a listing that can no longer settle: the seller lost the name, the name
    ///         expired, or the listing deadline passed. Callable by anyone, which is how the
    ///         book keeps itself clean without a keeper key.
    function prune(uint256 tokenId) external nonReentrant {
        Listing memory listing = _listings[tokenId];
        if (listing.seller == address(0)) revert NotListed(tokenId);

        uint8 reason;
        if (block.timestamp > listing.expiresAt) {
            reason = 3;
        } else if (!registry.isActive(tokenId)) {
            reason = 2;
        } else if (nft.ownerOf(tokenId) != listing.seller) {
            reason = 1;
        } else {
            revert NotPrunable(tokenId);
        }

        delete _listings[tokenId];
        emit ListingPruned(tokenId, listing.seller, reason);
    }

    // ---------------------------------------------------------------------
    // Sale
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixMarketplace
    /// @dev Effects before interactions: the listing is deleted first, then the NFT moves, then
    ///      the buyer's tokens are pulled to the seller and to the treasury. A failure anywhere
    ///      reverts the whole transaction, so the buyer never pays for a name they did not get.
    function buy(uint256 tokenId, uint256 maxPrice) external nonReentrant returns (uint256 paid) {
        Listing memory listing = _listings[tokenId];
        if (listing.seller == address(0)) revert NotListed(tokenId);
        if (msg.sender == listing.seller) revert CannotBuyOwnListing();
        if (!registry.isActive(tokenId)) revert NameNotActive(tokenId);
        if (block.timestamp > listing.expiresAt) revert ListingExpired(tokenId, listing.expiresAt);
        if (nft.ownerOf(tokenId) != listing.seller) revert SellerNoLongerOwner(tokenId, listing.seller);
        if (!_isApproved(tokenId, listing.seller)) revert MarketplaceNotApproved(tokenId);
        if (listing.price > maxPrice) revert PriceAboveMax(listing.price, maxPrice);
        if (!treasury.isTokenAllowed(listing.token)) revert TokenNotAccepted(listing.token);

        uint16 appliedFeeBps = _effectiveFeeBps(listing.feeBps);
        uint256 fee = (uint256(listing.price) * appliedFeeBps) / 10_000;
        uint256 sellerProceeds = uint256(listing.price) - fee;

        delete _listings[tokenId];

        // Ownership first: after this call the seller's approval is cleared and the token has
        // moved, so nothing later in this transaction can sell it again.
        nft.transferFrom(listing.seller, msg.sender, tokenId);

        // One allowance from the buyer, one pull. The marketplace measures what arrived, so a
        // token that takes a cut in transit cannot short the seller.
        IERC20 token = IERC20(listing.token);
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), listing.price);
        uint256 received = token.balanceOf(address(this)) - before;
        if (received != listing.price) revert TransferMismatch(listing.price, received);

        if (sellerProceeds != 0) token.safeTransfer(listing.seller, sellerProceeds);
        if (fee != 0) {
            // The fee leaves through the treasury's pull path, so marketplace fees land in the
            // same per-token accounting as registration fees. The approval is exact and is
            // consumed in this call, so the marketplace keeps no standing allowance.
            token.forceApprove(address(treasury), fee);
            treasury.depositToken(listing.token, address(this), fee);
        }

        emit Sold(tokenId, listing.seller, msg.sender, listing.token, listing.price, fee, sellerProceeds);
        paid = listing.price;
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    /// @notice Point the marketplace at the role set that may change the fee.
    function setRoles(IArabixRoles newRoles) external onlyOwner {
        emit RolesChanged(address(roles), address(newRoles));
        roles = newRoles;
    }

    /// @notice Change the fee applied to new listings. Bounded by MAX_FEE_BPS.
    /// @dev Operational: an operator may change it, but only within the same cap, and a fee
    ///      change can never raise the cut on a listing that already exists.
    function setFeeBps(uint16 newFeeBps) external onlyOwnerOrOperator {
        if (newFeeBps > MAX_FEE_BPS) revert FeeTooHigh(newFeeBps);
        emit FeeUpdated(feeBps, newFeeBps);
        feeBps = newFeeBps;
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixMarketplace
    function listingOf(uint256 tokenId) external view returns (Listing memory) {
        return _listings[tokenId];
    }

    /// @inheritdoc IArabixMarketplace
    /// @dev Live means: listed, name active, before the deadline, seller still the owner, and
    ///      the approval still in place. This is exactly what `buy` checks, so the UI can show
    ///      the same answer the contract will give.
    function isListingLive(uint256 tokenId) public view returns (bool) {
        Listing memory listing = _listings[tokenId];
        if (listing.seller == address(0)) return false;
        if (block.timestamp > listing.expiresAt) return false;
        if (!registry.isActive(tokenId)) return false;
        if (nft.ownerOf(tokenId) != listing.seller) return false;
        if (!_isApproved(tokenId, listing.seller)) return false;
        return treasury.isTokenAllowed(listing.token);
    }

    /// @inheritdoc IArabixMarketplace
    function quoteSale(uint256 tokenId)
        external
        view
        returns (uint256 price, uint256 fee, uint256 sellerProceeds, uint16 feeBps_)
    {
        Listing memory listing = _listings[tokenId];
        price = listing.price;
        feeBps_ = _effectiveFeeBps(listing.feeBps);
        fee = (price * feeBps_) / 10_000;
        sellerProceeds = price - fee;
    }

    /// @notice The fee that would be charged on a sale of this listing right now.
    function effectiveFeeBps(uint256 tokenId) external view returns (uint16) {
        return _effectiveFeeBps(_listings[tokenId].feeBps);
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _requireListable(uint256 tokenId, address token, uint256 price, uint64 expiresAt) private view {
        if (token == address(0)) revert ZeroAddress();
        if (price == 0 || price > MAX_PRICE) revert InvalidPrice(price);
        if (expiresAt <= block.timestamp) revert InvalidListingExpiry(expiresAt);
        if (!registry.isActive(tokenId)) revert NameNotActive(tokenId);
        if (!treasury.isTokenAllowed(token)) revert TokenNotAccepted(token);
        if (!_isApproved(tokenId, msg.sender)) revert MarketplaceNotApproved(tokenId);

        uint64 nameExpiry = registry.record(tokenId).expiry;
        if (expiresAt > nameExpiry) revert ListingOutlivesName(expiresAt, nameExpiry);
    }

    /// @dev A frozen fee can only be reduced by a later fee change, never raised.
    function _effectiveFeeBps(uint16 frozen) private view returns (uint16) {
        uint16 current = feeBps;
        return frozen < current ? frozen : current;
    }

    function _isApproved(uint256 tokenId, address owner_) private view returns (bool) {
        if (nft.getApproved(tokenId) == address(this)) return true;
        return nft.isApprovedForAll(owner_, address(this));
    }

    /// @dev The owner always keeps the power; the operator role only adds callers.
    modifier onlyOwnerOrOperator() {
        if (!_isOwnerOrOperator(msg.sender)) revert NotOperator(msg.sender);
        _;
    }

    function _isOwnerOrOperator(address account) private view returns (bool) {
        if (account == owner()) return true;
        address roleSet = address(roles);
        return roleSet != address(0) && IArabixRoles(roleSet).isOperator(account);
    }
}
