// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {IArabixTreasury} from "../src/interfaces/IArabixTreasury.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

contract ArabixTreasuryTest is ArabixTestBase {
    function setUp() public override {
        super.setUp();
        vm.deal(address(this), 10 ether);
    }

    function testDepositEmitsAndIncreasesBalance() public {
        vm.expectEmit(true, false, false, true, address(treasury));
        emit IArabixTreasury.Deposited(alice, 1 ether);

        vm.prank(alice);
        treasury.deposit{value: 1 ether}();

        assertEq(treasury.balance(), 1 ether);
    }

    function testPlainTransferIsRecorded() public {
        vm.prank(alice);
        (bool ok,) = address(treasury).call{value: 0.5 ether}("");
        assertTrue(ok);
        assertEq(treasury.balance(), 0.5 ether);
    }

    function testWithdrawMovesExactAmount() public {
        vm.prank(alice);
        treasury.deposit{value: 2 ether}();

        address recipient = makeAddr("recipient");
        treasury.withdraw(recipient, 1.5 ether);

        assertEq(recipient.balance, 1.5 ether);
        assertEq(treasury.balance(), 0.5 ether);
    }

    function testWithdrawAllEmptiesBalance() public {
        vm.prank(alice);
        treasury.deposit{value: 2 ether}();

        address recipient = makeAddr("recipient");
        treasury.withdrawAll(recipient);

        assertEq(recipient.balance, 2 ether);
        assertEq(treasury.balance(), 0);
    }

    function testUnauthorizedWithdrawalReverts() public {
        vm.prank(alice);
        treasury.deposit{value: 1 ether}();

        vm.prank(bob);
        vm.expectRevert();
        treasury.withdraw(bob, 1 ether);

        vm.prank(bob);
        vm.expectRevert();
        treasury.withdrawAll(bob);

        assertEq(treasury.balance(), 1 ether);
    }

    function testWithdrawRejectsZeroAddress() public {
        vm.prank(alice);
        treasury.deposit{value: 1 ether}();

        vm.expectRevert(ArabixTreasury.ZeroAddress.selector);
        treasury.withdraw(address(0), 1 ether);
    }

    function testWithdrawRejectsZeroAmount() public {
        vm.expectRevert(ArabixTreasury.ZeroAmount.selector);
        treasury.withdraw(alice, 0);
    }

    function testWithdrawRejectsMoreThanBalance() public {
        vm.prank(alice);
        treasury.deposit{value: 1 ether}();

        vm.expectRevert(abi.encodeWithSelector(ArabixTreasury.InsufficientBalance.selector, 2 ether, 1 ether));
        treasury.withdraw(alice, 2 ether);
    }

    function testWithdrawToRevertingRecipientReverts() public {
        vm.prank(alice);
        treasury.deposit{value: 1 ether}();

        RejectingRecipient recipient = new RejectingRecipient();
        vm.expectRevert(abi.encodeWithSelector(ArabixTreasury.TransferFailed.selector, address(recipient), 1 ether));
        treasury.withdraw(address(recipient), 1 ether);
    }

    function testWithdrawAllWithEmptyBalanceReverts() public {
        vm.expectRevert(ArabixTreasury.ZeroAmount.selector);
        treasury.withdrawAll(alice);
    }

    function testFuzzWithdrawNeverExceedsBalance(uint256 deposit, uint256 requested) public {
        deposit = bound(deposit, 1, 5 ether);
        requested = bound(requested, 1, 5 ether);

        vm.prank(alice);
        treasury.deposit{value: deposit}();

        address recipient = makeAddr("recipient");
        if (requested > deposit) {
            vm.expectRevert();
            treasury.withdraw(recipient, requested);
            assertEq(treasury.balance(), deposit);
        } else {
            treasury.withdraw(recipient, requested);
            assertEq(recipient.balance, requested);
            assertEq(treasury.balance(), deposit - requested);
        }
    }
}

contract RejectingRecipient {
    receive() external payable {
        revert("no ether");
    }
}
