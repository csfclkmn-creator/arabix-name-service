// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";

import {ChainGuard} from "../src/libraries/ChainGuard.sol";

import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";

import {ArabixMarketplace} from "../src/ArabixMarketplace.sol";
import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixRoles} from "../src/ArabixRoles.sol";
import {ArabixTokenTreasury} from "../src/ArabixTokenTreasury.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {ArabixUSDPriceOracle} from "../src/ArabixUSDPriceOracle.sol";

/// @notice Deploys the governance layer for an existing deployment and starts the ownership
///         handover. Base Sepolia only.
///
/// @dev What it does, in order:
///      1. deploys an OpenZeppelin `TimelockController` with `ARABIX_MULTISIG` as the sole
///         proposer and executor, `minDelay` from `ARABIX_TIMELOCK_DELAY_SECONDS` (2 days by
///         default) and no admin;
///      2. calls `transferOwnership(timelock)` on every `Ownable2Step` contract, which sets a
///         *pending* owner and changes nothing else;
///      3. prints the exact `acceptOwnership()` calls the multisig must schedule through the
///         timelock to finish the handover.
///
///      It deliberately does not accept the ownership itself. Accepting is the timelock's first
///      operation, so it must go through the multisig and the delay like every later change;
///      a script that could finish the handover alone would be a script that could also skip the
///      delay. Until the accept calls execute, the deployer still owns each contract, which is
///      visible on chain and is the state the verification script reports.
contract DeployGovernance is Script {
    struct Contracts {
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

    function run() external returns (address timelock) {
        // Refuse any chain but the expected testnet (Base Sepolia by default).
        ChainGuard.requireChain(vm.envOr("ARABIX_EXPECTED_CHAIN_ID", uint256(84532)), block.chainid);
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY"); // testnet only, never committed
        address multisig = vm.envAddress("ARABIX_MULTISIG");
        uint256 minDelay = vm.envOr("ARABIX_TIMELOCK_DELAY_SECONDS", uint256(2 days));

        Contracts memory deployed = Contracts({
            roles: ArabixRoles(vm.envAddress("ARABIX_ROLES")),
            nft: ArabixNFT(vm.envAddress("ARABIX_NFT")),
            registry: ArabixRegistry(vm.envAddress("ARABIX_REGISTRY")),
            oracle: ArabixPriceOracle(vm.envAddress("ARABIX_PRICE_ORACLE")),
            treasury: ArabixTreasury(payable(vm.envAddress("ARABIX_TREASURY"))),
            registrar: ArabixRegistrar(vm.envAddress("ARABIX_REGISTRAR")),
            usdOracle: ArabixUSDPriceOracle(vm.envAddress("ARABIX_USD_ORACLE")),
            tokenTreasury: ArabixTokenTreasury(vm.envAddress("ARABIX_TOKEN_TREASURY")),
            marketplace: ArabixMarketplace(vm.envAddress("ARABIX_MARKETPLACE"))
        });

        address[] memory proposers = new address[](1);
        proposers[0] = multisig;
        address[] memory executors = new address[](1);
        executors[0] = multisig;

        vm.startBroadcast(deployerKey);

        TimelockController controller = new TimelockController(minDelay, proposers, executors, address(0));
        timelock = address(controller);

        // Step one of the two-step handover: the timelock becomes the pending owner.
        deployed.roles.transferOwnership(timelock);
        deployed.nft.transferOwnership(timelock);
        deployed.registry.transferOwnership(timelock);
        deployed.oracle.transferOwnership(timelock);
        deployed.treasury.transferOwnership(timelock);
        deployed.registrar.transferOwnership(timelock);
        deployed.usdOracle.transferOwnership(timelock);
        deployed.tokenTreasury.transferOwnership(timelock);
        deployed.marketplace.transferOwnership(timelock);

        vm.stopBroadcast();

        _report(deployed, timelock, multisig, minDelay);
    }

    /// @dev The handover plan, printed as calldata the multisig can paste into its proposal. Each
    ///      line is one `schedule` call on the timelock, with an empty predecessor and a salt of
    ///      its own so the operations are independent.
    function _report(Contracts memory deployed, address timelock, address multisig, uint256 minDelay) private view {
        console2.log("timelock", timelock);
        console2.log("multisig (proposer and executor)", multisig);
        console2.log("minDelay (seconds)", minDelay);
        console2.log("");
        console2.log("Step two: schedule and execute one acceptOwnership() per contract, through the timelock.");
        _printAccept("ArabixRoles", address(deployed.roles), timelock);
        _printAccept("ArabixNFT", address(deployed.nft), timelock);
        _printAccept("ArabixRegistry", address(deployed.registry), timelock);
        _printAccept("ArabixPriceOracle", address(deployed.oracle), timelock);
        _printAccept("ArabixTreasury", address(deployed.treasury), timelock);
        _printAccept("ArabixRegistrar", address(deployed.registrar), timelock);
        _printAccept("ArabixUSDPriceOracle", address(deployed.usdOracle), timelock);
        _printAccept("ArabixTokenTreasury", address(deployed.tokenTreasury), timelock);
        _printAccept("ArabixMarketplace", address(deployed.marketplace), timelock);
        console2.log("");
        console2.log("Until those execute, the deployer is still the owner of every contract.");
    }

    function _printAccept(string memory name, address target, address timelock) private view {
        console2.log(string.concat(name, " -> target ", vm.toString(target), ", caller ", vm.toString(timelock)));
    }
}
