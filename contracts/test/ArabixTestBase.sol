// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArabixMarketplace} from "../src/ArabixMarketplace.sol";
import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixResolver} from "../src/ArabixResolver.sol";
import {ArabixTokenTreasury} from "../src/ArabixTokenTreasury.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {ArabixUSDPriceOracle} from "../src/ArabixUSDPriceOracle.sol";
import {IArabixNFT} from "../src/interfaces/IArabixNFT.sol";
import {IArabixPricing} from "../src/interfaces/IArabixPricing.sol";
import {IArabixRegistry} from "../src/interfaces/IArabixRegistry.sol";
import {IArabixTokenPricing} from "../src/interfaces/IArabixTokenPricing.sol";
import {IArabixTokenTreasury} from "../src/interfaces/IArabixTokenTreasury.sol";
import {IArabixTreasury} from "../src/interfaces/IArabixTreasury.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";

/// @notice Shared deployment and wiring for the contract test suites.
abstract contract ArabixTestBase is Test {
    ArabixNFT internal nft;
    ArabixRegistry internal registry;
    ArabixPriceOracle internal oracle;
    ArabixTreasury internal treasury;
    ArabixRegistrar internal registrar;
    ArabixResolver internal resolver;

    /// @notice ERC-20 rail: a 6-decimal test token standing in for USDC, the USD price policy,
    ///         the token treasury and the marketplace.
    MockUSDC internal usdc;
    ArabixUSDPriceOracle internal usdOracle;
    ArabixTokenTreasury internal tokenTreasury;
    ArabixMarketplace internal marketplace;

    address internal alice;
    address internal bob;
    address internal admin;

    uint256 internal constant FEE_3 = 0.05 ether;
    uint256 internal constant FEE_4 = 0.01 ether;
    uint256 internal constant FEE_5PLUS = 0.002 ether;

    /// @notice The proposed annual schedule, in 6-decimal token units: $30 / $15 / $10 / $5.
    uint256 internal constant USD_3 = 30_000000;
    uint256 internal constant USD_4 = 15_000000;
    uint256 internal constant USD_5 = 10_000000;
    uint256 internal constant USD_6PLUS = 5_000000;
    uint8 internal constant USD_DECIMALS = 6;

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

        // ERC-20 rail. USDC is a 6-decimal token; the price policy is configured with that
        // scale, and the treasury accepts exactly this token.
        usdc = new MockUSDC();
        usdOracle = new ArabixUSDPriceOracle(USD_3, USD_4, USD_5, USD_6PLUS, USD_DECIMALS, admin);
        tokenTreasury = new ArabixTokenTreasury(admin);
        tokenTreasury.setTokenAllowed(address(usdc), true);
        tokenTreasury.setCollector(address(registrar), true);

        registrar.setTokenRail(
            address(usdc), IArabixTokenPricing(address(usdOracle)), IArabixTokenTreasury(address(tokenTreasury))
        );

        marketplace = new ArabixMarketplace(
            IArabixNFT(address(nft)),
            IArabixRegistry(address(registry)),
            IArabixTokenTreasury(address(tokenTreasury)),
            admin
        );
        tokenTreasury.setCollector(address(marketplace), true);

        usdc.mint(alice, 10_000_000000);
        usdc.mint(bob, 10_000_000000);

        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
    }

    /// @dev Approves the token treasury for `amount`, the explicit allowance the rail requires.
    function _approveToken(address who, uint256 amount) internal {
        vm.prank(who);
        usdc.approve(address(tokenTreasury), amount);
    }

    /// @dev Registers `label` on the ERC-20 rail, paying the exact quote.
    function _registerWithToken(string memory label, address owner_, uint64 term) internal returns (uint256 tokenId) {
        uint256 price = usdOracle.priceOf(label, term);
        _approveToken(owner_, price);
        vm.prank(owner_);
        tokenId = registrar.registerWithToken(label, owner_, address(resolver), term, price);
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
