// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {IArabixPricing} from "../src/interfaces/IArabixPricing.sol";
import {NameUtils} from "../src/libraries/NameUtils.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

contract ArabixRegistrarTest is ArabixTestBase {
    function testRegisterMintsNameAndStoresRecord() public {
        uint256 tokenId = _id("doctor");

        vm.prank(alice);
        uint256 minted = registrar.register{value: FEE_5PLUS}("Doctor", alice, address(resolver), 1);

        assertEq(minted, tokenId);
        assertEq(nft.ownerOf(tokenId), alice);
        assertEq(registry.labelOf(tokenId), "doctor");
        assertFalse(registry.available("doctor"));
        assertEq(registry.record(tokenId).resolver, address(resolver));
        assertEq(registry.record(tokenId).expiry, uint64(block.timestamp) + 365 days);
    }

    function testRegisterRejectsZeroOwner() public {
        vm.expectRevert();
        registrar.register{value: FEE_5PLUS}("doctor", address(0), address(resolver), 1);
    }

    function testRegisterRejectsInvalidYears() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.InvalidTerm.selector, 0));
        registrar.register{value: FEE_5PLUS}("doctor", alice, address(resolver), 0);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.InvalidTerm.selector, 11));
        registrar.register{value: FEE_5PLUS}("doctor", alice, address(resolver), 11);
        vm.stopPrank();
    }

    function testRegisterRejectsTakenName() public {
        _register("doctor", alice, 1);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registrar.register{value: FEE_5PLUS}("DOCTOR", bob, address(resolver), 1);
    }

    function testRegisterRejectsUnderpayment() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.Underpaid.selector, FEE_5PLUS, FEE_5PLUS - 1));
        registrar.register{value: FEE_5PLUS - 1}("doctor", alice, address(resolver), 1);
    }

    function testRegisterRefundsExcess() public {
        uint256 before = alice.balance;

        vm.prank(alice);
        registrar.register{value: 1 ether}("doctor", alice, address(resolver), 1);

        assertEq(alice.balance, before - FEE_5PLUS);
        assertEq(address(registrar).balance, 0, "registrar holds no funds");
        assertEq(treasury.balance(), FEE_5PLUS);
    }

    function testRegisterMultiYearPrice() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.Underpaid.selector, FEE_5PLUS * 2, FEE_5PLUS));
        registrar.register{value: FEE_5PLUS}("doctor", alice, address(resolver), 2);

        _register("doctor", alice, 2);
        assertEq(registry.record(_id("doctor")).expiry, uint64(block.timestamp) + 730 days);
    }

    function testRegisterChargesTheShorterLabelPrice() public {
        // 3-character labels cost more; paying the 5+ price must be rejected.
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.Underpaid.selector, FEE_3, FEE_5PLUS));
        registrar.register{value: FEE_5PLUS}("abc", alice, address(resolver), 1);

        vm.prank(alice);
        registrar.register{value: FEE_3}("abc", alice, address(resolver), 1);
        assertEq(nft.ownerOf(_id("abc")), alice);
    }

    function testRegisterRejectsInvalidNames() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelCharacter.selector, uint8(0x5F)));
        registrar.register{value: FEE_5PLUS}("do_ctor", alice, address(resolver), 1);

        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelLength.selector, 2));
        registrar.register{value: FEE_5PLUS}("ab", alice, address(resolver), 1);

        vm.expectRevert(NameUtils.HyphenAtEdge.selector);
        registrar.register{value: FEE_5PLUS}("-doctor", alice, address(resolver), 1);

        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelCharacter.selector, uint8(0xD8)));
        registrar.register{value: FEE_5PLUS}(unicode"طبيب", alice, address(resolver), 1);
        vm.stopPrank();
    }

    function testPriceOfQuotesTheCanonicalForm() public view {
        assertEq(registrar.priceOf("Doctor", 1), FEE_5PLUS);
        assertEq(registrar.priceOf("DOCTOR", 3), FEE_5PLUS * 3);
    }

    function testRegistrationFeeReachesTreasury() public {
        _register("doctor", alice, 1);
        assertEq(treasury.balance(), FEE_5PLUS);
        assertEq(address(registrar).balance, 0);
    }

    // ---------------------------------------------------------------- renewal

    function testRenewExtendsFromCurrentExpiry() public {
        uint256 tokenId = _register("doctor", alice, 1);
        uint64 firstExpiry = registry.record(tokenId).expiry;

        vm.warp(block.timestamp + 100 days);
        vm.prank(alice);
        registrar.renew{value: FEE_5PLUS}("doctor", 1);

        assertEq(registry.record(tokenId).expiry, firstExpiry + 365 days);
    }

    function testRenewDuringGraceRestartsFromNow() public {
        uint256 tokenId = _register("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(uint256(expiry) + 10 days);
        vm.prank(alice);
        registrar.renew{value: FEE_5PLUS}("doctor", 1);

        assertEq(registry.record(tokenId).expiry, uint64(block.timestamp) + 365 days);
    }

    function testRenewAtTheLastGraceSecondStillWorks() public {
        uint256 tokenId = _register("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(uint256(expiry) + 30 days);
        vm.prank(alice);
        registrar.renew{value: FEE_5PLUS}("doctor", 1);

        assertEq(registry.record(tokenId).expiry, uint64(block.timestamp) + 365 days);
    }

    function testRenewRejectsUnregisteredName() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.NotAuthorizedToRenew.selector, _id("doctor")));
        registrar.renew{value: FEE_5PLUS}("doctor", 1);
    }

    function testRenewRejectsAfterGrace() public {
        uint256 tokenId = _register("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 31 days);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.NameExpired.selector, tokenId));
        registrar.renew{value: FEE_5PLUS}("doctor", 1);
    }

    function testRenewRejectsUnauthorizedCaller() public {
        uint256 tokenId = _register("doctor", alice, 1);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.NotAuthorizedToRenew.selector, tokenId));
        registrar.renew{value: FEE_5PLUS}("doctor", 1);
    }

    function testRenewAllowsApprovedOperator() public {
        uint256 tokenId = _register("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.prank(alice);
        nft.approve(bob, tokenId);

        vm.prank(bob);
        registrar.renew{value: FEE_5PLUS}("doctor", 1);

        assertEq(registry.record(tokenId).expiry, expiry + 365 days);
        assertEq(nft.ownerOf(tokenId), alice, "renewal never changes ownership");
    }

    function testRenewRejectsUnderpayment() public {
        _register("doctor", alice, 1);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.Underpaid.selector, FEE_5PLUS, 1));
        registrar.renew{value: 1}("doctor", 1);
    }

    function testRenewRefundsExcessAndPaysTreasury() public {
        _register("doctor", alice, 1);
        uint256 before = alice.balance;

        vm.prank(alice);
        registrar.renew{value: 1 ether}("doctor", 1);

        assertEq(alice.balance, before - FEE_5PLUS);
        assertEq(treasury.balance(), FEE_5PLUS * 2);
    }

    function testRenewIsBlockedForAStrangerEvenDuringGrace() public {
        uint256 tokenId = _register("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 5 days);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.NotAuthorizedToRenew.selector, tokenId));
        registrar.renew{value: FEE_5PLUS}("doctor", 1);
    }

    // ---------------------------------------------------------------- admin

    function testAdminSettersAreOwnerOnly() public {
        vm.startPrank(bob);
        vm.expectRevert();
        registrar.setPriceOracle(oracle);
        vm.expectRevert();
        registrar.setTreasury(treasury);
        vm.expectRevert();
        registrar.setRegistry(registry);
        vm.stopPrank();

        ArabixTreasury otherTreasury = new ArabixTreasury(admin);
        registrar.setTreasury(otherTreasury);
        assertEq(address(registrar.treasury()), address(otherTreasury));
    }

    function testAdminSettersRejectZeroAddress() public {
        vm.expectRevert(ArabixRegistrar.ZeroAddress.selector);
        registrar.setPriceOracle(IArabixPricing(address(0)));
    }

    function testPriceChangeIsReflectedInTheNextQuote() public {
        oracle.setTierPrices(1 ether, 2 ether, 3 ether);
        assertEq(registrar.priceOf("doctor", 1), 3 ether);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.Underpaid.selector, 3 ether, FEE_5PLUS));
        registrar.register{value: FEE_5PLUS}("doctor", alice, address(resolver), 1);
    }

    function testFuzzRegisterTermExtendsByExactYears(uint64 term) public {
        term = uint64(bound(term, 1, 10));
        uint256 tokenId = _register("doctor", alice, term);
        assertEq(registry.record(tokenId).expiry, uint64(block.timestamp) + uint256(term) * 365 days);
        assertEq(treasury.balance(), FEE_5PLUS * term);
    }
}
