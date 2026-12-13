// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixMarketplace} from "../src/ArabixMarketplace.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

/// @notice Sale consistency: for every price and every fee, what the buyer pays is exactly what
///         the seller receives plus what the treasury books.
///
/// @dev The marketplace is the one place in the protocol where two parties are paid in the same
///      transaction, so the arithmetic is the risk: a fee taken twice, a rounding direction that
///      pays the seller more than arrived, or a residual balance left in the contract. Each test
///      below reads balances rather than trusting the emitted event.
contract ArabixMarketplaceAccountingTest is ArabixTestBase {
    uint64 internal constant TERM = 1;
    /// @dev Bob's opening token balance, the ceiling for a fuzzable price.
    uint256 internal constant BOB_TOKENS = 10_000_000000;

    function setUp() public override {
        super.setUp();
        vm.warp(1_800_000_000);
    }

    /// @dev Lists `label` from alice at `price` under the current fee.
    function _listAt(string memory label, uint256 price) internal returns (uint256 tokenId) {
        _registerWithToken(label, alice, TERM);
        tokenId = _id(label);
        uint64 nameExpiry = registry.record(tokenId).expiry;

        vm.prank(alice);
        nft.setApprovalForAll(address(marketplace), true);
        vm.prank(alice);
        marketplace.list(tokenId, address(usdc), price, nameExpiry);
    }

    /// @dev Bob approves exactly the price, then buys: the allowance the UI asks for.
    function _buy(uint256 tokenId, uint256 price) internal returns (uint256 paid) {
        vm.prank(bob);
        usdc.approve(address(marketplace), price);
        vm.prank(bob);
        paid = marketplace.buy(tokenId, price);
    }

    /// @dev The split adds up exactly, for any price and any fee inside the cap.
    function testFuzzTheSaleSplitAddsUp(uint96 priceSeed, uint16 feeSeed) public {
        uint256 price = bound(priceSeed, 1, BOB_TOKENS);
        uint16 fee = uint16(bound(feeSeed, 0, marketplace.MAX_FEE_BPS()));
        marketplace.setFeeBps(fee);

        uint256 tokenId = _listAt("doctor", price);

        uint256 sellerBefore = usdc.balanceOf(alice);
        uint256 buyerBefore = usdc.balanceOf(bob);
        uint256 treasuryBefore = tokenTreasury.balanceOf(address(usdc));

        uint256 paid = _buy(tokenId, price);

        uint256 expectedFee = (price * fee) / 10_000;
        uint256 sellerProceeds = price - expectedFee;

        assertEq(paid, price, "the buyer pays the listed price");
        assertEq(usdc.balanceOf(bob), buyerBefore - price, "and nothing more");
        assertEq(usdc.balanceOf(alice), sellerBefore + sellerProceeds, "the seller receives the proceeds");
        assertEq(tokenTreasury.balanceOf(address(usdc)), treasuryBefore + expectedFee, "the fee is booked");
        assertEq(sellerProceeds + expectedFee, price, "proceeds plus fee equal the price");
        assertEq(usdc.balanceOf(address(marketplace)), 0, "the marketplace keeps no tokens");
        assertEq(nft.ownerOf(tokenId), bob, "the name moved to the buyer");
    }

    /// @dev Rounding always favours the buyer, never mints value: fee is floored, so
    ///      proceeds + fee == price exactly even for an odd price.
    function testFuzzRoundingNeverCreatesValue(uint256 priceSeed, uint16 feeSeed) public {
        uint256 price = bound(priceSeed, 1, BOB_TOKENS);
        uint16 fee = uint16(bound(feeSeed, 0, marketplace.MAX_FEE_BPS()));
        marketplace.setFeeBps(fee);

        uint256 tokenId = _listAt("doctor", price);
        (uint256 quoted, uint256 quotedFee, uint256 quotedProceeds,) = marketplace.quoteSale(tokenId);

        assertEq(quoted, price);
        assertEq(quotedFee + quotedProceeds, price, "the quote never over- or under-allocates");
        assertLe(quotedFee, (price * fee) / 10_000, "the fee is never rounded up");
    }

    /// @dev A fee change after listing can only lower the cut, for any pair of fees.
    function testFuzzFeeChangeOnlyLowersTheFrozenCut(uint16 listFee, uint16 laterFee) public {
        uint16 first = uint16(bound(listFee, 0, marketplace.MAX_FEE_BPS()));
        uint16 second = uint16(bound(laterFee, 0, marketplace.MAX_FEE_BPS()));
        marketplace.setFeeBps(first);

        uint256 tokenId = _listAt("doctor", 100_000000);
        marketplace.setFeeBps(second);

        uint16 expected = first < second ? first : second;
        assertEq(marketplace.effectiveFeeBps(tokenId), expected, "the effective fee is the lower of the two");

        (, uint256 fee,,) = marketplace.quoteSale(tokenId);
        assertEq(fee, (uint256(100_000000) * expected) / 10_000);
    }

    /// @dev The same listing cannot settle twice in one block: the second buy finds nothing.
    function testASecondBuyInTheSameBlockFindsNothing() public {
        uint256 tokenId = _listAt("doctor", 50_000000);

        _buy(tokenId, 50_000000);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.NotListed.selector, tokenId));
        marketplace.buy(tokenId, 50_000000);
    }

    /// @dev The marketplace holds no native currency and no tokens before or after a sale.
    function testTheMarketplaceHoldsNothing() public {
        uint256 tokenId = _listAt("doctor", 50_000000);

        assertEq(address(marketplace).balance, 0, "no native balance while listed");
        assertEq(usdc.balanceOf(address(marketplace)), 0, "no token balance while listed");

        _buy(tokenId, 50_000000);

        assertEq(address(marketplace).balance, 0, "no native balance after the sale");
        assertEq(usdc.balanceOf(address(marketplace)), 0, "no token balance after the sale");
    }

    /// @dev A zero-fee sale pays the seller the whole price and books nothing.
    function testAZeroFeeSalePaysTheSellerEverything() public {
        marketplace.setFeeBps(0);
        uint256 tokenId = _listAt("doctor", 77_000000);

        uint256 sellerBefore = usdc.balanceOf(alice);
        uint256 treasuryBefore = tokenTreasury.balanceOf(address(usdc));

        _buy(tokenId, 77_000000);

        assertEq(usdc.balanceOf(alice), sellerBefore + 77_000000);
        assertEq(tokenTreasury.balanceOf(address(usdc)), treasuryBefore, "no fee is booked");
    }

    /// @dev The fee ceiling is enforced on the setter, so no fuzzable value above 1000 bps lands.
    function testTheFeeCeilingHoldsForAnyValue(uint16 attempted) public {
        if (attempted > marketplace.MAX_FEE_BPS()) {
            vm.expectRevert(abi.encodeWithSelector(ArabixMarketplace.FeeTooHigh.selector, attempted));
            marketplace.setFeeBps(attempted);
            assertEq(marketplace.feeBps(), marketplace.DEFAULT_FEE_BPS());
        } else {
            marketplace.setFeeBps(attempted);
            assertEq(marketplace.feeBps(), attempted);
        }
    }
}
