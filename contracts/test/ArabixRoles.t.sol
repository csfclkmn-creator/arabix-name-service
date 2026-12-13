// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArabixRoles} from "../src/ArabixRoles.sol";
import {IArabixRoles} from "../src/interfaces/IArabixRoles.sol";

/// @notice The role record on its own: who may be granted the treasury role, who may grant it, and
///         what it answers. Contract-level enforcement is covered in ArabixGovernance.t.sol.
contract ArabixRolesTest is Test {
    ArabixRoles internal roles;

    address internal admin;
    address internal alice;
    address internal bob;
    address internal carol;

    event TreasurerGranted(address indexed account, address indexed grantedBy);
    event TreasurerRevoked(address indexed account, address indexed revokedBy);

    function setUp() public {
        admin = address(this);
        alice = makeAddr("alice");
        bob = makeAddr("bob");
        carol = makeAddr("carol");
        roles = new ArabixRoles(admin);
    }

    function testConstructorRejectsZeroOwner() public {
        // Ownable's own check fires before the contract's redundant guard, as in every other
        // Arabix contract that takes an initial owner.
        vm.expectRevert(abi.encodeWithSignature("OwnableInvalidOwner(address)", address(0)));
        new ArabixRoles(address(0));
    }

    function testFreshRolesAreEmpty() public view {
        assertFalse(roles.isTreasurer(alice));
        assertEq(roles.treasurerCount(), 0);
    }

    function testGrantTreasurerEmitsAndAnswers() public {
        vm.expectEmit(true, true, false, false, address(roles));
        emit TreasurerGranted(alice, admin);

        roles.grantTreasurer(alice);

        assertTrue(roles.isTreasurer(alice));
        assertEq(roles.treasurerCount(), 1);
        assertEq(roles.treasurerAt(0), alice);
        assertEq(roles.treasurers().length, 1);
    }

    function testGrantIsNotSilentlyRepeated() public {
        roles.grantTreasurer(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRoles.AlreadyTreasurer.selector, alice));
        roles.grantTreasurer(alice);
    }

    function testRevokeRemovesAndKeepsTheRest() public {
        roles.grantTreasurer(alice);
        roles.grantTreasurer(bob);
        roles.grantTreasurer(carol);

        vm.expectEmit(true, true, false, false, address(roles));
        emit TreasurerRevoked(bob, admin);
        roles.revokeTreasurer(bob);

        assertFalse(roles.isTreasurer(bob));
        assertEq(roles.treasurerCount(), 2);
        assertTrue(roles.isTreasurer(alice));
        assertTrue(roles.isTreasurer(carol));

        address[] memory remaining = roles.treasurers();
        assertEq(remaining.length, 2);
        assertTrue(remaining[0] == alice || remaining[1] == alice);
        assertTrue(remaining[0] == carol || remaining[1] == carol);
    }

    function testRevokingAnUnknownHolderReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixRoles.NotTreasurerHolder.selector, alice));
        roles.revokeTreasurer(alice);
    }

    function testOnlyOwnerCanGrant() public {
        vm.prank(alice);
        vm.expectRevert();
        roles.grantTreasurer(alice);
    }

    function testAHolderCannotGrantItselfOrOthers() public {
        roles.grantTreasurer(alice);

        vm.prank(alice);
        vm.expectRevert();
        roles.grantTreasurer(bob);

        assertFalse(roles.isTreasurer(bob));
    }

    function testZeroAddressIsRejected() public {
        vm.expectRevert(ArabixRoles.ZeroAddress.selector);
        roles.grantTreasurer(address(0));
    }

    function testHolderCountIsBounded() public {
        for (uint256 index = 0; index < roles.MAX_ROLE_HOLDERS(); index++) {
            roles.grantTreasurer(address(uint160(0x1000 + index)));
        }
        vm.expectRevert(abi.encodeWithSelector(ArabixRoles.TooManyHolders.selector, roles.MAX_ROLE_HOLDERS()));
        roles.grantTreasurer(makeAddr("one-too-many"));
    }

    function testRoleAnswersMatchTheInterfaceTheProtocolReads() public {
        roles.grantTreasurer(alice);
        IArabixRoles reader = IArabixRoles(address(roles));

        assertTrue(reader.isTreasurer(alice));
        assertFalse(reader.isTreasurer(bob));
    }

    function testOwnershipIsTwoStep() public {
        roles.transferOwnership(alice);
        assertEq(roles.owner(), admin);
        assertEq(roles.pendingOwner(), alice);

        vm.prank(alice);
        roles.acceptOwnership();
        assertEq(roles.owner(), alice);
    }
}
