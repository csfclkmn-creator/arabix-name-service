// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {IArabixRegistrar} from "../src/interfaces/IArabixRegistrar.sol";
import {IArabixTokenPricing} from "../src/interfaces/IArabixTokenPricing.sol";
import {IArabixTokenTreasury} from "../src/interfaces/IArabixTokenTreasury.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";
import {FeeOnTransferToken} from "./mocks/FeeOnTransferToken.sol";
import {ReentrantToken} from "./mocks/ReentrantToken.sol";

/// @notice The ERC-20 rail: USDC-priced registration and renewal next to the unchanged ETH rail.
contract ArabixRegistrarTokenTest is ArabixTestBase {
    function testQuotesTheUsdScheduleInTokenUnits() public view {
        (address token, uint256 three) = registrar.tokenPriceOf("abc", 1);
        assertEq(token, address(usdc));
        assertEq(three, 30_000000, "$30 in 6-decimal units");

        assertEq(usdc.decimals(), 6, "USDC has 6 decimals");
        assertEq(three, 30 * 10 ** 6, "30 dollars, not 30 base units");

        assertEq(usdcAmount("abcd", 1), 15_000000);
        assertEq(usdcAmount("abcde", 1), 10_000000);
        assertEq(usdcAmount("abcdef", 1), 5_000000);
        assertEq(usdcAmount("abcdefg", 3), 15_000000, "$5 x 3 years");
        assertEq(usdcAmount("abc", 10), 300_000000, "$30 x 10 years");
    }

    function usdcAmount(string memory label, uint64 term) internal view returns (uint256 amount) {
        (, amount) = registrar.tokenPriceOf(label, term);
    }

    function testRegisterWithTokenTakesExactlyTheQuote() public {
        uint256 aliceBefore = usdc.balanceOf(alice);
        uint256 tokenId = _registerWithToken("abc", alice, 1);

        assertEq(nft.ownerOf(tokenId), alice, "the NFT was minted to the payer");
        assertEq(usdc.balanceOf(alice), aliceBefore - 30_000000, "charged exactly $30");
        assertEq(tokenTreasury.balanceOf(address(usdc)), 30_000000, "fee accounted");
        assertEq(usdc.balanceOf(address(registrar)), 0, "the registrar holds no tokens");
        assertEq(usdc.balanceOf(address(registry)), 0, "the registry holds no tokens");
        assertEq(registry.record(tokenId).expiry, block.timestamp + 365 days);
    }

    function testRegistrationEmitsTheTokenPayment() public {
        uint256 tokenId = registry.tokenIdOf("abc");
        _approveToken(alice, 30_000000);

        vm.expectEmit(true, true, true, true, address(registrar));
        emit IArabixRegistrar.TokenPaymentCollected(tokenId, alice, address(usdc), 30_000000);

        vm.prank(alice);
        registrar.registerWithToken("abc", alice, address(resolver), 1, 30_000000);
    }

    function testRegistrationNeedsAnExplicitAllowance() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.InsufficientAllowance.selector, 30_000000, 0));
        registrar.registerWithToken("abc", alice, address(resolver), 1, 30_000000);

        assertEq(usdc.balanceOf(alice), 10_000_000000, "nothing was taken");
        assertEq(registry.available("abc"), true, "nothing was registered");
    }

    function testAllowanceBelowTheQuoteIsRefused() public {
        _approveToken(alice, 29_000000);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.InsufficientAllowance.selector, 30_000000, 29_000000));
        registrar.registerWithToken("abc", alice, address(resolver), 1, 30_000000);
    }

    function testMaxAmountCapsTheCharge() public {
        _approveToken(alice, 100_000000);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.AmountExceedsMax.selector, 30_000000, 29_999999));
        registrar.registerWithToken("abc", alice, address(resolver), 1, 29_999999);
    }

    function testAnUnavailableNameCostsNothing() public {
        _registerWithToken("abc", alice, 1);
        uint256 bobBefore = usdc.balanceOf(bob);

        _approveToken(bob, 30_000000);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("NameUnavailable(string)")), "abc"));
        registrar.registerWithToken("abc", bob, address(resolver), 1, 30_000000);

        assertEq(usdc.balanceOf(bob), bobBefore, "no charge on a refused registration");
        assertEq(tokenTreasury.balanceOf(address(usdc)), 30_000000, "the treasury kept only the first fee");
        assertEq(nft.ownerOf(registry.tokenIdOf("abc")), alice);
    }

    function testRenewWithTokenExtendsTheExpiry() public {
        uint256 tokenId = _registerWithToken("abc", alice, 1);
        uint64 firstExpiry = registry.record(tokenId).expiry;
        uint256 aliceBefore = usdc.balanceOf(alice);

        _approveToken(alice, 30_000000);
        vm.prank(alice);
        uint64 newExpiry = registrar.renewWithToken("abc", 1, 30_000000);

        assertEq(newExpiry, firstExpiry + 365 days, "one more year on the stored expiry");
        assertEq(registry.record(tokenId).expiry, newExpiry);
        assertEq(usdc.balanceOf(alice), aliceBefore - 30_000000);
        assertEq(tokenTreasury.balanceOf(address(usdc)), 60_000000);
    }

    function testRenewWithTokenIsOwnerOrOperatorOnly() public {
        _registerWithToken("abc", alice, 1);
        _approveToken(bob, 30_000000);

        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(ArabixRegistrar.NotAuthorizedToRenew.selector, registry.tokenIdOf("abc"))
        );
        registrar.renewWithToken("abc", 1, 30_000000);
    }

    function testRenewWithTokenIsPossibleInGraceButNotAfter() public {
        uint256 tokenId = _registerWithToken("abc", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(expiry + 1 days);
        _approveToken(alice, 30_000000);
        vm.prank(alice);
        uint64 renewed = registrar.renewWithToken("abc", 1, 30_000000);
        assertEq(renewed, block.timestamp + 365 days, "grace renewal restarts from now");

        vm.warp(renewed + registry.gracePeriod() + 1);
        _approveToken(alice, 30_000000);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.NameExpired.selector, tokenId));
        registrar.renewWithToken("abc", 1, 30_000000);
    }

    function testTokenRailCanBeTurnedOff() public {
        registrar.setTokenRail(address(0), registrar.tokenPriceOracle(), registrar.tokenTreasury());

        vm.prank(alice);
        vm.expectRevert(ArabixRegistrar.TokenRailNotConfigured.selector);
        registrar.registerWithToken("abc", alice, address(resolver), 1, 30_000000);

        vm.expectRevert(ArabixRegistrar.TokenRailNotConfigured.selector);
        registrar.tokenPriceOf("abc", 1);
    }

    function testAZeroQuoteIsRefusedOnTheTokenRail() public {
        usdOracle.setTierPrices(0, 15_000000, 10_000000, 5_000000);

        vm.prank(alice);
        vm.expectRevert(ArabixRegistrar.TokenPriceZero.selector);
        registrar.registerWithToken("abc", alice, address(resolver), 1, 30_000000);
    }

    function testTokenRailNormalizesLikeTheEthRail() public {
        // The registrar normalizes once, exactly as the native-currency path does, so mixed case
        // is accepted and stored canonically rather than paid for and then refused.
        _approveToken(alice, 30_000000);

        vm.prank(alice);
        uint256 tokenId = registrar.registerWithToken("ABC", alice, address(resolver), 1, 30_000000);

        assertEq(registry.labelOf(tokenId), "abc");
        assertEq(registry.tokenIdOf("abc"), tokenId);
    }

    function testAFeeOnTransferTokenCannotRegister() public {
        FeeOnTransferToken token = new FeeOnTransferToken();
        tokenTreasury.setTokenAllowed(address(token), true);
        token.mint(alice, 100_000000);
        registrar.setTokenRail(address(token), registrar.tokenPriceOracle(), registrar.tokenTreasury());

        vm.prank(alice);
        token.approve(address(tokenTreasury), 30_000000);

        vm.prank(alice);
        vm.expectRevert();
        registrar.registerWithToken("abc", alice, address(resolver), 1, 30_000000);

        assertEq(registry.available("abc"), true, "the whole registration reverted");
        assertEq(token.balanceOf(alice), 100_000000, "nothing was taken");
    }

    function testAReentrantTokenCannotRegisterTwice() public {
        ReentrantToken token = new ReentrantToken();
        tokenTreasury.setTokenAllowed(address(token), true);
        token.mint(alice, 1_000_000000);
        registrar.setTokenRail(address(token), registrar.tokenPriceOracle(), registrar.tokenTreasury());

        token.arm(
            address(registrar),
            abi.encodeCall(
                ArabixRegistrar.registerWithToken, ("second", alice, address(resolver), uint64(1), 30_000000)
            )
        );

        vm.prank(alice);
        token.approve(address(tokenTreasury), 30_000000);
        vm.prank(alice);
        registrar.registerWithToken("abc", alice, address(resolver), 1, 30_000000);

        assertEq(nft.ownerOf(registry.tokenIdOf("abc")), alice);
        assertEq(registry.available("second"), true, "the reentrant registration was rejected");
        assertEq(token.balanceOf(alice), 1_000_000000 - 30_000000, "charged exactly once");
    }

    function testEthRailIsUnchanged() public {
        uint256 ethPrice = oracle.priceOf("abc", 1);

        vm.prank(alice);
        uint256 tokenId = registrar.register{value: ethPrice}("abc", alice, address(resolver), 1);

        assertEq(nft.ownerOf(tokenId), alice);
        assertEq(address(treasury).balance, ethPrice, "ETH still settles in the ETH treasury");
        assertEq(tokenTreasury.balanceOf(address(usdc)), 0, "the token treasury was not touched");
        assertEq(usdc.balanceOf(alice), 10_000_000000, "no token was taken");
    }

    function testBothRailsCoexistForDifferentNames() public {
        _registerWithToken("abc", alice, 1);

        uint256 ethPrice = oracle.priceOf("garden", 1);
        vm.prank(bob);
        registrar.register{value: ethPrice}("garden", bob, address(resolver), 1);

        assertEq(nft.ownerOf(registry.tokenIdOf("abc")), alice);
        assertEq(nft.ownerOf(registry.tokenIdOf("garden")), bob);
        assertEq(tokenTreasury.balanceOf(address(usdc)), 30_000000);
        assertEq(address(treasury).balance, ethPrice);
    }

    function testTokenRailConfigurationIsOwnerOnly() public {
        // Read the arguments first: an external call in the argument list would consume the prank.
        address oracleAddress = address(registrar.tokenPriceOracle());
        address treasuryAddress = address(registrar.tokenTreasury());

        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("OwnableUnauthorizedAccount(address)")), alice));
        vm.prank(alice);
        registrar.setTokenRail(address(usdc), IArabixTokenPricing(oracleAddress), IArabixTokenTreasury(treasuryAddress));
    }
}
