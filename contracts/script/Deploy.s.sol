// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";

import {ChainGuard} from "../src/libraries/ChainGuard.sol";

import {ArabixMarketplace} from "../src/ArabixMarketplace.sol";
import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixRoles} from "../src/ArabixRoles.sol";
import {ArabixTokenTreasury} from "../src/ArabixTokenTreasury.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {ArabixUSDPriceOracle} from "../src/ArabixUSDPriceOracle.sol";
import {IArabixNFT} from "../src/interfaces/IArabixNFT.sol";
import {IArabixPricing} from "../src/interfaces/IArabixPricing.sol";
import {IArabixRegistry} from "../src/interfaces/IArabixRegistry.sol";
import {IArabixRoles} from "../src/interfaces/IArabixRoles.sol";
import {IArabixTokenPricing} from "../src/interfaces/IArabixTokenPricing.sol";
import {IArabixTokenTreasury} from "../src/interfaces/IArabixTokenTreasury.sol";
import {IArabixTreasury} from "../src/interfaces/IArabixTreasury.sol";

/// @notice Deployment and wiring script for Base Sepolia only.
/// @dev Not run in this repository's initialization. Running it requires an explicit
///      authorization decision and a funded testnet key supplied through the environment,
///      never through source code. Base mainnet deployment is out of scope.
///
///      The payment token is configuration, never a hardcoded constant: pass the USDC address for
///      the network you are deploying to (docs/pricing-and-payments.md records the official
///      addresses and where they were verified). The wiring steps below run as the deployer, so
///      ARABIX_OWNER must be the deploying account, or the owner must wire by hand afterwards.
contract Deploy is Script {
    struct Config {
        address owner;
        uint256 price3;
        uint256 price4;
        uint256 price5;
        uint256 usd3;
        uint256 usd4;
        uint256 usd5;
        uint256 usd6;
        address paymentToken;
        uint8 paymentDecimals;
        uint16 marketplaceFeeBps;
    }

    struct Deployment {
        ArabixRoles roles;
        ArabixNFT nft;
        ArabixRegistry registry;
        ArabixPriceOracle oracle;
        ArabixTreasury treasury;
        ArabixRegistrar registrar;
        ArabixUSDPriceOracle usdOracle;
        ArabixTokenTreasury tokenTreasury;
        ArabixMarketplace marketplace;
    }

    function run() external returns (Deployment memory deployed) {
        // Refuse any chain but the expected testnet (Base Sepolia by default).
        ChainGuard.requireChain(vm.envOr("ARABIX_EXPECTED_CHAIN_ID", uint256(84532)), block.chainid);
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY"); // testnet only, never committed
        Config memory config = _config();

        vm.startBroadcast(deployerKey);
        deployed = _deploy(config);
        vm.stopBroadcast();
    }

    /// @dev Everything comes from the environment so a deployment is reproducible from a record
    ///      of its inputs rather than from a source edit.
    function _config() private view returns (Config memory config) {
        config = Config({
            owner: vm.envAddress("ARABIX_OWNER"),
            price3: vm.envOr("ARABIX_PRICE_3_CHARS", uint256(0.05 ether)),
            price4: vm.envOr("ARABIX_PRICE_4_CHARS", uint256(0.01 ether)),
            price5: vm.envOr("ARABIX_PRICE_5_PLUS_CHARS", uint256(0.002 ether)),
            // USD schedule in token base units. The defaults are the proposed test prices.
            usd3: vm.envOr("ARABIX_USD_PRICE_3_CHARS", uint256(30_000000)),
            usd4: vm.envOr("ARABIX_USD_PRICE_4_CHARS", uint256(15_000000)),
            usd5: vm.envOr("ARABIX_USD_PRICE_5_CHARS", uint256(10_000000)),
            usd6: vm.envOr("ARABIX_USD_PRICE_6_PLUS_CHARS", uint256(5_000000)),
            paymentToken: vm.envAddress("ARABIX_PAYMENT_TOKEN"),
            paymentDecimals: uint8(vm.envOr("ARABIX_PAYMENT_TOKEN_DECIMALS", uint256(6))),
            marketplaceFeeBps: uint16(vm.envOr("ARABIX_MARKETPLACE_FEE_BPS", uint256(250)))
        });
    }

    function _deploy(Config memory config) private returns (Deployment memory deployed) {
        // The role record is deployed first: every contract that honours a delegated role is
        // pointed at it during wiring. In production its owner, and the owner of every contract
        // below, is the timelock whose proposer is a multisig (docs/admin.md).
        deployed.roles = new ArabixRoles(config.owner);

        deployed.nft = new ArabixNFT(config.owner);
        deployed.registry = new ArabixRegistry(IArabixNFT(address(deployed.nft)), config.owner);
        deployed.oracle = new ArabixPriceOracle(config.price3, config.price4, config.price5, config.owner);
        deployed.treasury = new ArabixTreasury(config.owner);
        deployed.registrar = new ArabixRegistrar(
            IArabixRegistry(address(deployed.registry)),
            IArabixPricing(address(deployed.oracle)),
            IArabixTreasury(address(deployed.treasury)),
            config.owner
        );
        deployed.usdOracle = new ArabixUSDPriceOracle(
            config.usd3, config.usd4, config.usd5, config.usd6, config.paymentDecimals, config.owner
        );
        deployed.tokenTreasury = new ArabixTokenTreasury(config.owner);
        deployed.marketplace = new ArabixMarketplace(
            IArabixNFT(address(deployed.nft)),
            IArabixRegistry(address(deployed.registry)),
            IArabixTokenTreasury(address(deployed.tokenTreasury)),
            config.owner
        );

        _wire(deployed, config);
    }

    function _wire(Deployment memory deployed, Config memory config) private {
        deployed.nft.setRegistry(address(deployed.registry));
        deployed.registry.setRegistrar(address(deployed.registrar));
        deployed.registrar
            .setTokenRail(
                config.paymentToken,
                IArabixTokenPricing(address(deployed.usdOracle)),
                IArabixTokenTreasury(address(deployed.tokenTreasury))
            );
        deployed.tokenTreasury.setTokenAllowed(config.paymentToken, true);
        deployed.tokenTreasury.setCollector(address(deployed.registrar), true);
        deployed.tokenTreasury.setCollector(address(deployed.marketplace), true);
        deployed.marketplace.setFeeBps(config.marketplaceFeeBps);

        // Delegation pointers. Only the two treasuries honour a role; every policy setter is
        // owner-gated, so a policy change is a timelocked operation rather than a delegated call.
        deployed.treasury.setRoles(IArabixRoles(address(deployed.roles)));
        deployed.tokenTreasury.setRoles(IArabixRoles(address(deployed.roles)));
    }
}
