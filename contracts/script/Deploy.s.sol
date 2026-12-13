// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";

import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {FlatPricing} from "../src/FlatPricing.sol";
import {IArabixPricing} from "../src/interfaces/IArabixPricing.sol";

/// @notice Deployment script for Base Sepolia only.
/// @dev Not run in this repository's initialization. Running it requires an explicit
///      authorization decision and a funded testnet key supplied through the environment,
///      never through source code. Base mainnet deployment is out of scope.
contract Deploy is Script {
    function run() external returns (ArabixRegistry registry, FlatPricing pricing) {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY"); // testnet only, never committed
        address treasury = vm.envAddress("ARABIX_TREASURY");
        address owner = vm.envAddress("ARABIX_OWNER");

        vm.startBroadcast(deployerKey);
        pricing = new FlatPricing();
        registry = new ArabixRegistry(IArabixPricing(address(pricing)), treasury, owner);
        vm.stopBroadcast();
    }
}
