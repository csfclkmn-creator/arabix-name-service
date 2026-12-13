// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {FlatPricing} from "../src/FlatPricing.sol";
import {IArabixPricing} from "../src/interfaces/IArabixPricing.sol";
import {IArabixRegistry} from "../src/interfaces/IArabixRegistry.sol";
import {NameUtils} from "../src/libraries/NameUtils.sol";
import {NameUtilsHarness} from "./NameUtilsHarness.sol";

contract ArabixRegistryTest is Test {
    ArabixRegistry internal registry;
    FlatPricing internal pricing;
    NameUtilsHarness internal names;

    address internal alice;
    address internal bob;
    address internal treasury;
    address internal resolver;

    uint256 internal constant FEE_5PLUS = 0.002 ether;
    uint256 internal constant FEE_4 = 0.01 ether;
    uint256 internal constant FEE_3 = 0.05 ether;

    function setUp() public {
        alice = makeAddr("alice");
        bob = makeAddr("bob");
        treasury = makeAddr("treasury");
        resolver = makeAddr("resolver");

        names = new NameUtilsHarness();
        pricing = new FlatPricing();
        registry = new ArabixRegistry(IArabixPricing(address(pricing)), treasury, address(this));
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
    }

    // ---------------------------------------------------------------- normalization

    function testNormalizeLowercases() public pure {
        (string memory normalized, bytes32 labelhash) = NameUtils.normalize("Doctor");
        assertEq(normalized, "doctor");
        assertEq(labelhash, keccak256(bytes("doctor")));
    }

    function testNormalizeRejectsTooShort() public {
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelLength.selector, 2));
        names.normalize("ab");
    }

    function testNormalizeRejectsTooLong() public {
        bytes memory long = new bytes(64);
        for (uint256 i = 0; i < 64; i++) {
            long[i] = "a";
        }
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelLength.selector, 64));
        names.normalize(string(long));
    }

    function testNormalizeRejectsUnderscore() public {
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelCharacter.selector, uint8(0x5F)));
        names.normalize("do_ctor");
    }

    function testNormalizeRejectsNonAscii() public {
        // Arabic script is out of scope for the skeleton: first byte of "طبيب".
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelCharacter.selector, uint8(0xD8)));
        names.normalize(unicode"طبيب");
    }

    function testNormalizeRejectsLeadingAndTrailingHyphen() public {
        vm.expectRevert(NameUtils.HyphenAtEdge.selector);
        names.normalize("-doctor");
        vm.expectRevert(NameUtils.HyphenAtEdge.selector);
        names.normalize("doctor-");
    }

    function testNormalizeAcceptsInternalHyphenAndDigits() public {
        (string memory normalized,) = NameUtils.normalize("Med-Route24");
        assertEq(normalized, "med-route24");
    }

    // ---------------------------------------------------------------- pricing

    function testPricingTiers() public view {
        assertEq(pricing.price("abc", 1), FEE_3);
        assertEq(pricing.price("abcd", 1), FEE_4);
        assertEq(pricing.price("abcde", 1), FEE_5PLUS);
        assertEq(pricing.price("doctor", 3), FEE_5PLUS * 3);
    }

    function testPricingRejectsZeroYears() public {
        vm.expectRevert("years=0");
        pricing.price("doctor", 0);
    }

    function testPricingRejectsInvalidLabel() public {
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelCharacter.selector, uint8(0x5F)));
        pricing.price("Doc_or", 1);
    }

    // ---------------------------------------------------------------- registration

    function testRegisterMintsNameAndStoresRecord() public {
        uint256 tokenId = registry.tokenIdOf("doctor");

        vm.prank(alice);
        uint256 minted = registry.register{value: FEE_5PLUS}("Doctor", alice, resolver, 1);

        assertEq(minted, tokenId);
        assertEq(registry.ownerOf(tokenId), alice);
        assertEq(registry.labelOf(tokenId), "doctor");
        assertFalse(registry.available("doctor"));

        IArabixRegistry.Record memory rec = registry.record(tokenId);
        assertEq(rec.resolver, resolver);
        assertEq(rec.expiry, uint64(block.timestamp) + 365 days);
    }

    function testRegisterRejectsZeroOwner() public {
        vm.expectRevert(ArabixRegistry.ZeroAddress.selector);
        registry.register{value: FEE_5PLUS}("doctor", address(0), resolver, 1);
    }

    function testRegisterRejectsInvalidYears() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.InvalidYears.selector, 0));
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 0);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.InvalidYears.selector, 11));
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 11);
    }

    function testRegisterRejectsTakenName() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registry.register{value: FEE_5PLUS}("DOCTOR", bob, resolver, 1);
    }

    function testRegisterRejectsUnderpayment() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.Underpaid.selector, FEE_5PLUS, FEE_5PLUS - 1));
        registry.register{value: FEE_5PLUS - 1}("doctor", alice, resolver, 1);
    }

    function testRegisterRefundsExcess() public {
        uint256 before = alice.balance;
        vm.prank(alice);
        registry.register{value: 1 ether}("doctor", alice, resolver, 1);
        assertEq(alice.balance, before - FEE_5PLUS);
        assertEq(address(registry).balance, FEE_5PLUS);
    }

    function testRegisterMultiYearPrice() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.Underpaid.selector, FEE_5PLUS * 2, FEE_5PLUS));
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 2);

        registry.register{value: FEE_5PLUS * 2}("doctor", alice, resolver, 2);
        assertEq(registry.record(registry.tokenIdOf("doctor")).expiry, uint64(block.timestamp) + 730 days);
    }

    // ---------------------------------------------------------------- renewal

    function testRenewExtendsFromCurrentExpiry() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
        uint256 tokenId = registry.tokenIdOf("doctor");
        uint64 firstExpiry = registry.record(tokenId).expiry;

        vm.warp(block.timestamp + 100 days);
        registry.renew{value: FEE_5PLUS}("doctor", 1);

        assertEq(registry.record(tokenId).expiry, firstExpiry + 365 days);
    }

    function testRenewDuringGraceRestartsFromNow() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
        uint256 tokenId = registry.tokenIdOf("doctor");
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(uint256(expiry) + 10 days); // inside the 30 day grace period
        registry.renew{value: FEE_5PLUS}("doctor", 1);

        assertEq(registry.record(tokenId).expiry, uint64(block.timestamp) + 365 days);
    }

    function testRenewRejectsUnregisteredName() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NotRenewable.selector, "doctor"));
        registry.renew{value: FEE_5PLUS}("doctor", 1);
    }

    function testRenewRejectsAfterGrace() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
        uint64 expiry = registry.record(registry.tokenIdOf("doctor")).expiry;
        vm.warp(uint256(expiry) + 31 days);

        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NotRenewable.selector, "doctor"));
        registry.renew{value: FEE_5PLUS}("doctor", 1);
    }

    // ---------------------------------------------------------------- expiry and reclaim

    function testNameStaysTakenDuringGrace() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
        uint64 expiry = registry.record(registry.tokenIdOf("doctor")).expiry;

        vm.warp(uint256(expiry) + 29 days);
        assertFalse(registry.available("doctor"));
        assertFalse(registry.expired(registry.tokenIdOf("doctor")));
    }

    function testNameBecomesAvailableAfterGrace() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
        uint64 expiry = registry.record(registry.tokenIdOf("doctor")).expiry;

        vm.warp(uint256(expiry) + 30 days + 1);
        assertTrue(registry.available("doctor"));
        assertTrue(registry.expired(registry.tokenIdOf("doctor")));
    }

    function testReclaimAfterGraceReissuesToNewOwner() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
        uint256 tokenId = registry.tokenIdOf("doctor");
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(uint256(expiry) + 31 days);
        registry.register{value: FEE_5PLUS}("doctor", bob, address(0), 1);

        assertEq(registry.ownerOf(tokenId), bob);
        assertEq(registry.record(tokenId).resolver, address(0));
        assertEq(registry.record(tokenId).expiry, uint64(block.timestamp) + 365 days);
    }

    // ---------------------------------------------------------------- resolver and transfer

    function testSetResolverRequiresOwnerOrApproval() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, address(0), 1);
        uint256 tokenId = registry.tokenIdOf("doctor");

        vm.prank(bob);
        vm.expectRevert(ArabixRegistry.NotAuthorized.selector);
        registry.setResolver(tokenId, resolver);

        vm.prank(alice);
        registry.setResolver(tokenId, resolver);
        assertEq(registry.record(tokenId).resolver, resolver);

        vm.prank(alice);
        registry.approve(bob, tokenId);
        vm.prank(bob);
        registry.setResolver(tokenId, address(0));
        assertEq(registry.record(tokenId).resolver, address(0));
    }

    function testSetResolverRejectsUnknownToken() public {
        vm.expectRevert(ArabixRegistry.NotAuthorized.selector);
        registry.setResolver(123, resolver);
    }

    function testTransferMovesOwnershipAndKeepsRecord() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
        uint256 tokenId = registry.tokenIdOf("doctor");
        uint64 expiry = registry.record(tokenId).expiry;

        vm.prank(alice);
        registry.transferFrom(alice, bob, tokenId);

        assertEq(registry.ownerOf(tokenId), bob);
        assertEq(registry.record(tokenId).resolver, resolver);
        assertEq(registry.record(tokenId).expiry, expiry);
    }

    // ---------------------------------------------------------------- admin

    function testWithdrawSendsBalanceToTreasury() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);

        registry.withdraw();

        assertEq(treasury.balance, FEE_5PLUS);
        assertEq(address(registry).balance, 0);
    }

    function testAdminSettersAreOwnerOnly() public {
        vm.prank(bob);
        vm.expectRevert();
        registry.setTreasury(bob);

        registry.setTreasury(bob);
        assertEq(registry.treasury(), bob);
    }

    function testPricingCannotBeZeroAtRegistration() public {
        registry.setPricing(IArabixPricing(address(0)));
        vm.expectRevert(ArabixRegistry.PricingNotSet.selector);
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
    }

    function testTokenUriRequiresExistingToken() public {
        vm.expectRevert();
        registry.tokenURI(42);
    }

    function testTokenUriUsesBaseUri() public {
        registry.register{value: FEE_5PLUS}("doctor", alice, resolver, 1);
        registry.setBaseURI("ipfs://bafyexample/");
        uint256 tokenId = registry.tokenIdOf("doctor");
        assertEq(registry.tokenURI(tokenId), string.concat("ipfs://bafyexample/", vm.toString(tokenId)));
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzzNormalizeIsIdempotent(uint256 seed) public pure {
        bytes memory alphabet = "abcdefghijklmnopqrstuvwxyz0123456789-";
        uint256 length = 3 + (seed % 20);
        bytes memory raw = new bytes(length);
        for (uint256 i = 0; i < length; i++) {
            uint256 index = uint256(keccak256(abi.encode(seed, i))) % alphabet.length;
            raw[i] = alphabet[index];
        }
        if (raw[0] == 0x2D) raw[0] = "a";
        if (raw[length - 1] == 0x2D) raw[length - 1] = "a";

        (string memory once,) = NameUtils.normalize(string(raw));
        (string memory twice,) = NameUtils.normalize(once);
        assertEq(once, twice);
    }
}
