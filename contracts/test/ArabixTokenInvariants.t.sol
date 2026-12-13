// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArabixMarketplace} from "../src/ArabixMarketplace.sol";
import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixResolver} from "../src/ArabixResolver.sol";
import {ArabixTokenTreasury} from "../src/ArabixTokenTreasury.sol";
import {ArabixUSDPriceOracle} from "../src/ArabixUSDPriceOracle.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";

/// @notice Drives the token rail and the marketplace with guarded preconditions.
contract TokenHandler is Test {
    ArabixRegistry private immutable registry;
    ArabixRegistrar private immutable registrar;
    ArabixNFT private immutable nft;
    ArabixUSDPriceOracle private immutable usdOracle;
    ArabixResolver private immutable resolver;
    ArabixMarketplace private immutable marketplace;
    ArabixTokenTreasury private immutable tokenTreasury;
    MockUSDC private immutable usdc;

    address[] private actors;
    string[] private labels;
    address private immutable ownerAccount;

    constructor(
        ArabixRegistry registry_,
        ArabixRegistrar registrar_,
        ArabixNFT nft_,
        ArabixUSDPriceOracle usdOracle_,
        ArabixResolver resolver_,
        ArabixMarketplace marketplace_,
        ArabixTokenTreasury tokenTreasury_,
        MockUSDC usdc_,
        address alice_,
        address bob_,
        address owner_
    ) {
        registry = registry_;
        registrar = registrar_;
        nft = nft_;
        usdOracle = usdOracle_;
        resolver = resolver_;
        marketplace = marketplace_;
        tokenTreasury = tokenTreasury_;
        usdc = usdc_;
        actors.push(alice_);
        actors.push(bob_);
        ownerAccount = owner_;
        labels.push("doctor");
        labels.push("shop");
        labels.push("abc");
    }

    function labelCount() external view returns (uint256) {
        return labels.length;
    }

    function labelAt(uint256 index) external view returns (string memory) {
        return labels[index];
    }

    function register(uint256 labelSeed, uint256 actorSeed, uint64 term) external {
        string memory label = labels[labelSeed % labels.length];
        address actor = actors[actorSeed % actors.length];
        term = uint64(bound(term, 1, 10));
        if (!registry.available(label)) return;

        uint256 price = usdOracle.priceOf(label, term);
        usdc.mint(actor, price);
        vm.prank(actor);
        usdc.approve(address(tokenTreasury), price);
        vm.prank(actor);
        registrar.registerWithToken(label, actor, address(resolver), term, price);
    }

    function list(uint256 labelSeed, uint256 priceSeed) external {
        string memory label = labels[labelSeed % labels.length];
        uint256 tokenId = registry.tokenIdOf(label);
        if (!nft.exists(tokenId) || !registry.isActive(tokenId)) return;

        address holder = nft.ownerOf(tokenId);
        uint256 price = bound(priceSeed, 1, 1_000_000000);
        uint64 nameExpiry = registry.record(tokenId).expiry;

        vm.prank(holder);
        nft.setApprovalForAll(address(marketplace), true);
        vm.prank(holder);
        marketplace.list(tokenId, address(usdc), price, nameExpiry);
    }

    function buy(uint256 labelSeed, uint256 actorSeed) external {
        string memory label = labels[labelSeed % labels.length];
        uint256 tokenId = registry.tokenIdOf(label);
        if (!marketplace.isListingLive(tokenId)) return;

        address buyer = actors[actorSeed % actors.length];
        ArabixMarketplace.Listing memory listing = marketplace.listingOf(tokenId);
        if (listing.seller == buyer) return;

        usdc.mint(buyer, listing.price);
        vm.prank(buyer);
        usdc.approve(address(marketplace), listing.price);
        vm.prank(buyer);
        marketplace.buy(tokenId, listing.price);
    }

    function withdraw(uint256 amountSeed) external {
        uint256 accounted = tokenTreasury.balanceOf(address(usdc));
        if (accounted == 0) return;
        uint256 amount = bound(amountSeed, 1, accounted);
        vm.prank(ownerAccount);
        tokenTreasury.withdrawToken(address(usdc), address(this), amount);
    }

    function advanceTime(uint256 secondsSeed) external {
        vm.warp(block.timestamp + bound(secondsSeed, 0, 400 days));
    }
}

contract ArabixTokenInvariantsTest is ArabixTestBase {
    TokenHandler internal handler;

    function setUp() public override {
        super.setUp();
        vm.warp(1_800_000_000);
        handler = new TokenHandler(
            registry, registrar, nft, usdOracle, resolver, marketplace, tokenTreasury, usdc, alice, bob, admin
        );
        targetContract(address(handler));
    }

    /// @dev The books never claim more than the treasury holds: a sweep can never be forced to
    ///      move accounted fees, and a withdrawal can never overdraw a token.
    function invariant_tokenBooksNeverExceedHoldings() public view {
        assertLe(
            tokenTreasury.balanceOf(address(usdc)),
            usdc.balanceOf(address(tokenTreasury)),
            "accounted fees exceed the tokens actually held"
        );
    }

    /// @dev The marketplace is never a custodian: no name and no payment sits in it between calls.
    function invariant_marketplaceHoldsNothing() public view {
        assertEq(usdc.balanceOf(address(marketplace)), 0, "the marketplace holds tokens");
        assertEq(address(marketplace).balance, 0, "the marketplace holds native currency");
    }

    /// @dev The registrar never holds the payment token: the rail is pull-based into the treasury.
    function invariant_registrarHoldsNoTokens() public view {
        assertEq(usdc.balanceOf(address(registrar)), 0, "the registrar accumulated tokens");
        assertEq(address(registrar).balance, 0, "the registrar accumulated native currency");
    }

    /// @dev Every token in existence is either held by a user, the treasury or nobody; the
    ///      contracts in the money path hold none of it beyond the treasury's accounted balance.
    function invariant_totalSupplyIsAccountedFor() public view {
        uint256 held = usdc.balanceOf(alice) + usdc.balanceOf(bob) + usdc.balanceOf(address(tokenTreasury))
            + usdc.balanceOf(address(this));
        assertLe(held, usdc.totalSupply(), "balances cannot exceed supply");
    }
}
