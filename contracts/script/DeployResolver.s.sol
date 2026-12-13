// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";

import {ChainGuard} from "../src/libraries/ChainGuard.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixResolver} from "../src/ArabixResolver.sol";
import {IArabixRegistry} from "../src/interfaces/IArabixRegistry.sol";

/// @notice Deploys the resolver and points the registry at it. Base Sepolia only.
///
/// @dev `Deploy.s.sol` deliberately leaves the resolver out: it is the one contract a deployment
///      may want to replace independently, and the registry accepts a new one from its owner. Run
///      this before the first registration so a reclaim always has a resolver to clear.
contract DeployResolver is Script {
    function run() external returns (address resolver) {
        ChainGuard.requireChain(vm.envOr("ARABIX_EXPECTED_CHAIN_ID", uint256(84532)), block.chainid);

        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY"); // testnet only, never committed
        address owner = vm.envAddress("ARABIX_OWNER");
        ArabixRegistry registry = ArabixRegistry(vm.envAddress("ARABIX_REGISTRY"));

        vm.startBroadcast(deployerKey);
        ArabixResolver deployed = new ArabixResolver(IArabixRegistry(address(registry)), owner);
        registry.setResolverContract(address(deployed));
        vm.stopBroadcast();

        resolver = address(deployed);
        console2.log("resolver", resolver);
        console2.log("registry resolver", registry.resolverContract());
    }
}
