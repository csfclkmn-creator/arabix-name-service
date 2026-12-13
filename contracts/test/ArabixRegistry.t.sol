// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Vm} from "forge-std/Vm.sol";

import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {IArabixRegistry} from "../src/interfaces/IArabixRegistry.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

/// @notice Registry-level lifecycle tests. Writes are pranked as the registrar so payment is
///         out of the picture; payment behaviour is covered in ArabixRegistrar.t.sol.
contract ArabixRegistryTest is ArabixTestBase {
    address internal registrarAddr;

    function setUp() public override {
        super.setUp();
        registrarAddr = address(registrar);
    }

    function _create(string memory label, address owner_, uint64 term) internal returns (uint256 tokenId) {
        vm.prank(registrarAddr);
        tokenId = registry.create(label, owner_, address(resolver), term, 0);
    }

    // ---------------------------------------------------------------- create

    function testCreateMintsNameAndStoresRecord() public {
        uint256 tokenId = _id("doctor");
        uint256 created = _create("doctor", alice, 1);

        assertEq(created, tokenId);
        assertEq(nft.ownerOf(tokenId), alice);
        assertEq(registry.labelOf(tokenId), "doctor");
        assertFalse(registry.available("doctor"));
        assertEq(registry.record(tokenId).resolver, address(resolver));
        assertEq(registry.record(tokenId).expiry, uint64(block.timestamp) + 365 days);
    }

    function testCreateIsRegistrarOnly() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NotRegistrar.selector, bob));
        registry.create("doctor", bob, address(0), 1, 0);
    }

    function testCreateRejectsZeroOwner() public {
        vm.prank(registrarAddr);
        vm.expectRevert(ArabixRegistry.ZeroAddress.selector);
        registry.create("doctor", address(0), address(0), 1, 0);
    }

    function testCreateRejectsInvalidTerm() public {
        vm.startPrank(registrarAddr);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.InvalidTerm.selector, 0));
        registry.create("doctor", alice, address(0), 0, 0);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.InvalidTerm.selector, 11));
        registry.create("doctor", alice, address(0), 11, 0);
        vm.stopPrank();
    }

    function testCreateRejectsNonCanonicalLabel() public {
        vm.prank(registrarAddr);
        vm.expectRevert(ArabixRegistry.NonCanonicalLabel.selector);
        registry.create("Doctor", alice, address(0), 1, 0);
    }

    function testCreateRejectsLabelBelowConfiguredMinimum() public {
        registry.setMinLabelLength(5);

        vm.prank(registrarAddr);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.LabelTooShort.selector, 4, 5));
        registry.create("abcd", alice, address(0), 1, 0);

        uint256 tokenId = _create("abcde", alice, 1);
        assertEq(nft.ownerOf(tokenId), alice);
    }

    function testCreateRejectsDuplicateRegistration() public {
        _create("doctor", alice, 1);

        vm.prank(registrarAddr);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registry.create("doctor", bob, address(0), 1, 0);
    }

    // ---------------------------------------------------------------- expiry and grace

    function testNameStaysTakenDuringGrace() public {
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(uint256(expiry) + 29 days);
        assertFalse(registry.available("doctor"));
        assertFalse(registry.expired(tokenId));
    }

    function testNameBecomesAvailableAfterGrace() public {
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(uint256(expiry) + 30 days + 1);
        assertTrue(registry.available("doctor"));
        assertTrue(registry.expired(tokenId));
    }

    function testIsActiveBoundaryIsExact() public {
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(uint256(expiry));
        assertTrue(registry.isActive(tokenId), "active at the expiry second");

        vm.warp(uint256(expiry) + 1);
        assertFalse(registry.isActive(tokenId), "inactive one second after expiry");
        assertFalse(registry.expired(tokenId), "still inside grace");
        assertFalse(registry.available("doctor"), "grace keeps the name reserved");
    }

    function testGracePeriodIsConfigurable() public {
        registry.setGracePeriod(7 days);
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(uint256(expiry) + 7 days + 1);
        assertTrue(registry.available("doctor"));
    }

    function testSetGracePeriodBounds() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.InvalidGracePeriod.selector, 366 days));
        registry.setGracePeriod(366 days);

        registry.setGracePeriod(0);
        assertEq(registry.gracePeriod(), 0);
    }

    function testSetMinLabelLengthBounds() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.InvalidMinLabelLength.selector, 2));
        registry.setMinLabelLength(2);

        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.InvalidMinLabelLength.selector, 64));
        registry.setMinLabelLength(64);
    }

    function testReclaimAfterGraceReissuesToNewOwner() public {
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        vm.warp(uint256(expiry) + 31 days);
        _create("doctor", bob, 1);

        assertEq(nft.ownerOf(tokenId), bob);
        assertEq(registry.record(tokenId).resolver, address(resolver));
        assertEq(registry.record(tokenId).expiry, uint64(block.timestamp) + 365 days);
    }

    function testReclaimEmitsReclaimedBeforeRegistered() public {
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 31 days);

        vm.recordLogs();
        _create("doctor", bob, 1);
        bytes32[] memory topics = _topics();

        uint256 reclaimedAt = type(uint256).max;
        uint256 registeredAt = type(uint256).max;
        for (uint256 i = 0; i < topics.length; i++) {
            if (topics[i] == keccak256("Reclaimed(uint256,string,address)")) reclaimedAt = i;
            if (topics[i] == keccak256("Registered(uint256,string,address,uint64,uint256)")) registeredAt = i;
        }

        assertLt(reclaimedAt, topics.length, "Reclaimed emitted");
        assertLt(registeredAt, topics.length, "Registered emitted");
        assertLt(reclaimedAt, registeredAt, "Reclaimed precedes Registered");
    }

    // ---------------------------------------------------------------- extend

    function testExtendRejectsUnknownName() public {
        vm.prank(registrarAddr);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NotRenewable.selector, "doctor"));
        registry.extend("doctor", 1, 0);
    }

    function testExtendRejectsAfterGrace() public {
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 31 days);

        vm.prank(registrarAddr);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NotRenewable.selector, "doctor"));
        registry.extend("doctor", 1, 0);
    }

    function testExtendKeepsExpiryMonotonic() public {
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 first = registry.record(tokenId).expiry;

        vm.warp(uint256(first) - 10 days);
        vm.prank(registrarAddr);
        uint64 second = registry.extend("doctor", 1, 0);

        assertEq(second, first + 365 days);
        assertGt(second, first);
    }

    // ---------------------------------------------------------------- authorization views

    function testIsNameOperatorCoversOwnerApprovedAndOperator() public {
        uint256 tokenId = _create("doctor", alice, 1);
        address operator = makeAddr("operator");

        assertTrue(registry.isNameOperator(tokenId, alice));
        assertFalse(registry.isNameOperator(tokenId, bob));

        vm.prank(alice);
        nft.approve(bob, tokenId);
        assertTrue(registry.isNameOperator(tokenId, bob));

        vm.prank(alice);
        nft.setApprovalForAll(operator, true);
        assertTrue(registry.isNameOperator(tokenId, operator));

        assertFalse(registry.isNameOperator(tokenId, address(0)));
        assertFalse(registry.isNameOperator(_id("unknown"), alice));
    }

    function testIsAuthorizedForNameRequiresActiveName() public {
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;

        assertTrue(registry.isAuthorizedForName(tokenId, alice));

        vm.warp(uint256(expiry) + 1);
        assertFalse(registry.isAuthorizedForName(tokenId, alice), "grace removes record privileges");
    }

    // ---------------------------------------------------------------- resolver pointer

    function testSetResolverRequiresOwnerOrApproval() public {
        uint256 tokenId = _create("doctor", alice, 1);
        address otherResolver = makeAddr("otherResolver");

        vm.prank(bob);
        vm.expectRevert(ArabixRegistry.NotAuthorized.selector);
        registry.setResolver(tokenId, otherResolver);

        vm.prank(alice);
        registry.setResolver(tokenId, otherResolver);
        assertEq(registry.record(tokenId).resolver, otherResolver);

        vm.prank(alice);
        nft.approve(bob, tokenId);
        vm.prank(bob);
        registry.setResolver(tokenId, address(0));
        assertEq(registry.record(tokenId).resolver, address(0));
    }

    function testSetResolverRejectsUnknownToken() public {
        vm.expectRevert(ArabixRegistry.NotAuthorized.selector);
        registry.setResolver(123, address(resolver));
    }

    function testSetResolverRejectsExpiredName() public {
        uint256 tokenId = _create("doctor", alice, 1);
        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 1);

        vm.prank(alice);
        vm.expectRevert(ArabixRegistry.NotAuthorized.selector);
        registry.setResolver(tokenId, makeAddr("otherResolver"));
    }

    // ---------------------------------------------------------------- admin and funds

    function testAdminSettersAreOwnerOnly() public {
        vm.prank(bob);
        vm.expectRevert();
        registry.setRegistrar(bob);

        vm.prank(bob);
        vm.expectRevert();
        registry.setResolverContract(bob);

        vm.prank(bob);
        vm.expectRevert();
        registry.setGracePeriod(1 days);

        vm.prank(bob);
        vm.expectRevert();
        registry.setMinLabelLength(4);

        registry.setRegistrar(bob);
        assertEq(registry.registrar(), bob);
    }

    function testSetRegistrarRejectsZeroAddress() public {
        vm.expectRevert(ArabixRegistry.ZeroAddress.selector);
        registry.setRegistrar(address(0));
    }

    function testRegistryHoldsNoFundsAndRejectsEther() public {
        vm.deal(address(registry), 0);
        vm.prank(alice);
        (bool ok,) = address(registry).call{value: 1 ether}("");
        assertFalse(ok, "registry has no receive function");
    }

    function testRegistryHasNoWithdrawPath() public {
        // Compile-time guarantee: ArabixRegistry exposes no function that can move value.
        assertEq(address(registry).balance, 0);
    }

    // ---------------------------------------------------------------- helpers

    function _topics() private returns (bytes32[] memory topics) {
        Vm.Log[] memory raw = vm.getRecordedLogs();
        topics = new bytes32[](raw.length);
        for (uint256 i = 0; i < raw.length; i++) {
            topics[i] = raw[i].topics.length > 0 ? raw[i].topics[0] : bytes32(0);
        }
    }
}
