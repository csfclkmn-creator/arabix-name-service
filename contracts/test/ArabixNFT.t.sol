// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";

import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

contract ArabixNFTTest is ArabixTestBase {
    uint256 internal constant ONE_YEAR = 365 days;

    function testConstructorRejectsZeroOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new ArabixNFT(address(0));
    }

    function testSetRegistryIsOwnerOnly() public {
        vm.prank(bob);
        vm.expectRevert();
        nft.setRegistry(bob);

        nft.setRegistry(bob);
        assertEq(nft.registry(), bob);
    }

    function testSetRegistryRejectsZeroAddress() public {
        vm.expectRevert(ArabixNFT.ZeroAddress.selector);
        nft.setRegistry(address(0));
    }

    function testMintIsRegistryOnly() public {
        uint256 tokenId = _id("doctor");
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixNFT.NotRegistry.selector, bob));
        nft.mint(bob, tokenId);
    }

    function testBurnIsRegistryOnly() public {
        uint256 tokenId = _register("doctor", alice, 1);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixNFT.NotRegistry.selector, bob));
        nft.burn(tokenId);
    }

    function testRegistrationMintsExactlyOneToken() public {
        uint256 tokenId = _register("doctor", alice, 1);
        assertTrue(nft.exists(tokenId));
        assertEq(nft.ownerOf(tokenId), alice);
        assertEq(nft.balanceOf(alice), 1);
    }

    function testExistsIsFalseForUnknownToken() public view {
        assertFalse(nft.exists(_id("doctor")));
    }

    function testTokenUriRequiresExistingToken() public {
        vm.expectRevert();
        nft.tokenURI(42);
    }

    function testTokenUriUsesBaseUri() public {
        uint256 tokenId = _register("doctor", alice, 1);
        nft.setBaseURI("ipfs://bafyexample/");
        assertEq(nft.tokenURI(tokenId), string.concat("ipfs://bafyexample/", vm.toString(tokenId)));
    }

    function testTokenUriIsEmptyWithoutBaseUri() public {
        uint256 tokenId = _register("doctor", alice, 1);
        assertEq(nft.tokenURI(tokenId), "");
    }

    function testSetBaseUriIsOwnerOnly() public {
        vm.prank(bob);
        vm.expectRevert();
        nft.setBaseURI("ipfs://evil/");
    }

    function testTransferClearsPerTokenApproval() public {
        uint256 tokenId = _register("doctor", alice, 1);

        vm.prank(alice);
        nft.approve(bob, tokenId);
        assertEq(nft.getApproved(tokenId), bob);

        vm.prank(alice);
        nft.transferFrom(alice, bob, tokenId);
        assertEq(nft.ownerOf(tokenId), bob);
        assertEq(nft.getApproved(tokenId), address(0));
    }

    function testReclaimClearsStalePerTokenApproval() public {
        uint256 tokenId = _register("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.prank(alice);
        nft.approve(bob, tokenId);

        vm.warp(uint256(expiry) + 31 days);
        _register("doctor", bob, 1);

        assertEq(nft.ownerOf(tokenId), bob);
        assertEq(nft.getApproved(tokenId), address(0));
    }

    function testOperatorApprovalDoesNotCarryToNewOwnerAfterReclaim() public {
        uint256 tokenId = _register("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        address operator = makeAddr("operator");
        vm.prank(alice);
        nft.setApprovalForAll(operator, true);

        vm.warp(uint256(expiry) + 31 days);
        _register("doctor", bob, 1);

        // The operator was approved by alice, so it keeps no rights over bob's token.
        assertFalse(nft.isApprovedForAll(bob, operator));
        assertFalse(registry.isNameOperator(tokenId, operator));
    }

    function testSafeTransferToReceiverContractSucceeds() public {
        uint256 tokenId = _register("doctor", alice, 1);
        Receiver receiver = new Receiver();

        vm.prank(alice);
        nft.safeTransferFrom(alice, address(receiver), tokenId);

        assertEq(nft.ownerOf(tokenId), address(receiver));
    }

    function testSafeTransferToNonReceiverReverts() public {
        uint256 tokenId = _register("doctor", alice, 1);
        NonReceiver target = new NonReceiver();

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InvalidReceiver.selector, address(target)));
        nft.safeTransferFrom(alice, address(target), tokenId);
    }

    function testFuzzMintAndBurnRoundTrip(uint256 seed) public {
        string memory label = string.concat("name", vm.toString(bound(seed, 0, 1_000_000)));
        uint256 tokenId = _register(label, alice, 1);
        assertTrue(nft.exists(tokenId));

        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 31 days);
        _register(label, bob, 1);

        assertTrue(nft.exists(tokenId));
        assertEq(nft.ownerOf(tokenId), bob);
    }
}

contract Receiver is IERC721Receiver {
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return IERC721Receiver.onERC721Received.selector;
    }
}

contract NonReceiver {
    // No onERC721Received: safe transfers to this contract must revert.
}
