// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixMarketplace} from "../src/ArabixMarketplace.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {IArabixMarketplace} from "../src/interfaces/IArabixMarketplace.sol";
import {IArabixNFT} from "../src/interfaces/IArabixNFT.sol";
import {IArabixTokenTreasury} from "../src/interfaces/IArabixTokenTreasury.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";
import {FeeOnTransferToken} from "./mocks/FeeOnTransferToken.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";
import {ReentrantToken} from "./mocks/ReentrantToken.sol";

/// @notice Listing, sale, expiry, ownership changes, fees and the guards that stop a bad sale.
contract ArabixMarketplaceTest is ArabixTestBase {
    uint256 internal tokenId;
    uint64 internal listingExpiry;
    /// @dev `setUp` registers one name through the token rail, so the treasury already holds its
    ///      fee. Fee assertions are deltas from this baseline.
    uint256 internal feeBaseline;

    uint256 internal constant PRICE = 100_000000; // 100 USDC

    function setUp() public override {
        super.setUp();
        tokenId = _registerWithToken("clinic", alice, 1);
        feeBaseline = tokenTreasury.balanceOf(address(usdc));
        listingExpiry = uint64(block.timestamp + 7 days);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _list(address seller, uint256 price, uint64 expiresAt) internal {
        vm.startPrank(seller);
        nft.approve(address(marketplace), tokenId);
        marketplace.list(tokenId, address(usdc), price, expiresAt);
        vm.stopPrank();
    }

    function _buy(address buyer, uint256 maxPrice) internal returns (uint256 paid) {
        uint256 price = marketplace.listingOf(tokenId).price;
        vm.startPrank(buyer);
        usdc.approve(address(marketplace), price);
        paid = marketplace.buy(tokenId, maxPrice);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------
    // Listing
    // ------------------------------------------------------------------

    function testOwnerListsAndTheNftStaysWithTheSeller() public {
        _list(alice, PRICE, listingExpiry);

        ArabixMarketplace.Listing memory listing = marketplace.listingOf(tokenId);
        assertEq(listing.seller, alice);
        assertEq(listing.token, address(usdc));
        assertEq(listing.price, PRICE);
        assertEq(listing.expiresAt, listingExpiry);
        assertEq(listing.listedAt, block.timestamp);
        assertEq(listing.feeBps, marketplace.DEFAULT_FEE_BPS());

        assertEq(nft.ownerOf(tokenId), alice, "non-custodial: the seller keeps the name");
        assertEq(usdc.balanceOf(address(marketplace)), 0, "the marketplace holds nothing");
        assertTrue(marketplace.isListingLive(tokenId));
    }

    function testOnlyTheOwnerCanList() public {
        vm.startPrank(bob);
        nft.setApprovalForAll(address(marketplace), true);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.NotNameOwner.selector, tokenId, bob));
        marketplace.list(tokenId, address(usdc), PRICE, listingExpiry);
        vm.stopPrank();
    }

    function testListingNeedsTheMarketplaceApproval() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.MarketplaceNotApproved.selector, tokenId));
        marketplace.list(tokenId, address(usdc), PRICE, listingExpiry);
    }

    function testListingRejectsBadParameters() public {
        vm.startPrank(alice);
        nft.approve(address(marketplace), tokenId);

        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.InvalidPrice.selector, 0));
        marketplace.list(tokenId, address(usdc), 0, listingExpiry);

        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.InvalidListingExpiry.selector, block.timestamp));
        marketplace.list(tokenId, address(usdc), PRICE, uint64(block.timestamp));

        FeeOnTransferToken other = new FeeOnTransferToken();
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.TokenNotAccepted.selector, address(other)));
        marketplace.list(tokenId, address(other), PRICE, listingExpiry);

        vm.stopPrank();
    }

    function testListingCannotOutliveTheName() public {
        uint64 nameExpiry = registry.record(tokenId).expiry;

        vm.startPrank(alice);
        nft.approve(address(marketplace), tokenId);
        vm.expectRevert(
            abi.encodeWithSelector(ArabixMarketplace.ListingOutlivesName.selector, nameExpiry + 1, nameExpiry)
        );
        marketplace.list(tokenId, address(usdc), PRICE, nameExpiry + 1);
        vm.stopPrank();
    }

    function testExpiredNameCannotBeListed() public {
        vm.warp(registry.record(tokenId).expiry + 1);

        vm.startPrank(alice);
        nft.approve(address(marketplace), tokenId);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.NameNotActive.selector, tokenId));
        marketplace.list(tokenId, address(usdc), PRICE, uint64(block.timestamp + 1 days));
        vm.stopPrank();
    }

    function testSellerCanChangeThePriceAndDelist() public {
        _list(alice, PRICE, listingExpiry);

        vm.prank(alice);
        marketplace.updateListing(tokenId, 250_000000, listingExpiry);
        assertEq(marketplace.listingOf(tokenId).price, 250_000000);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.NotListingSeller.selector, tokenId, bob));
        marketplace.updateListing(tokenId, 1_000000, listingExpiry);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.NotListingSeller.selector, tokenId, bob));
        marketplace.delist(tokenId);

        vm.prank(alice);
        marketplace.delist(tokenId);
        assertEq(marketplace.listingOf(tokenId).seller, address(0));
    }

    // ------------------------------------------------------------------
    // Sale
    // ------------------------------------------------------------------

    function testSaleMovesTheNameAndPaysTheSellerAndTheFee() public {
        _list(alice, PRICE, listingExpiry);

        uint256 aliceBefore = usdc.balanceOf(alice);
        uint256 bobBefore = usdc.balanceOf(bob);
        uint256 fee = (PRICE * marketplace.DEFAULT_FEE_BPS()) / 10_000;
        uint256 proceeds = PRICE - fee;

        vm.prank(bob);
        usdc.approve(address(marketplace), PRICE);

        vm.expectEmit(true, true, true, true, address(marketplace));
        emit IArabixMarketplace.Sold(tokenId, alice, bob, address(usdc), PRICE, fee, proceeds);

        vm.prank(bob);
        uint256 paid = marketplace.buy(tokenId, PRICE);

        assertEq(paid, PRICE);
        assertEq(nft.ownerOf(tokenId), bob, "ownership moved");
        assertEq(usdc.balanceOf(bob), bobBefore - PRICE, "buyer paid exactly the price");
        assertEq(usdc.balanceOf(alice), aliceBefore + proceeds, "seller received the price minus the fee");
        assertEq(tokenTreasury.balanceOf(address(usdc)) - feeBaseline, fee, "fee accounted in the treasury");
        assertEq(usdc.balanceOf(address(marketplace)), 0, "marketplace keeps nothing");
        assertEq(marketplace.listingOf(tokenId).seller, address(0), "listing cleared");
        assertEq(fee, 2_500_000, "2.5% of 100 USDC");
        assertEq(proceeds, 97_500_000);
    }

    function testTheSameListingCannotSellTwice() public {
        _list(alice, PRICE, listingExpiry);
        _buy(bob, PRICE);

        vm.startPrank(bob);
        usdc.approve(address(marketplace), PRICE);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.NotListed.selector, tokenId));
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();
    }

    function testSellerCannotBuyTheirOwnListing() public {
        _list(alice, PRICE, listingExpiry);

        vm.startPrank(alice);
        usdc.approve(address(marketplace), PRICE);
        vm.expectRevert(ArabixMarketplace.CannotBuyOwnListing.selector);
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();
    }

    function testBuyerIsProtectedByMaxPrice() public {
        _list(alice, PRICE, listingExpiry);

        vm.startPrank(bob);
        usdc.approve(address(marketplace), PRICE);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.PriceAboveMax.selector, PRICE, PRICE - 1));
        marketplace.buy(tokenId, PRICE - 1);
        vm.stopPrank();
    }

    function testSaleRefusedWhenTheListingDeadlinePassed() public {
        _list(alice, PRICE, listingExpiry);
        vm.warp(listingExpiry + 1);

        vm.startPrank(bob);
        usdc.approve(address(marketplace), PRICE);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.ListingExpired.selector, tokenId, listingExpiry));
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();
    }

    function testSaleRefusedWhenTheNameExpired() public {
        _list(alice, PRICE, listingExpiry);
        vm.warp(registry.record(tokenId).expiry + 1);

        vm.startPrank(bob);
        usdc.approve(address(marketplace), PRICE);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.NameNotActive.selector, tokenId));
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();
    }

    function testSaleRefusedAfterTheNameMovedToAnotherWallet() public {
        _list(alice, PRICE, listingExpiry);

        vm.prank(alice);
        nft.transferFrom(alice, bob, tokenId);

        vm.startPrank(bob);
        usdc.approve(address(marketplace), PRICE);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.SellerNoLongerOwner.selector, tokenId, alice));
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();
    }

    function testSaleRefusedWhenTheSellerRevokedApproval() public {
        _list(alice, PRICE, listingExpiry);

        vm.prank(alice);
        nft.approve(address(0), tokenId);

        vm.startPrank(bob);
        usdc.approve(address(marketplace), PRICE);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.MarketplaceNotApproved.selector, tokenId));
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();
    }

    function testSaleRefusedWhenTheTokenIsNoLongerAccepted() public {
        _list(alice, PRICE, listingExpiry);
        tokenTreasury.setTokenAllowed(address(usdc), false);

        vm.startPrank(bob);
        usdc.approve(address(marketplace), PRICE);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.TokenNotAccepted.selector, address(usdc)));
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();
    }

    function testSaleIsAtomicWhenThePaymentCannotBeTaken() public {
        _list(alice, PRICE, listingExpiry);

        // bob has not approved the marketplace: the NFT transfer reverts the whole sale.
        vm.prank(bob);
        vm.expectRevert();
        marketplace.buy(tokenId, PRICE);

        assertEq(nft.ownerOf(tokenId), alice, "name stayed with the seller");
        assertEq(marketplace.listingOf(tokenId).seller, alice, "listing survived a failed payment");
    }

    // ------------------------------------------------------------------
    // Fees
    // ------------------------------------------------------------------

    function testFeeIsFrozenAtListTimeAndCanOnlyGoDown() public {
        _list(alice, PRICE, listingExpiry);

        marketplace.setFeeBps(500);
        assertEq(marketplace.effectiveFeeBps(tokenId), 250, "a raise does not apply to an existing listing");

        (uint256 price, uint256 fee, uint256 proceeds,) = marketplace.quoteSale(tokenId);
        assertEq(price, PRICE);
        assertEq(fee, 2_500_000);
        assertEq(proceeds, 97_500_000);

        marketplace.setFeeBps(100);
        assertEq(marketplace.effectiveFeeBps(tokenId), 100, "a cut applies immediately");

        _buy(bob, PRICE);
        assertEq(tokenTreasury.balanceOf(address(usdc)) - feeBaseline, 1_000_000, "1% of 100 USDC");
    }

    function testFeeCeilingIsEnforced() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.FeeTooHigh.selector, 1_001));
        marketplace.setFeeBps(1_001);

        marketplace.setFeeBps(0);
        _list(alice, PRICE, listingExpiry);
        _buy(bob, PRICE);
        assertEq(tokenTreasury.balanceOf(address(usdc)) - feeBaseline, 0, "no fee means the seller gets everything");
    }

    function testFeeChangeNeedsTheOwnerOrTheOperatorRole() public {
        // No role set on this deployment, so only the owner may change the fee, and the revert
        // names the missing operator permission rather than a generic ownership error.
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.NotOperator.selector, alice));
        marketplace.setFeeBps(100);
    }

    // ------------------------------------------------------------------
    // Expiry, reclaim and cleanup
    // ------------------------------------------------------------------

    function testAnyoneCanPruneADeadListing() public {
        _list(alice, PRICE, listingExpiry);
        vm.warp(listingExpiry + 1);

        vm.prank(bob);
        vm.expectEmit(true, true, false, true, address(marketplace));
        emit IArabixMarketplace.ListingPruned(tokenId, alice, 3);
        marketplace.prune(tokenId);

        assertEq(marketplace.listingOf(tokenId).seller, address(0));
    }

    function testPruneRefusesALiveListing() public {
        _list(alice, PRICE, listingExpiry);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.NotPrunable.selector, tokenId));
        marketplace.prune(tokenId);
    }

    function testPruneClearsAListingAfterTheNameMoved() public {
        _list(alice, PRICE, listingExpiry);
        vm.prank(alice);
        nft.transferFrom(alice, bob, tokenId);

        vm.prank(bob);
        vm.expectEmit(true, true, false, true, address(marketplace));
        emit IArabixMarketplace.ListingPruned(tokenId, alice, 1);
        marketplace.prune(tokenId);
    }

    function testReclaimedNameCanBeListedAgainByItsNewOwner() public {
        _list(alice, PRICE, listingExpiry);

        // Let the name lapse past grace and let bob reclaim it through the real registrar.
        vm.warp(registry.record(tokenId).expiry + registry.gracePeriod() + 1);
        _registerWithToken("clinic", bob, 1);

        // The stale listing cannot settle: the reclaimed token is a live name again, but the
        // listing belongs to the previous owner and its deadline passed with the old name.
        vm.startPrank(bob);
        usdc.approve(address(marketplace), PRICE);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.ListingExpired.selector, tokenId, listingExpiry));
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();

        // The new owner's listing replaces it, and the name is sellable again.
        vm.startPrank(bob);
        nft.approve(address(marketplace), tokenId);
        marketplace.list(tokenId, address(usdc), 40_000000, uint64(block.timestamp + 1 days));
        vm.stopPrank();

        assertEq(marketplace.listingOf(tokenId).seller, bob);
    }

    // ------------------------------------------------------------------
    // Reentrancy
    // ------------------------------------------------------------------

    function testAReentrantTokenCannotSellTheSameNameTwice() public {
        ReentrantToken token = new ReentrantToken();
        tokenTreasury.setTokenAllowed(address(token), true);
        token.mint(bob, 1_000_000000);

        vm.startPrank(alice);
        nft.approve(address(marketplace), tokenId);
        marketplace.list(tokenId, address(token), PRICE, listingExpiry);
        vm.stopPrank();

        // Arm the token to try the same purchase again from inside the payment pull.
        token.arm(address(marketplace), abi.encodeCall(ArabixMarketplace.buy, (tokenId, PRICE)));

        vm.startPrank(bob);
        token.approve(address(marketplace), PRICE);
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();

        assertEq(nft.ownerOf(tokenId), bob);
        assertFalse(token.reentered(), "the reentrant buy was rejected");
        assertEq(marketplace.listingOf(tokenId).seller, address(0), "one sale, one listing consumed");
        assertEq(token.balanceOf(bob), 1_000_000000 - PRICE, "charged exactly once");
    }

    function testAFeeOnTransferTokenCannotShortTheSeller() public {
        FeeOnTransferToken token = new FeeOnTransferToken();
        tokenTreasury.setTokenAllowed(address(token), true);
        token.mint(bob, 1_000_000000);

        vm.startPrank(alice);
        nft.approve(address(marketplace), tokenId);
        marketplace.list(tokenId, address(token), PRICE, listingExpiry);
        vm.stopPrank();

        vm.startPrank(bob);
        token.approve(address(marketplace), PRICE);
        vm.expectRevert();
        marketplace.buy(tokenId, PRICE);
        vm.stopPrank();

        assertEq(nft.ownerOf(tokenId), alice, "nothing settled");
        assertEq(token.balanceOf(bob), 1_000_000000, "buyer was not charged");
    }

    // ------------------------------------------------------------------
    // Listing history
    // ------------------------------------------------------------------

    function testListingLifecycleEmitsItsHistory() public {
        vm.prank(alice);
        nft.approve(address(marketplace), tokenId);

        vm.expectEmit(true, true, true, true, address(marketplace));
        emit IArabixMarketplace.Listed(tokenId, alice, address(usdc), PRICE, listingExpiry);
        vm.prank(alice);
        marketplace.list(tokenId, address(usdc), PRICE, listingExpiry);

        vm.expectEmit(true, false, false, true, address(marketplace));
        emit IArabixMarketplace.ListingUpdated(tokenId, 120_000000, listingExpiry);
        vm.prank(alice);
        marketplace.updateListing(tokenId, 120_000000, listingExpiry);

        vm.expectEmit(true, true, false, true, address(marketplace));
        emit IArabixMarketplace.Delisted(tokenId, alice);
        vm.prank(alice);
        marketplace.delist(tokenId);
    }

    function testIsListingLiveTracksTheSameChecksAsBuy() public {
        assertFalse(marketplace.isListingLive(tokenId), "not listed");

        _list(alice, PRICE, listingExpiry);
        assertTrue(marketplace.isListingLive(tokenId));

        vm.warp(listingExpiry + 1);
        assertFalse(marketplace.isListingLive(tokenId), "deadline passed");
    }

    function testRegistryIsTheLivenessAuthority() public view {
        assertEq(address(marketplace.registry()), address(registry));
        assertEq(address(marketplace.nft()), address(nft));
        assertEq(address(marketplace.treasury()), address(tokenTreasury));
    }

    function testMarketplaceCannotBeDeployedWithAZeroAddress() public {
        vm.expectRevert(ArabixMarketplace.ZeroAddress.selector);
        new ArabixMarketplace(
            IArabixNFT(address(nft)),
            ArabixRegistry(address(0)),
            IArabixTokenTreasury(address(tokenTreasury)),
            address(this)
        );
    }
}
