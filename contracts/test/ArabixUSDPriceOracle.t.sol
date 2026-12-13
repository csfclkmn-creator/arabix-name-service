// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {stdError} from "forge-std/StdError.sol";

import {ArabixUSDPriceOracle} from "../src/ArabixUSDPriceOracle.sol";

/// @notice The proposed annual schedule: $30 / $15 / $10 / $5 per year, in 6-decimal units.
contract ArabixUSDPriceOracleTest is Test {
    ArabixUSDPriceOracle internal oracle;

    address internal alice = address(0xA11CE);

    uint256 internal constant P3 = 30_000000;
    uint256 internal constant P4 = 15_000000;
    uint256 internal constant P5 = 10_000000;
    uint256 internal constant P6 = 5_000000;

    function setUp() public {
        oracle = new ArabixUSDPriceOracle(P3, P4, P5, P6, 6, address(this));
    }

    function testQuotesTheProposedTiersPerYear() public view {
        assertEq(oracle.price("abc", 1), 30_000000, "3 characters: $30");
        assertEq(oracle.price("abcd", 1), 15_000000, "4 characters: $15");
        assertEq(oracle.price("abcde", 1), 10_000000, "5 characters: $10");
        assertEq(oracle.price("abcdef", 1), 5_000000, "6 characters: $5");
        assertEq(oracle.price("averylonglabel", 1), 5_000000, "6+ characters: $5");
    }

    function testTermMultipliesTheAnnualPrice() public view {
        for (uint64 term = 1; term <= 10; term++) {
            assertEq(oracle.price("abc", term), 30_000000 * term, "3 characters");
            assertEq(oracle.price("abcdef", term), 5_000000 * term, "6 characters");
        }
    }

    function testDecimalsAreTheQuoteScale() public view {
        assertEq(oracle.decimals(), 6);
        // 30 dollars is 30 whole units of a 6-decimal token, never 30 wei.
        assertEq(oracle.price("abc", 1), 30 * 10 ** oracle.decimals());
    }

    function testAnnualPriceOfMatchesTheTier() public view {
        assertEq(oracle.annualPriceOf(3), P3);
        assertEq(oracle.annualPriceOf(4), P4);
        assertEq(oracle.annualPriceOf(5), P5);
        assertEq(oracle.annualPriceOf(6), P6);
        assertEq(oracle.annualPriceOf(63), P6);
    }

    function testOwnerCanChangeEveryTier() public {
        oracle.setTierPrices(90_000000, 40_000000, 20_000000, 8_000000);

        assertEq(oracle.price("abc", 1), 90_000000);
        assertEq(oracle.price("abcd", 1), 40_000000);
        assertEq(oracle.price("abcde", 1), 20_000000);
        assertEq(oracle.price("abcdef", 1), 8_000000);
    }

    function testPerLengthOverrideWins() public {
        oracle.setLengthPrice(7, 42_000000);

        assertEq(oracle.price("abcdefg", 1), 42_000000, "override");
        assertEq(oracle.price("abcdefg", 2), 84_000000, "override x term");
        assertEq(oracle.price("abcdef", 1), 5_000000, "other lengths keep the tier");
    }

    function testClearingAnOverrideFallsBackToTheTier() public {
        oracle.setLengthPrice(7, 42_000000);
        oracle.setLengthPrice(7, 0);

        assertEq(oracle.price("abcdefg", 1), 5_000000);
    }

    function testRejectsNonCanonicalLabel() public {
        vm.expectRevert(ArabixUSDPriceOracle.NonCanonicalLabel.selector);
        oracle.price("ABC", 1);

        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("InvalidLabelCharacter(uint8)")), 0x5F));
        oracle.price("a_b", 1);
    }

    function testRejectsInvalidTerm() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixUSDPriceOracle.InvalidTerm.selector, 0));
        oracle.price("abc", 0);

        vm.expectRevert(abi.encodeWithSelector(ArabixUSDPriceOracle.InvalidTerm.selector, 11));
        oracle.price("abc", 11);
    }

    function testSettersAreOwnerOnly() public {
        vm.startPrank(alice);

        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("OwnableUnauthorizedAccount(address)")), alice));
        oracle.setTierPrices(1, 1, 1, 1);

        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("OwnableUnauthorizedAccount(address)")), alice));
        oracle.setLengthPrice(7, 1);

        vm.stopPrank();
    }

    function testRejectsAnOverrideOutsideTheLabelRange() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixUSDPriceOracle.InvalidLength.selector, 2));
        oracle.setLengthPrice(2, 1);

        vm.expectRevert(abi.encodeWithSelector(ArabixUSDPriceOracle.InvalidLength.selector, 64));
        oracle.setLengthPrice(64, 1);
    }

    function testQuoteOverflowReverts() public {
        oracle.setLengthPrice(9, type(uint256).max);

        vm.expectRevert(stdError.arithmeticError);
        oracle.price("abcdefghi", 2);
    }

    function testZeroTierIsAllowedAndQuotesZero() public {
        // A zero price is a deliberate "free" tier, not an error: the registrar refuses to settle
        // a zero token payment, which is where that decision is enforced.
        oracle.setTierPrices(0, P4, P5, P6);
        assertEq(oracle.price("abc", 1), 0);
    }
}
