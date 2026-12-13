// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixResolver} from "../src/ArabixResolver.sol";
import {IArabixRegistry} from "../src/interfaces/IArabixRegistry.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

contract ArabixResolverTest is ArabixTestBase {
    uint256 internal tokenId;

    function setUp() public override {
        super.setUp();
        tokenId = _register("doctor", alice, 1);
    }

    function _hash() internal view returns (bytes32) {
        return bytes32(tokenId);
    }

    // ---------------------------------------------------------------- writes

    function testOwnerCanWriteAllRecordTypes() public {
        vm.startPrank(alice);
        resolver.setAddr(_hash(), alice);
        resolver.setContenthash(_hash(), hex"e30101701220aaaa");
        resolver.setText(_hash(), "url", "https://doctor.example");
        resolver.setMetadata(_hash(), "category", "clinic");
        vm.stopPrank();

        assertEq(resolver.addr(_hash()), alice);
        assertEq(resolver.contenthash(_hash()), hex"e30101701220aaaa");
        assertEq(resolver.text(_hash(), "url"), "https://doctor.example");
        assertEq(resolver.metadata(_hash(), "category"), "clinic");
    }

    function testStrangerCannotWriteRecords() public {
        vm.startPrank(bob);
        vm.expectRevert(ArabixResolver.NotAuthorized.selector);
        resolver.setAddr(_hash(), bob);

        vm.expectRevert(ArabixResolver.NotAuthorized.selector);
        resolver.setContenthash(_hash(), hex"00");

        vm.expectRevert(ArabixResolver.NotAuthorized.selector);
        resolver.setText(_hash(), "url", "https://attacker.example");

        vm.expectRevert(ArabixResolver.NotAuthorized.selector);
        resolver.setMetadata(_hash(), "category", "attacker");
        vm.stopPrank();
    }

    function testApprovedOperatorCanWriteRecords() public {
        vm.prank(alice);
        nft.approve(bob, tokenId);

        vm.prank(bob);
        resolver.setAddr(_hash(), bob);
        assertEq(resolver.addr(_hash()), bob);
    }

    function testOperatorApprovalCanWriteRecords() public {
        address operator = makeAddr("operator");
        vm.prank(alice);
        nft.setApprovalForAll(operator, true);

        vm.prank(operator);
        resolver.setAddr(_hash(), operator);
        assertEq(resolver.addr(_hash()), operator);
    }

    function testTransferRemovesPreviousOwnerWriteAccess() public {
        vm.prank(alice);
        resolver.setAddr(_hash(), alice);

        vm.prank(alice);
        nft.transferFrom(alice, bob, tokenId);

        vm.prank(alice);
        vm.expectRevert(ArabixResolver.NotAuthorized.selector);
        resolver.setAddr(_hash(), alice);

        vm.prank(bob);
        resolver.setAddr(_hash(), bob);
        assertEq(resolver.addr(_hash()), bob);
    }

    // ---------------------------------------------------------------- expiry gating

    function testExpiredNameResolvesToNothingAndRejectsWrites() public {
        vm.prank(alice);
        resolver.setAddr(_hash(), alice);

        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 1);

        assertEq(resolver.addr(_hash()), address(0), "no resolution after expiry");
        assertEq(resolver.text(_hash(), "url"), "");
        assertFalse(resolver.isResolvable(_hash()));

        vm.prank(alice);
        vm.expectRevert(ArabixResolver.NotAuthorized.selector);
        resolver.setAddr(_hash(), alice);
    }

    function testGracePeriodDoesNotKeepResolutionAlive() public {
        vm.prank(alice);
        resolver.setAddr(_hash(), alice);

        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 10 days);

        assertFalse(registry.available("doctor"), "still inside grace");
        assertEq(resolver.addr(_hash()), address(0), "grace does not resolve");
    }

    function testRenewalRestoresResolution() public {
        vm.prank(alice);
        resolver.setAddr(_hash(), alice);

        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 10 days);
        assertEq(resolver.addr(_hash()), address(0));

        vm.prank(alice);
        registrar.renew{value: FEE_5PLUS}("doctor", 1);

        assertEq(resolver.addr(_hash()), alice, "records survive renewal, resolution resumes");
    }

    // ---------------------------------------------------------------- clearing

    function testReclaimClearsPreviousOwnerRecords() public {
        vm.startPrank(alice);
        resolver.setAddr(_hash(), alice);
        resolver.setContenthash(_hash(), hex"aa");
        resolver.setText(_hash(), "url", "https://alice.example");
        resolver.setMetadata(_hash(), "category", "alice");
        vm.stopPrank();

        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 31 days);
        _register("doctor", bob, 1);

        assertEq(resolver.addr(_hash()), address(0), "addr cleared on reclaim");
        assertEq(resolver.contenthash(_hash()), "", "contenthash cleared on reclaim");
        assertEq(resolver.text(_hash(), "url"), "", "text cleared on reclaim");
        assertEq(resolver.metadata(_hash(), "category"), "", "metadata cleared on reclaim");

        vm.prank(bob);
        resolver.setAddr(_hash(), bob);
        assertEq(resolver.addr(_hash()), bob);
    }

    function testDetachingTheResolverClearsItsRecords() public {
        vm.prank(alice);
        resolver.setAddr(_hash(), alice);

        vm.prank(alice);
        registry.setResolver(tokenId, address(0));

        assertEq(registry.record(tokenId).resolver, address(0));
        assertEq(resolver.addr(_hash()), address(0), "orphaned records are cleared");
    }

    function testClearIsRegistryOnly() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixResolver.NotRegistry.selector, bob));
        resolver.clear(_hash());
    }

    function testClearEmitsRecordsCleared() public {
        vm.prank(alice);
        resolver.setAddr(_hash(), alice);
        uint64 expiry = registry.record(tokenId).expiry;
        vm.warp(uint256(expiry) + 31 days);

        vm.expectEmit(true, false, false, false, address(resolver));
        emit ArabixResolver.RecordsCleared(_hash());
        _register("doctor", bob, 1);
    }

    // ---------------------------------------------------------------- bounds

    function testRecordKeyCapIsEnforced() public {
        uint256 cap = resolver.MAX_RECORDS_PER_NAME();
        vm.startPrank(alice);
        for (uint256 i = 0; i < cap; i++) {
            resolver.setText(_hash(), vm.toString(i), "v");
        }
        vm.expectRevert(abi.encodeWithSelector(ArabixResolver.TooManyRecords.selector, cap));
        resolver.setText(_hash(), "one-too-many", "v");
        vm.stopPrank();
    }

    function testOverwritingAnExistingKeyDoesNotGrowTheKeyList() public {
        uint256 cap = resolver.MAX_RECORDS_PER_NAME();
        vm.startPrank(alice);
        for (uint256 i = 0; i < cap; i++) {
            resolver.setText(_hash(), vm.toString(i), "v");
        }
        for (uint256 i = 0; i < cap; i++) {
            resolver.setText(_hash(), vm.toString(i), "updated");
        }
        vm.stopPrank();
        assertEq(resolver.text(_hash(), "0"), "updated");
    }

    function testUnknownNameReadsAreEmpty() public view {
        bytes32 unknown = bytes32(_id("nobody"));
        assertEq(resolver.addr(unknown), address(0));
        assertEq(resolver.contenthash(unknown), "");
        assertEq(resolver.text(unknown, "url"), "");
        assertEq(resolver.metadata(unknown, "category"), "");
    }

    function testSetRegistryIsOwnerOnly() public {
        vm.prank(bob);
        vm.expectRevert();
        resolver.setRegistry(IArabixRegistry(address(0)));
    }

    function testResolverRejectsZeroRegistryAtConstruction() public {
        vm.expectRevert(ArabixResolver.ZeroAddress.selector);
        new ArabixResolver(IArabixRegistry(address(0)), admin);
    }
}
