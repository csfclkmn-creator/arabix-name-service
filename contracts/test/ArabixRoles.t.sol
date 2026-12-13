// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArabixRoles} from "../src/ArabixRoles.sol";
import {IArabixRoles} from "../src/interfaces/IArabixRoles.sol";

/// @notice The role record on its own: who may be granted, who may grant, and what the two roles
///         answer. Contract-level enforcement is covered in ArabixGovernance.t.sol.
contract ArabixRolesTest is Test {
    ArabixRoles internal roles;

    address internal admin;
    address internal alice;
    address internal bob;
    address internal carol;

    event OperatorGranted(address indexed account, address indexed grantedBy);
    event OperatorRevoked(address indexed account, address indexed revokedBy);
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
        assertFalse(roles.isOperator(alice));
        assertFalse(roles.isTreasurer(alice));
        assertEq(roles.operatorCount(), 0);
        assertEq(roles.treasurerCount(), 0);
    }

    function testGrantOperatorEmitsAndAnswers() public {
        vm.expectEmit(true, true, false, false, address(roles));
        emit OperatorGranted(alice, admin);

        roles.grantOperator(alice);

        assertTrue(roles.isOperator(alice));
        assertFalse(roles.isTreasurer(alice));
        assertEq(roles.operatorCount(), 1);
        assertEq(roles.operatorAt(0), alice);
        assertEq(roles.operators().length, 1);
    }

    function testGrantTreasurerDoesNotImplyOperator() public {
        roles.grantTreasurer(bob);

        (bool operator_, bool treasurer_) = roles.rolesOf(bob);
        assertFalse(operator_);
        assertTrue(treasurer_);
        assertFalse(roles.isOperator(bob));
    }

    function testOneAccountCanHoldBothRoles() public {
        roles.grantOperator(alice);
        roles.grantTreasurer(alice);

        (bool operator_, bool treasurer_) = roles.rolesOf(alice);
        assertTrue(operator_);
        assertTrue(treasurer_);
        assertEq(roles.operatorCount(), 1);
        assertEq(roles.treasurerCount(), 1);
    }

    function testGrantIsIdempotentProof() public {
        roles.grantOperator(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRoles.AlreadyOperator.selector, alice));
        roles.grantOperator(alice);
    }

    function testRevokeRemovesAndKeepsTheRest() public {
        roles.grantOperator(alice);
        roles.grantOperator(bob);
        roles.grantOperator(carol);

        vm.expectEmit(true, true, false, false, address(roles));
        emit OperatorRevoked(bob, admin);
        roles.revokeOperator(bob);

        assertFalse(roles.isOperator(bob));
        assertEq(roles.operatorCount(), 2);
        assertTrue(roles.isOperator(alice));
        assertTrue(roles.isOperator(carol));

        // Swap-and-pop keeps every remaining holder findable.
        address[] memory remaining = roles.operators();
        assertEq(remaining.length, 2);
        assertTrue(remaining[0] == alice || remaining[1] == alice);
        assertTrue(remaining[0] == carol || remaining[1] == carol);
    }

    function testRevokingAnUnknownHolderReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ArabixRoles.NotOperatorHolder.selector, alice));
        roles.revokeOperator(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRoles.NotTreasurerHolder.selector, alice));
        roles.revokeTreasurer(alice);
    }

    function testOnlyOwnerCanGrant() public {
        vm.prank(alice);
        vm.expectRevert();
        roles.grantOperator(alice);
    }

    function testOperatorCannotGrantItselfMorePower() public {
        roles.grantOperator(alice);

        vm.prank(alice);
        vm.expectRevert();
        roles.grantTreasurer(alice);

        vm.prank(alice);
        vm.expectRevert();
        roles.grantOperator(bob);

        assertFalse(roles.isTreasurer(alice));
        assertFalse(roles.isOperator(bob));
    }

    function testZeroAddressIsRejected() public {
        vm.expectRevert(ArabixRoles.ZeroAddress.selector);
        roles.grantOperator(address(0));
        vm.expectRevert(ArabixRoles.ZeroAddress.selector);
        roles.grantTreasurer(address(0));
    }

    function testHolderCountIsBounded() public {
        for (uint256 index = 0; index < roles.MAX_ROLE_HOLDERS(); index++) {
            roles.grantOperator(address(uint160(0x1000 + index)));
        }
        vm.expectRevert(abi.encodeWithSelector(ArabixRoles.TooManyHolders.selector, roles.MAX_ROLE_HOLDERS()));
        roles.grantOperator(makeAddr("one-too-many"));
    }

    function testRoleAnswersMatchTheInterfaceTheProtocolReads() public {
        roles.grantOperator(alice);
        IArabixRoles reader = IArabixRoles(address(roles));

        assertTrue(reader.isOperator(alice));
        assertFalse(reader.isTreasurer(alice));
    }

    function testOwnershipIsTwoStep() public {
        roles.transferOwnership(alice);
        // The transfer is only offered until the new owner accepts.
        assertEq(roles.owner(), admin);
        assertEq(roles.pendingOwner(), alice);

        vm.prank(alice);
        roles.acceptOwnership();
        assertEq(roles.owner(), alice);
    }
}
