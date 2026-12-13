// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArabixTokenTreasury} from "../src/ArabixTokenTreasury.sol";
import {FeeOnTransferToken} from "./mocks/FeeOnTransferToken.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";

/// @notice The ERC-20 treasury: collector-only deposits, measured amounts, bounded withdrawals.
contract ArabixTokenTreasuryTest is Test {
    ArabixTokenTreasury internal treasury;
    MockUSDC internal usdc;
    FeeOnTransferToken internal feeToken;

    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    address internal collector = address(0xC011EC);

    function setUp() public {
        treasury = new ArabixTokenTreasury(address(this));
        usdc = new MockUSDC();
        feeToken = new FeeOnTransferToken();

        treasury.setTokenAllowed(address(usdc), true);
        treasury.setCollector(collector, true);

        usdc.mint(alice, 1_000_000000);
        feeToken.mint(alice, 1_000_000000);
    }

    function _deposit(address token, address from, uint256 amount) internal {
        vm.prank(from);
        MockUSDC(token).approve(address(treasury), amount);
        vm.prank(collector);
        treasury.depositToken(token, from, amount);
    }

    function testDepositCreditsExactlyWhatArrived() public {
        _deposit(address(usdc), alice, 30_000000);

        assertEq(treasury.balanceOf(address(usdc)), 30_000000, "accounted");
        assertEq(treasury.heldBalance(address(usdc)), 30_000000, "held");
        assertEq(usdc.balanceOf(address(treasury)), 30_000000);
        assertEq(usdc.balanceOf(alice), 1_000_000000 - 30_000000);
    }

    function testOnlyCollectorsCanDeposit() public {
        vm.prank(alice);
        usdc.approve(address(treasury), 1_000000);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixTokenTreasury.NotCollector.selector, alice));
        treasury.depositToken(address(usdc), alice, 1_000000);
    }

    function testRefusesAnUnlistedToken() public {
        vm.prank(collector);
        vm.expectRevert(abi.encodeWithSelector(ArabixTokenTreasury.TokenNotAccepted.selector, address(feeToken)));
        treasury.depositToken(address(feeToken), alice, 1_000000);
    }

    function testRefusesZeroAmount() public {
        vm.prank(collector);
        vm.expectRevert(ArabixTokenTreasury.ZeroAmount.selector);
        treasury.depositToken(address(usdc), alice, 0);
    }

    function testRefusesATokenThatDeliversLessThanDeclared() public {
        treasury.setTokenAllowed(address(feeToken), true);

        vm.prank(alice);
        feeToken.approve(address(treasury), 100_000000);

        vm.prank(collector);
        vm.expectRevert(abi.encodeWithSelector(ArabixTokenTreasury.TransferMismatch.selector, 100_000000, 99_000000));
        treasury.depositToken(address(feeToken), alice, 100_000000);

        assertEq(treasury.balanceOf(address(feeToken)), 0, "nothing credited");
    }

    function testWithdrawalNeedsTheOwnerOrTheTreasurerRoleAndIsBoundedByAccounting() public {
        _deposit(address(usdc), alice, 30_000000);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixTokenTreasury.NotTreasurer.selector, alice));
        treasury.withdrawToken(address(usdc), alice, 1_000000);

        vm.expectRevert(
            abi.encodeWithSelector(
                ArabixTokenTreasury.InsufficientBalance.selector, address(usdc), 31_000000, 30_000000
            )
        );
        treasury.withdrawToken(address(usdc), bob, 31_000000);

        treasury.withdrawToken(address(usdc), bob, 30_000000);
        assertEq(usdc.balanceOf(bob), 30_000000);
        assertEq(treasury.balanceOf(address(usdc)), 0);
    }

    function testWithdrawCannotReachAPlainTransfer() public {
        _deposit(address(usdc), alice, 30_000000);

        // A direct transfer is not a deposit: it is not credited and cannot be withdrawn.
        vm.prank(alice);
        usdc.transfer(address(treasury), 5_000000);

        assertEq(treasury.balanceOf(address(usdc)), 30_000000, "accounting unchanged");
        assertEq(treasury.heldBalance(address(usdc)), 35_000000, "held includes the transfer");

        vm.expectRevert(
            abi.encodeWithSelector(
                ArabixTokenTreasury.InsufficientBalance.selector, address(usdc), 31_000000, 30_000000
            )
        );
        treasury.withdrawToken(address(usdc), bob, 31_000000);
    }

    function testSweepMovesOnlyTheUnexplainedExcess() public {
        _deposit(address(usdc), alice, 30_000000);

        vm.prank(alice);
        usdc.transfer(address(treasury), 5_000000);

        uint256 swept = treasury.sweep(address(usdc), bob);
        assertEq(swept, 5_000000);
        assertEq(usdc.balanceOf(bob), 5_000000);
        assertEq(treasury.balanceOf(address(usdc)), 30_000000, "accounted funds untouched");
        assertEq(treasury.heldBalance(address(usdc)), 30_000000);

        vm.expectRevert(ArabixTokenTreasury.ZeroAmount.selector);
        treasury.sweep(address(usdc), bob);
    }

    function testAccountingAddsUpOverManyDeposits() public {
        _deposit(address(usdc), alice, 30_000000);
        _deposit(address(usdc), alice, 5_000000);
        _deposit(address(usdc), alice, 1_000000);

        assertEq(treasury.balanceOf(address(usdc)), 36_000000);
        assertEq(treasury.heldBalance(address(usdc)), 36_000000);
    }

    function testAllowlistAndCollectorAreOwnerOnly() public {
        vm.startPrank(alice);

        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("OwnableUnauthorizedAccount(address)")), alice));
        treasury.setTokenAllowed(address(feeToken), true);

        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("OwnableUnauthorizedAccount(address)")), alice));
        treasury.setCollector(alice, true);

        vm.stopPrank();
    }

    function testRefusingATokenStopsNewDeposits() public {
        treasury.setTokenAllowed(address(usdc), false);

        vm.prank(alice);
        usdc.approve(address(treasury), 1_000000);

        vm.prank(collector);
        vm.expectRevert(abi.encodeWithSelector(ArabixTokenTreasury.TokenNotAccepted.selector, address(usdc)));
        treasury.depositToken(address(usdc), alice, 1_000000);
    }
}
