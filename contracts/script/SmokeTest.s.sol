// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";

import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixResolver} from "../src/ArabixResolver.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {ChainGuard} from "../src/libraries/ChainGuard.sol";

/// @notice End-to-end smoke test against an already deployed configuration.
///
/// @dev Real transactions, testnet only. It registers a name on the native rail, checks the NFT
///      and the expiry the registry stored, checks the treasury moved by exactly the quote, writes
///      and reads a resolver record, transfers the NFT to a second account, proves the previous
///      owner can no longer write, and renews from the new owner.
///
///      It cannot test expiry or the grace window: both need the clock to move a year, which a
///      public chain will not do for us. Those paths are covered by the unit and fuzz tests that
///      warp time, and this script says so instead of implying otherwise.
///
///      Requires DEPLOYER_PRIVATE_KEY (registrar, first owner), ARABIX_SMOKE_SECOND_PRIVATE_KEY
///      (the transferee, funded here with a little gas) and the deployed addresses.
contract SmokeTest is Script {
    uint256 private constant GAS_GRANT = 0.003 ether;

    struct Ctx {
        address first;
        address second;
        string label;
        ArabixRegistry registry;
        ArabixRegistrar registrar;
        ArabixNFT nft;
        ArabixResolver resolver;
        ArabixTreasury treasury;
    }

    function run() external {
        ChainGuard.requireChain(vm.envOr("ARABIX_EXPECTED_CHAIN_ID", uint256(84532)), block.chainid);

        uint256 firstKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        uint256 secondKey = vm.envUint("ARABIX_SMOKE_SECOND_PRIVATE_KEY");

        Ctx memory c = Ctx({
            first: vm.addr(firstKey),
            second: vm.addr(secondKey),
            label: vm.envOr("ARABIX_SMOKE_LABEL", string("arabixsmoke")),
            registry: ArabixRegistry(vm.envAddress("ARABIX_REGISTRY")),
            registrar: ArabixRegistrar(payable(vm.envAddress("ARABIX_REGISTRAR"))),
            nft: ArabixNFT(vm.envAddress("ARABIX_NFT")),
            resolver: ArabixResolver(vm.envAddress("ARABIX_RESOLVER")),
            treasury: ArabixTreasury(payable(vm.envAddress("ARABIX_TREASURY")))
        });

        uint256 tokenId = _registerAndCheckMoney(c, firstKey);
        _writeAndReadRecords(c, tokenId, firstKey);
        _transferAndCheckAccess(c, tokenId, firstKey);
        _renewFromNewOwner(c, tokenId, secondKey);
        console2.log("smoke test passed");
    }

    function _registerAndCheckMoney(Ctx memory c, uint256 firstKey) private returns (uint256 tokenId) {
        require(c.registry.available(c.label), "smoke label is already taken; set ARABIX_SMOKE_LABEL");
        uint256 quote = c.registrar.priceOf(c.label, 1);
        uint256 treasuryBefore = c.treasury.balance();

        vm.startBroadcast(firstKey);
        tokenId = c.registrar.register{value: quote}(c.label, c.first, address(c.resolver), 1);
        vm.stopBroadcast();

        require(c.nft.ownerOf(tokenId) == c.first, "nft owner is not the registrant");
        require(c.registry.record(tokenId).expiry > block.timestamp, "expiry did not move");
        require(c.treasury.balance() == treasuryBefore + quote, "treasury did not receive the quote");
        console2.log("registered label", c.label);
        console2.log("tokenId", tokenId);
        console2.log("quote wei", quote);
        console2.log("expiry", c.registry.record(tokenId).expiry);
    }

    function _writeAndReadRecords(Ctx memory c, uint256 tokenId, uint256 firstKey) private {
        vm.startBroadcast(firstKey);
        c.resolver.setAddr(bytes32(tokenId), c.first);
        c.resolver.setText(bytes32(tokenId), "url", "https://arabix.test/smoke");
        vm.stopBroadcast();

        require(c.resolver.addr(bytes32(tokenId)) == c.first, "address record did not stick");
        require(
            keccak256(bytes(c.resolver.text(bytes32(tokenId), "url"))) == keccak256("https://arabix.test/smoke"),
            "text record did not stick"
        );
        console2.log("resolver record written and read back");
    }

    function _transferAndCheckAccess(Ctx memory c, uint256 tokenId, uint256 firstKey) private {
        vm.startBroadcast(firstKey);
        (bool funded,) = c.second.call{value: GAS_GRANT}("");
        require(funded, "gas grant failed");
        c.nft.transferFrom(c.first, c.second, tokenId);
        vm.stopBroadcast();

        require(c.nft.ownerOf(tokenId) == c.second, "transfer did not move the nft");
        require(!c.registry.isNameOperator(tokenId, c.first), "previous owner is still an operator");

        // A local call with the previous owner as sender: the resolver must refuse it. This is not
        // broadcast, so the expected revert stays inside the script instead of failing a real
        // transaction on chain.
        vm.prank(c.first);
        (bool ok,) =
            address(c.resolver).call(abi.encodeCall(ArabixResolver.setAddr, (bytes32(tokenId), address(0xdead))));
        require(!ok, "previous owner could still write records");
        console2.log("nft transferred, previous owner denied");
    }

    function _renewFromNewOwner(Ctx memory c, uint256 tokenId, uint256 secondKey) private {
        uint256 expiryBefore = c.registry.record(tokenId).expiry;
        uint256 quote = c.registrar.priceOf(c.label, 1);
        vm.startBroadcast(secondKey);
        c.registrar.renew{value: quote}(c.label, 1);
        vm.stopBroadcast();
        require(c.registry.record(tokenId).expiry > expiryBefore, "renewal did not extend the expiry");
        console2.log("renewed to", c.registry.record(tokenId).expiry);
    }
}
