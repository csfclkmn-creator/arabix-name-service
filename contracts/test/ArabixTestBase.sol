// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixResolver} from "../src/ArabixResolver.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {IArabixNFT} from "../src/interfaces/IArabixNFT.sol";
import {IArabixPricing} from "../src/interfaces/IArabixPricing.sol";
import {IArabixRegistry} from "../src/interfaces/IArabixRegistry.sol";
import {IArabixTreasury} from "../src/interfaces/IArabixTreasury.sol";

/// @notice Shared deployment and wiring for the contract test suites.
abstract contract ArabixTestBase is Test {
    ArabixNFT internal nft;
    ArabixRegistry internal registry;
    ArabixPriceOracle internal oracle;
    ArabixTreasury internal treasury;
    ArabixRegistrar internal registrar;
    ArabixResolver internal resolver;

    address internal alice;
    address internal bob;
    address internal admin;

    uint256 internal constant FEE_3 = 0.05 ether;
    uint256 internal constant FEE_4 = 0.01 ether;
    uint256 internal constant FEE_5PLUS = 0.002 ether;

    function setUp() public virtual {
        admin = address(this);
        alice = makeAddr("alice");
        bob = makeAddr("bob");

        nft = new ArabixNFT(admin);
        registry = new ArabixRegistry(IArabixNFT(address(nft)), admin);
        nft.setRegistry(address(registry));

        oracle = new ArabixPriceOracle(FEE_3, FEE_4, FEE_5PLUS, admin);
        treasury = new ArabixTreasury(admin);
        registrar = new ArabixRegistrar(
            IArabixRegistry(address(registry)),
            IArabixPricing(address(oracle)),
            IArabixTreasury(address(treasury)),
            admin
        );
        registry.setRegistrar(address(registrar));

        resolver = new ArabixResolver(IArabixRegistry(address(registry)), admin);
        registry.setResolverContract(address(resolver));

        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
    }

    /// @dev Registers `label` for `owner_` paying the exact oracle quote, with the shared resolver.
    function _register(string memory label, address owner_, uint64 term) internal returns (uint256 tokenId) {
        uint256 price = oracle.priceOf(label, term);
        vm.prank(owner_);
        tokenId = registrar.register{value: price}(label, owner_, address(resolver), term);
    }

    /// @dev tokenId of a label, for readability in assertions.
    function _id(string memory label) internal view returns (uint256) {
        return registry.tokenIdOf(label);
    }
}
