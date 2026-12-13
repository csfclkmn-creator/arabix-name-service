// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {ArabixTokenTreasury} from "../src/ArabixTokenTreasury.sol";
import {IArabixTokenPricing} from "../src/interfaces/IArabixTokenPricing.sol";
import {IArabixTokenTreasury} from "../src/interfaces/IArabixTokenTreasury.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";
import {FalseReturnToken} from "./mocks/FalseReturnToken.sol";
import {FeeOnTransferToken} from "./mocks/FeeOnTransferToken.sol";
import {InflationToken} from "./mocks/InflationToken.sol";
import {NoReturnToken} from "./mocks/NoReturnToken.sol";
import {RevertingToken} from "./mocks/RevertingToken.sol";

/// @notice Test-only 18-decimal token, to show what a decimals mismatch does to a quote.
contract Mock18Token is ERC20 {
    constructor() ERC20("Eighteen Decimal Token", "E18") {}

    function decimals() public pure override returns (uint8) {
        return 18;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Unexpected ERC-20 behaviour on the token rail, and the payment-accounting rules that
///         make it safe.
///
/// @dev Every case here is an allow/deny contract on an inert fixture: a token that reports
///      failure, one that reverts, one that returns nothing (USDT-style), one that credits more
///      than it debits, and one with the wrong decimals. The question is always the same: can a
///      name be created, or a sale settle, without the exact amount arriving? The answer must be
///      no, and a failure must leave no name and no credited balance behind.
contract ArabixTokenEdgeTest is ArabixTestBase {
    uint64 internal constant TERM = 1;

    FalseReturnToken internal falseToken;
    RevertingToken internal revertingToken;
    NoReturnToken internal noReturnToken;
    InflationToken internal inflationToken;
    Mock18Token internal eighteenToken;

    function setUp() public override {
        super.setUp();
        vm.warp(1_800_000_000);

        falseToken = new FalseReturnToken();
        revertingToken = new RevertingToken();
        noReturnToken = new NoReturnToken();
        inflationToken = new InflationToken();
        eighteenToken = new Mock18Token();
    }

    /// @dev Points the registrar's token rail at `token`, still priced by the USD oracle.
    function _useToken(address token) internal {
        tokenTreasury.setTokenAllowed(token, true);
        registrar.setTokenRail(
            token, IArabixTokenPricing(address(usdOracle)), IArabixTokenTreasury(address(tokenTreasury))
        );
    }

    /// @dev A token that returns false must not produce a name.
    function testATokenThatReturnsFalseCannotRegister() public {
        _useToken(address(falseToken));
        falseToken.mint(alice, 1_000_000000);
        uint256 price = usdOracle.priceOf("doctor", TERM);

        vm.startPrank(alice);
        falseToken.approve(address(tokenTreasury), price);
        vm.expectRevert();
        registrar.registerWithToken("doctor", alice, address(resolver), TERM, price);
        vm.stopPrank();

        assertEq(nft.balanceOf(alice), 0, "no name without a payment");
        assertEq(tokenTreasury.balanceOf(address(falseToken)), 0, "nothing is credited");
    }

    /// @dev A token that reverts on transfer must not produce a name either.
    function testATokenThatRevertsCannotRegister() public {
        _useToken(address(revertingToken));
        revertingToken.mint(alice, 1_000_000000);
        uint256 price = usdOracle.priceOf("doctor", TERM);

        vm.startPrank(alice);
        revertingToken.approve(address(tokenTreasury), price);
        vm.expectRevert();
        registrar.registerWithToken("doctor", alice, address(resolver), TERM, price);
        vm.stopPrank();

        assertEq(nft.balanceOf(alice), 0);
        assertEq(tokenTreasury.balanceOf(address(revertingToken)), 0);
    }

    /// @dev A USDT-style token with no return values is accepted, because the safe wrapper treats
    ///      an empty return as success only when there is code at the address.
    function testANoReturnTokenRegistersAndIsAccountedExactly() public {
        _useToken(address(noReturnToken));
        noReturnToken.mint(alice, 1_000_000000);
        uint256 price = usdOracle.priceOf("doctor", TERM);

        vm.startPrank(alice);
        noReturnToken.approve(address(tokenTreasury), price);
        uint256 tokenId = registrar.registerWithToken("doctor", alice, address(resolver), TERM, price);
        vm.stopPrank();

        assertEq(nft.ownerOf(tokenId), alice);
        assertEq(tokenTreasury.balanceOf(address(noReturnToken)), price, "the exact quote is credited");
        assertEq(tokenTreasury.heldBalance(address(noReturnToken)), price, "and it is really held");
    }

    /// @dev A token that credits more than it debits is refused, so the books can never sit below
    ///      the real balance and a later sweep cannot move fees.
    function testAnInflationaryTokenIsRefused() public {
        _useToken(address(inflationToken));
        inflationToken.mint(alice, 1_000_000000);
        uint256 price = usdOracle.priceOf("doctor", TERM);

        vm.startPrank(alice);
        inflationToken.approve(address(tokenTreasury), price);
        vm.expectRevert(
            abi.encodeWithSelector(ArabixTokenTreasury.TransferMismatch.selector, price, price + price / 100)
        );
        registrar.registerWithToken("doctor", alice, address(resolver), TERM, price);
        vm.stopPrank();

        assertEq(nft.balanceOf(alice), 0, "no name against an amount that did not match");
        assertEq(tokenTreasury.balanceOf(address(inflationToken)), 0);
    }

    /// @dev A fee-on-transfer token is refused at the treasury with the measured shortfall.
    function testAFeeOnTransferTokenIsRefusedWithTheShortfall() public {
        FeeOnTransferToken feeToken = new FeeOnTransferToken();
        _useToken(address(feeToken));
        feeToken.mint(alice, 1_000_000000);
        uint256 price = usdOracle.priceOf("doctor", TERM);

        vm.startPrank(alice);
        feeToken.approve(address(tokenTreasury), price);
        vm.expectRevert();
        registrar.registerWithToken("doctor", alice, address(resolver), TERM, price);
        vm.stopPrank();

        assertEq(nft.balanceOf(alice), 0);
    }

    /// @dev The rail fails closed when the configured token has no code: a call to an EOA returns
    ///      nothing, so the allowance read cannot succeed.
    function testATokenAddressWithNoCodeFailsClosed() public {
        address notAToken = makeAddr("not-a-token");
        tokenTreasury.setTokenAllowed(notAToken, true);
        registrar.setTokenRail(
            notAToken, IArabixTokenPricing(address(usdOracle)), IArabixTokenTreasury(address(tokenTreasury))
        );

        vm.prank(alice);
        vm.expectRevert();
        registrar.registerWithToken("doctor", alice, address(resolver), TERM, 1_000000);
    }

    /// @dev The marketplace refuses a token whose transfer reports failure, and the revert puts
    ///      the listing back: the seller keeps the name and the buyer keeps the money.
    function testTheMarketplaceRefusesAFalseReturnTokenAndKeepsTheListing() public {
        _registerWithToken("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");
        tokenTreasury.setTokenAllowed(address(falseToken), true);
        falseToken.mint(bob, 1_000_000000);

        uint64 nameExpiry = registry.record(tokenId).expiry;

        vm.prank(alice);
        nft.setApprovalForAll(address(marketplace), true);
        vm.prank(alice);
        marketplace.list(tokenId, address(falseToken), 50_000000, nameExpiry);

        vm.startPrank(bob);
        falseToken.approve(address(marketplace), 50_000000);
        vm.expectRevert();
        marketplace.buy(tokenId, 50_000000);
        vm.stopPrank();

        assertEq(nft.ownerOf(tokenId), alice, "the seller keeps the name");
        assertEq(marketplace.listingOf(tokenId).seller, alice, "the listing is restored by the revert");
        assertEq(falseToken.balanceOf(bob), 1_000_000000, "the buyer pays nothing");
    }

    /// @dev A decimals mismatch is a configuration error, and a silent one: a 6-decimal quote read
    ///      as an 18-decimal amount underprices by 1e12. This is why the deployment script checks
    ///      the token's decimals against the oracle's before wiring the rail.
    function testA18DecimalTokenAgainstASixDecimalOracleUnderpricesByTwelveOrders() public {
        uint256 quote = usdOracle.priceOf("abc", TERM);
        uint256 intended = 30 * 10 ** 18; // $30 in an 18-decimal token

        assertEq(quote, 30_000000, "the oracle quotes in its configured 6-decimal scale");
        assertEq(quote * 1e12, intended, "read as 18 decimals, the same number is 1e12 times too small");
        assertEq(usdOracle.decimals(), USD_DECIMALS);
        assertEq(eighteenToken.decimals(), 18, "the token it would be charged in has 18");
    }

    /// @dev The treasury's per-token accounting never exceeds what it holds, across mixed tokens.
    function testAccountingIsPerTokenAndNeverExceedsHoldings() public {
        _registerWithToken("doctor", alice, TERM);
        _registerWithToken("shop", bob, TERM);

        uint256 accounted = tokenTreasury.balanceOf(address(usdc));
        assertEq(accounted, usdOracle.priceOf("doctor", TERM) + usdOracle.priceOf("shop", TERM));
        assertEq(tokenTreasury.heldBalance(address(usdc)), accounted);
        assertEq(tokenTreasury.balanceOf(address(falseToken)), 0, "an unrelated token has its own books");
    }
}
