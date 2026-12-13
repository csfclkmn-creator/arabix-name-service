// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";

import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {IArabixNFT} from "../src/interfaces/IArabixNFT.sol";
import {IArabixPricing} from "../src/interfaces/IArabixPricing.sol";
import {IArabixRegistry} from "../src/interfaces/IArabixRegistry.sol";
import {IArabixTreasury} from "../src/interfaces/IArabixTreasury.sol";

/// @notice Deployment and wiring script for Base Sepolia only.
/// @dev Not run in this repository's initialization. Running it requires an explicit
///      authorization decision and a funded testnet key supplied through the environment,
///      never through source code. Base mainnet deployment is out of scope.
contract Deploy is Script {
    function run()
        external
        returns (
            ArabixNFT nft,
            ArabixRegistry registry,
            ArabixPriceOracle oracle,
            ArabixTreasury treasury,
            ArabixRegistrar registrar
        )
    {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY"); // testnet only, never committed
        address owner = vm.envAddress("ARABIX_OWNER");
        uint256 price3 = vm.envOr("ARABIX_PRICE_3_CHARS", uint256(0.05 ether));
        uint256 price4 = vm.envOr("ARABIX_PRICE_4_CHARS", uint256(0.01 ether));
        uint256 price5 = vm.envOr("ARABIX_PRICE_5_PLUS_CHARS", uint256(0.002 ether));

        vm.startBroadcast(deployerKey);

        nft = new ArabixNFT(owner);
        registry = new ArabixRegistry(IArabixNFT(address(nft)), owner);
        oracle = new ArabixPriceOracle(price3, price4, price5, owner);
        treasury = new ArabixTreasury(owner);
        registrar = new ArabixRegistrar(
            IArabixRegistry(address(registry)),
            IArabixPricing(address(oracle)),
            IArabixTreasury(address(treasury)),
            owner
        );

        // Wiring is done by the deployer, so the owner key is never needed mid-script.
        nft.setRegistry(address(registry));
        registry.setRegistrar(address(registrar));

        vm.stopBroadcast();
    }
}
