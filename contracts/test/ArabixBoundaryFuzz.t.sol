// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixMarketplace} from "../src/ArabixMarketplace.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";
import {NameUtilsHarness} from "./NameUtilsHarness.sol";

/// @notice Expiration and grace boundaries, and integer edges, fuzzed rather than sampled.
///
/// @dev The lifecycle is defined by two comparisons: `now <= expiry` (active) and
///      `now > expiry + grace` (reclaimable). Both are tested at the exact second and on both
///      sides of it, because an off-by-one in either direction silently changes who may resolve,
///      renew or reclaim a name. `ArabixRegistry.expired()` means past expiry *plus grace*; the
///      ordinary meaning of "expired" is past expiry. The tests below keep the two apart on
///      purpose, since the admin panel has to label which one it shows.
contract ArabixBoundaryFuzzTest is ArabixTestBase {
    uint64 internal constant TERM = 1;

    NameUtilsHarness internal harness;

    function setUp() public override {
        super.setUp();
        harness = new NameUtilsHarness();
        vm.warp(1_800_000_000);
    }

    /// @dev `isActive` is true up to and including the expiry second, and false from the next one.
    function testFuzzIsActiveIsExactAroundExpiry(uint256 offset, bool beforeExpiry) public {
        offset = beforeExpiry ? bound(offset, 0, 365 days) : bound(offset, 1, 365 days);
        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");
        uint256 expiry = registry.record(tokenId).expiry;

        uint256 at = beforeExpiry ? expiry - offset : expiry + offset;
        vm.warp(at);

        assertEq(registry.isActive(tokenId), beforeExpiry, "isActive flips exactly at expiry");
        assertEq(resolver.isResolvable(bytes32(tokenId)), beforeExpiry, "resolution follows isActive");
    }

    /// @dev Writes are refused from the second after expiry, while renewal stays open in grace.
    function testFuzzResolverWritesStopAtExpiryRenewalContinues(uint256 intoGrace) public {
        intoGrace = bound(intoGrace, 0, uint256(registry.gracePeriod()) - 1);
        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");
        uint256 expiry = registry.record(tokenId).expiry;

        vm.warp(expiry + 1 + intoGrace);

        vm.prank(alice);
        vm.expectRevert(ArabixRegistry.NotAuthorized.selector);
        registry.setResolver(tokenId, address(resolver));

        vm.prank(alice);
        vm.expectRevert();
        resolver.setAddr(bytes32(tokenId), alice);

        uint256 price = oracle.priceOf("doctor", TERM);
        vm.prank(alice);
        registrar.renew{value: price}("doctor", TERM);
        assertEq(registry.record(tokenId).expiry, block.timestamp + uint256(TERM) * 365 days);
    }

    /// @dev Availability flips exactly one second after `expiry + grace`, for every grace value.
    function testFuzzAvailabilityFlipsAfterGrace(uint64 graceDays, uint256 offset) public {
        uint64 grace = uint64(bound(graceDays, 0, 365)) * 1 days;
        offset = bound(offset, 0, 30 days);
        registry.setGracePeriod(grace);

        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");
        uint256 graceEnd = uint256(registry.record(tokenId).expiry) + grace;

        vm.warp(graceEnd);
        assertFalse(registry.available("doctor"), "the last grace second is not available");
        assertFalse(registry.expired(tokenId), "expired() is past grace, not at its end");

        vm.warp(graceEnd + 1 + offset);
        assertTrue(registry.available("doctor"), "available once grace has ended");
        assertTrue(registry.expired(tokenId), "expired() agrees after grace");
    }

    /// @dev A name in grace is not available at any point inside the window, for any grace value.
    function testFuzzNameStaysTakenThroughoutGrace(uint64 graceDays, uint256 inside) public {
        uint64 grace = uint64(bound(graceDays, 1, 365)) * 1 days;
        registry.setGracePeriod(grace);
        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");
        uint256 expiry = registry.record(tokenId).expiry;

        inside = bound(inside, 0, grace - 1);
        vm.warp(expiry + 1 + inside);

        assertFalse(registry.available("doctor"), "inside grace the name is taken");
        assertFalse(registry.isActive(tokenId), "but it no longer resolves");
        assertFalse(registry.expired(tokenId), "and it is not yet reclaimable by expired()");
    }

    /// @dev A term of N years is exactly N * 365 days from the registration block.
    function testFuzzTermYearsSetAnExactExpiry(uint8 term) public {
        uint8 years_ = uint8(bound(term, 1, 10));
        uint256 startedAt = block.timestamp;

        _register("doctor", alice, years_);

        assertEq(registry.record(_id("doctor")).expiry, startedAt + uint256(years_) * 365 days);
    }

    /// @dev Terms outside 1..10 are refused at both entry points, before any state is written.
    function testFuzzOutOfRangeTermsAreRefused(uint8 term) public {
        vm.assume(term == 0 || term > 10);
        uint256 price = 1 ether;

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.InvalidTerm.selector, term));
        registrar.register{value: price}("doctor", alice, address(resolver), term);

        assertEq(nft.balanceOf(alice), 0, "no token is minted for an invalid term");
    }

    /// @dev Label length is bounded at 3 and 63 bytes, and every other length is refused.
    function testFuzzLabelLengthIsBounded(uint256 length) public {
        length = bound(length, 0, 80);
        bytes memory raw = new bytes(length);
        for (uint256 i = 0; i < length; i++) {
            raw[i] = "a";
        }

        if (length >= 3 && length <= 63) {
            (string memory normalized, bytes32 labelhash) = harness.normalize(string(raw));
            assertEq(bytes(normalized).length, length);
            assertEq(labelhash, keccak256(raw));
        } else {
            vm.expectRevert();
            harness.normalize(string(raw));
        }
    }

    /// @dev The quote is per-year times years, with the overflow guard in front of the multiply.
    function testFuzzPriceIsLinearInTerm(uint96 perYear, uint8 term) public {
        uint8 years_ = uint8(bound(term, 1, 10));
        perYear = uint96(bound(perYear, 1, type(uint96).max));
        oracle.setLengthPrice(6, perYear);

        assertEq(oracle.priceOf("doctor", years_), uint256(perYear) * years_);
    }

    /// @dev Renewal inside grace restarts from the renewal block, not from the lapsed expiry, so
    ///      waiting until the last day of grace buys no extra time.
    function testFuzzRenewalInsideGraceRestartsFromNow(uint256 intoGrace) public {
        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");
        uint256 graceEnd = uint256(registry.record(tokenId).expiry) + registry.gracePeriod();

        intoGrace = bound(intoGrace, 0, graceEnd - uint256(registry.record(tokenId).expiry) - 1);
        vm.warp(uint256(registry.record(tokenId).expiry) + 1 + intoGrace);

        uint256 price = oracle.priceOf("doctor", TERM);
        vm.prank(alice);
        registrar.renew{value: price}("doctor", TERM);

        assertEq(registry.record(tokenId).expiry, block.timestamp + 365 days);
    }

    /// @dev A listing deadline can be at the name's expiry, never past it.
    function testFuzzListingDeadlineIsCappedAtTheNameExpiry(uint64 offset) public {
        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");
        uint64 nameExpiry = registry.record(tokenId).expiry;
        offset = uint64(bound(offset, 0, 365 days));

        vm.startPrank(alice);
        nft.setApprovalForAll(address(marketplace), true);

        if (offset == 0) {
            marketplace.list(tokenId, address(usdc), 10_000000, nameExpiry);
            assertEq(marketplace.listingOf(tokenId).expiresAt, nameExpiry);
        } else {
            vm.expectRevert(
                abi.encodeWithSelector(ArabixMarketplace.ListingOutlivesName.selector, nameExpiry + offset, nameExpiry)
            );
            marketplace.list(tokenId, address(usdc), 10_000000, nameExpiry + offset);
        }
        vm.stopPrank();
    }

    /// @dev Maximum-length labels are accepted end to end, and the price tier is the 5+ tier.
    function testMaximumLengthLabelRegisters() public {
        bytes memory raw = new bytes(63);
        for (uint256 i = 0; i < 63; i++) {
            raw[i] = "a";
        }
        string memory label = string(raw);

        _register(label, alice, TERM);

        assertEq(nft.ownerOf(_id(label)), alice);
        assertEq(oracle.priceOf(label, TERM), FEE_5PLUS * TERM);
    }

    /// @dev A one-second difference around the grace boundary changes who can register, so the
    ///      boundary is asserted rather than assumed.
    function testGraceBoundaryIsOneSecondWide() public {
        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");
        uint256 graceEnd = uint256(registry.record(tokenId).expiry) + registry.gracePeriod();

        vm.warp(graceEnd);
        assertFalse(registry.available("doctor"));
        vm.warp(graceEnd + 1);
        assertTrue(registry.available("doctor"));
    }
}
