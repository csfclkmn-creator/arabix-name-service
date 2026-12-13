// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixResolver} from "../src/ArabixResolver.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

/// @notice Drives register / renew / transfer / record-write / time-travel calls with guarded
///         preconditions so an unexpected revert fails the invariant run instead of being masked.
contract RegistryHandler is Test {
    ArabixRegistry private immutable registry;
    ArabixRegistrar private immutable registrar;
    ArabixNFT private immutable nft;
    ArabixPriceOracle private immutable oracle;
    ArabixResolver private immutable resolver;

    address[] private actors;
    string[] private labels;

    constructor(
        ArabixRegistry registry_,
        ArabixRegistrar registrar_,
        ArabixNFT nft_,
        ArabixPriceOracle oracle_,
        ArabixResolver resolver_,
        address alice_,
        address bob_
    ) {
        registry = registry_;
        registrar = registrar_;
        nft = nft_;
        oracle = oracle_;
        resolver = resolver_;
        actors.push(alice_);
        actors.push(bob_);
        labels.push("doctor");
        labels.push("shop");
        labels.push("medroute");
        labels.push("abc");
        labels.push("abcd");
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

        uint256 price = oracle.priceOf(label, term);
        vm.deal(actor, price);
        vm.prank(actor);
        registrar.register{value: price}(label, actor, address(resolver), term);
    }

    function renew(uint256 labelSeed, uint256 actorSeed, uint64 term) external {
        string memory label = labels[labelSeed % labels.length];
        address actor = actors[actorSeed % actors.length];
        term = uint64(bound(term, 1, 10));

        uint256 tokenId = registry.tokenIdOf(label);
        if (!registry.isNameOperator(tokenId, actor) || registry.expired(tokenId)) return;

        uint256 price = oracle.priceOf(label, term);
        vm.deal(actor, price);
        vm.prank(actor);
        registrar.renew{value: price}(label, term);
    }

    function transfer(uint256 labelSeed, uint256 actorSeed) external {
        string memory label = labels[labelSeed % labels.length];
        uint256 tokenId = registry.tokenIdOf(label);
        if (!nft.exists(tokenId)) return;

        address holder = nft.ownerOf(tokenId);
        address to = actors[actorSeed % actors.length];
        if (holder == to) return;

        vm.prank(holder);
        nft.transferFrom(holder, to, tokenId);
    }

    function writeRecords(uint256 labelSeed, uint256 actorSeed) external {
        string memory label = labels[labelSeed % labels.length];
        uint256 tokenId = registry.tokenIdOf(label);
        address actor = actors[actorSeed % actors.length];
        if (!registry.isAuthorizedForName(tokenId, actor)) return;

        vm.startPrank(actor);
        resolver.setAddr(bytes32(tokenId), actor);
        resolver.setText(bytes32(tokenId), "url", "https://example.com");
        vm.stopPrank();
    }

    function advanceTime(uint256 secondsSeed) external {
        vm.warp(block.timestamp + bound(secondsSeed, 0, 400 days));
    }
}

contract ArabixInvariantsTest is ArabixTestBase {
    RegistryHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new RegistryHandler(registry, registrar, nft, oracle, resolver, alice, bob);
        targetContract(address(handler));
    }

    /// @dev Every minted token has a live record, a canonical label and a non-zero expiry.
    function invariant_ownerImpliesRecord() public view {
        uint256 count = handler.labelCount();
        for (uint256 i = 0; i < count; i++) {
            string memory label = handler.labelAt(i);
            uint256 tokenId = registry.tokenIdOf(label);
            if (!nft.exists(tokenId)) continue;

            assertTrue(nft.ownerOf(tokenId) != address(0));
            assertGt(registry.record(tokenId).expiry, 0, "minted token has an expiry");
            assertEq(registry.labelOf(tokenId), label, "label matches the tokenId");
            assertGe(bytes(registry.labelOf(tokenId)).length, 3);
        }
    }

    /// @dev Availability is exactly "no owner, or past expiry plus grace".
    function invariant_availableMatchesExpiry() public view {
        uint256 count = handler.labelCount();
        for (uint256 i = 0; i < count; i++) {
            string memory label = handler.labelAt(i);
            uint256 tokenId = registry.tokenIdOf(label);
            bool expected = !nft.exists(tokenId)
                || block.timestamp > uint256(registry.record(tokenId).expiry) + registry.gracePeriod();
            assertEq(registry.available(label), expected, "availability matches the lifecycle");
        }
    }

    /// @dev A resolver never returns a target for a name that is not active.
    function invariant_resolutionImpliesActive() public view {
        uint256 count = handler.labelCount();
        for (uint256 i = 0; i < count; i++) {
            uint256 tokenId = registry.tokenIdOf(handler.labelAt(i));
            if (resolver.addr(bytes32(tokenId)) != address(0)) {
                assertTrue(registry.isActive(tokenId), "resolution implies an active name");
            }
        }
    }

    /// @dev The registry never custodies funds; every fee lands in the treasury.
    function invariant_registryHoldsNoFunds() public view {
        assertEq(address(registry).balance, 0);
        assertEq(address(registrar).balance, 0);
    }
}
