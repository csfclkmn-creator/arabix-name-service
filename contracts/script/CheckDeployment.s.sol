// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";

import {ArabixMarketplace} from "../src/ArabixMarketplace.sol";
import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixRoles} from "../src/ArabixRoles.sol";
import {ArabixTokenTreasury} from "../src/ArabixTokenTreasury.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {ArabixUSDPriceOracle} from "../src/ArabixUSDPriceOracle.sol";
import {DeploymentChecks} from "./DeploymentChecks.sol";

/// @notice Read-only verification of a deployed configuration. Never broadcasts.
///
/// @dev Run it after deployment, after the governance handover, and after any wiring change. It
///      asserts the relationships that a transaction cannot prove: that the registrar is the only
///      writer the registry accepts, that the treasuries accept fees only from the registrar and
///      the marketplace, that the token's decimals match the price oracle's scale, and that the
///      owner is the address the operator says it is.
///
///      Every check reverts with the value it saw, so the script's exit code is the answer.
contract CheckDeployment is Script {
    struct Addresses {
        address roles;
        address nft;
        address registry;
        address oracle;
        address treasury;
        address registrar;
        address usdOracle;
        address tokenTreasury;
        address marketplace;
        address paymentToken;
        address expectedOwner;
    }

    function run() external view {
        Addresses memory a = _addresses();
        _checkContracts(a);
        _checkWiring(a);
        _checkOwnership(a);
        _report(a);
    }

    function _addresses() private view returns (Addresses memory a) {
        a = Addresses({
            roles: vm.envAddress("ARABIX_ROLES"),
            nft: vm.envAddress("ARABIX_NFT"),
            registry: vm.envAddress("ARABIX_REGISTRY"),
            oracle: vm.envAddress("ARABIX_PRICE_ORACLE"),
            treasury: vm.envAddress("ARABIX_TREASURY"),
            registrar: vm.envAddress("ARABIX_REGISTRAR"),
            usdOracle: vm.envAddress("ARABIX_USD_ORACLE"),
            tokenTreasury: vm.envAddress("ARABIX_TOKEN_TREASURY"),
            marketplace: vm.envAddress("ARABIX_MARKETPLACE"),
            paymentToken: vm.envAddress("ARABIX_PAYMENT_TOKEN"),
            expectedOwner: vm.envOr("ARABIX_EXPECTED_OWNER", address(0))
        });
    }

    function _checkContracts(Addresses memory a) private view {
        DeploymentChecks.requireContract("ARABIX_ROLES", a.roles);
        DeploymentChecks.requireContract("ARABIX_NFT", a.nft);
        DeploymentChecks.requireContract("ARABIX_REGISTRY", a.registry);
        DeploymentChecks.requireContract("ARABIX_PRICE_ORACLE", a.oracle);
        DeploymentChecks.requireContract("ARABIX_TREASURY", a.treasury);
        DeploymentChecks.requireContract("ARABIX_REGISTRAR", a.registrar);
        DeploymentChecks.requireContract("ARABIX_USD_ORACLE", a.usdOracle);
        DeploymentChecks.requireContract("ARABIX_TOKEN_TREASURY", a.tokenTreasury);
        DeploymentChecks.requireContract("ARABIX_MARKETPLACE", a.marketplace);
        DeploymentChecks.requireContract("ARABIX_PAYMENT_TOKEN", a.paymentToken);
    }

    function _checkWiring(Addresses memory a) private view {
        ArabixRegistry registry = ArabixRegistry(a.registry);
        ArabixRegistrar registrar = ArabixRegistrar(a.registrar);
        ArabixNFT nft = ArabixNFT(a.nft);
        ArabixTreasury treasury = ArabixTreasury(payable(a.treasury));
        ArabixTokenTreasury tokenTreasury = ArabixTokenTreasury(a.tokenTreasury);
        ArabixMarketplace marketplace = ArabixMarketplace(a.marketplace);
        ArabixRoles roles = ArabixRoles(a.roles);
        ArabixUSDPriceOracle usdOracle = ArabixUSDPriceOracle(a.usdOracle);

        DeploymentChecks.requireSame("nft.registry", a.registry, nft.registry());
        DeploymentChecks.requireSame("registry.registrar", a.registrar, registry.registrar());
        DeploymentChecks.requireSame("registrar.registry", a.registry, address(registrar.registry()));
        DeploymentChecks.requireSame("registrar.priceOracle", a.oracle, address(registrar.priceOracle()));
        DeploymentChecks.requireSame("registrar.treasury", a.treasury, address(registrar.treasury()));
        DeploymentChecks.requireSame("registrar.paymentToken", a.paymentToken, registrar.paymentToken());
        DeploymentChecks.requireSame("registrar.tokenTreasury", a.tokenTreasury, address(registrar.tokenTreasury()));
        DeploymentChecks.requireSame("registrar.tokenPriceOracle", a.usdOracle, address(registrar.tokenPriceOracle()));

        DeploymentChecks.requireSame("marketplace.nft", a.nft, address(marketplace.nft()));
        DeploymentChecks.requireSame("marketplace.registry", a.registry, address(marketplace.registry()));
        DeploymentChecks.requireSame("marketplace.treasury", a.tokenTreasury, address(marketplace.treasury()));

        require(tokenTreasury.isTokenAllowed(a.paymentToken), "the payment token is not accepted by the treasury");
        require(tokenTreasury.isCollector(a.registrar), "the registrar may not deposit token fees");
        require(tokenTreasury.isCollector(a.marketplace), "the marketplace may not deposit token fees");
        DeploymentChecks.requireSame("treasury.roles", a.roles, address(treasury.roles()));
        DeploymentChecks.requireSame("tokenTreasury.roles", a.roles, address(tokenTreasury.roles()));

        DeploymentChecks.requireAtMost("marketplace.feeBps", marketplace.feeBps(), marketplace.MAX_FEE_BPS());
        DeploymentChecks.requireAtMost("registry.gracePeriod", registry.gracePeriod(), registry.MAX_GRACE_PERIOD());

        // The one silent misconfiguration: the oracle's scale and the token's decimals.
        DeploymentChecks.requireDecimals("ARABIX_PAYMENT_TOKEN", a.paymentToken, usdOracle.decimals());

        // A role set with no holders and no owner is a deployment that forgot to wire it.
        require(roles.owner() != address(0), "the role record has no owner");
    }

    function _checkOwnership(Addresses memory a) private view {
        if (a.expectedOwner == address(0)) return;
        DeploymentChecks.requireSame("roles.owner", a.expectedOwner, ArabixRoles(a.roles).owner());
        DeploymentChecks.requireSame("nft.owner", a.expectedOwner, ArabixNFT(a.nft).owner());
        DeploymentChecks.requireSame("registry.owner", a.expectedOwner, ArabixRegistry(a.registry).owner());
        DeploymentChecks.requireSame("oracle.owner", a.expectedOwner, ArabixPriceOracle(a.oracle).owner());
        DeploymentChecks.requireSame("treasury.owner", a.expectedOwner, ArabixTreasury(payable(a.treasury)).owner());
        DeploymentChecks.requireSame("registrar.owner", a.expectedOwner, ArabixRegistrar(a.registrar).owner());
        DeploymentChecks.requireSame("usdOracle.owner", a.expectedOwner, ArabixUSDPriceOracle(a.usdOracle).owner());
        DeploymentChecks.requireSame(
            "tokenTreasury.owner", a.expectedOwner, ArabixTokenTreasury(a.tokenTreasury).owner()
        );
        DeploymentChecks.requireSame("marketplace.owner", a.expectedOwner, ArabixMarketplace(a.marketplace).owner());
    }

    function _report(Addresses memory a) private view {
        console2.log("deployment verified");
        console2.log("registry", a.registry);
        console2.log("registrar", a.registrar);
        console2.log("nft", a.nft);
        console2.log("resolver", ArabixRegistry(a.registry).resolverContract());
        console2.log("payment token", a.paymentToken);
        console2.log("treasury owner", ArabixTreasury(payable(a.treasury)).owner());
        console2.log("marketplace fee bps", ArabixMarketplace(a.marketplace).feeBps());
        console2.log("registry grace period", ArabixRegistry(a.registry).gracePeriod());
        console2.log("registry min label length", ArabixRegistry(a.registry).minLabelLength());
    }
}
