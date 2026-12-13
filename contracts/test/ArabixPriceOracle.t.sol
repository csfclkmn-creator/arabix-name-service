// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {FlatPricing} from "../src/FlatPricing.sol";
import {IArabixPricing} from "../src/interfaces/IArabixPricing.sol";
import {NameUtils} from "../src/libraries/NameUtils.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

contract ArabixPriceOracleTest is ArabixTestBase {
    function testPricingTiers() public view {
        assertEq(oracle.price("abc", 1), FEE_3);
        assertEq(oracle.price("abcd", 1), FEE_4);
        assertEq(oracle.price("abcde", 1), FEE_5PLUS);
        assertEq(oracle.price("doctor", 3), FEE_5PLUS * 3);
    }

    function testPricingRejectsZeroYears() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixPriceOracle.InvalidTerm.selector, 0));
        oracle.price("doctor", 0);
    }

    function testPricingRejectsAboveMaximumTerm() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixPriceOracle.InvalidTerm.selector, 11));
        oracle.price("doctor", 11);
    }

    function testPricingRejectsInvalidLabel() public {
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelCharacter.selector, uint8(0x5F)));
        oracle.price("Doc_or", 1);
    }

    function testPricingRejectsNonCanonicalLabel() public {
        vm.expectRevert(ArabixPriceOracle.NonCanonicalLabel.selector);
        oracle.price("Doctor", 1);
    }

    function testLengthOverrideReplacesTierPrice() public {
        oracle.setLengthPrice(6, 0.5 ether);
        assertEq(oracle.price("doctor", 1), 0.5 ether);
        assertEq(oracle.price("docto", 1), FEE_5PLUS);
    }

    function testClearingLengthOverrideFallsBackToTier() public {
        oracle.setLengthPrice(6, 0.5 ether);
        oracle.setLengthPrice(6, 0);
        assertEq(oracle.price("doctor", 1), FEE_5PLUS);
    }

    function testLengthOverrideBounds() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixPriceOracle.InvalidLength.selector, 2));
        oracle.setLengthPrice(2, 1 ether);

        vm.expectRevert(abi.encodeWithSelector(ArabixPriceOracle.InvalidLength.selector, 64));
        oracle.setLengthPrice(64, 1 ether);
    }

    function testTierPriceUpdateAppliesToNewQuotes() public {
        oracle.setTierPrices(1 ether, 2 ether, 3 ether);
        assertEq(oracle.price("abc", 1), 1 ether);
        assertEq(oracle.price("abcd", 2), 4 ether);
        assertEq(oracle.price("abcde", 2), 6 ether);
    }

    function testOracleSettersAreOwnerOnly() public {
        vm.prank(bob);
        vm.expectRevert();
        oracle.setTierPrices(1, 1, 1);

        vm.prank(bob);
        vm.expectRevert();
        oracle.setLengthPrice(6, 1);
    }

    function testFuzzPriceIsLinearInYears(uint64 term) public view {
        term = uint64(bound(term, 1, 10));
        assertEq(oracle.price("doctor", term), FEE_5PLUS * term);
    }

    function testFlatPricingRemainsAValidPolicy() public {
        FlatPricing flat = new FlatPricing();
        IArabixPricing policy = IArabixPricing(address(flat));
        assertEq(policy.price("doctor", 2), FEE_5PLUS * 2);
    }
}
