// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {IArabixTreasury} from "../src/interfaces/IArabixTreasury.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

/// @notice Defensive checks on the reentrancy-sensitive paths: the excess refund, the treasury
///         withdrawal, and a compromised treasury calling back into the registrar. No exploit is
///         constructed here: each case asserts that the guard holds and state is unchanged.
contract ReentrancyTest is ArabixTestBase {
    function testRefundRecipientCannotReenterRegistration() public {
        ReentrantBuyer buyer = new ReentrantBuyer(registrar, "doctor");
        vm.deal(address(buyer), 10 ether);

        vm.expectRevert(
            abi.encodeWithSelector(ArabixRegistrar.RefundFailed.selector, address(buyer), 1 ether - FEE_5PLUS)
        );
        buyer.buy(1 ether);

        assertTrue(registry.available("doctor"), "the whole registration rolled back");
        assertEq(treasury.balance(), 0);
    }

    function testOrdinaryContractBuyerRegistersAndIsRefunded() public {
        PlainBuyer buyer = new PlainBuyer(registrar);

        buyer.buy{value: 1 ether}("doctor");

        assertEq(nft.ownerOf(_id("doctor")), address(buyer));
        assertEq(address(buyer).balance, 1 ether - FEE_5PLUS, "excess refunded to the buyer");
        assertEq(treasury.balance(), FEE_5PLUS);
    }

    function testRefundToARejectingContractFailsTheWholeRegistration() public {
        RejectingBuyer buyer = new RejectingBuyer(registrar);
        vm.deal(address(buyer), 10 ether);

        vm.expectRevert(
            abi.encodeWithSelector(ArabixRegistrar.RefundFailed.selector, address(buyer), 1 ether - FEE_5PLUS)
        );
        buyer.buy{value: 1 ether}("doctor");

        assertTrue(registry.available("doctor"));
    }

    function testTreasuryWithdrawalRecipientCannotReenter() public {
        vm.prank(alice);
        treasury.deposit{value: 2 ether}();

        ReentrantWithdrawer attacker = new ReentrantWithdrawer(treasury);
        vm.expectRevert(abi.encodeWithSelector(ArabixTreasury.TransferFailed.selector, address(attacker), 1 ether));
        treasury.withdraw(address(attacker), 1 ether);

        assertEq(treasury.balance(), 2 ether, "balance untouched");
    }

    function testCompromisedTreasuryCannotReenterRegistration() public {
        ReentrantTreasury hostile = new ReentrantTreasury(registrar);
        registrar.setTreasury(IArabixTreasury(address(hostile)));

        vm.prank(alice);
        vm.expectRevert();
        registrar.register{value: FEE_5PLUS}("doctor", alice, address(resolver), 1);

        assertTrue(registry.available("doctor"));
    }

    function testExactPaymentSkipsTheRefundPath() public {
        PlainBuyer buyer = new PlainBuyer(registrar);

        buyer.buy{value: FEE_5PLUS}("doctor");

        assertEq(address(buyer).balance, 0, "exact payment leaves nothing behind");
    }
}

contract ReentrantBuyer {
    ArabixRegistrar private immutable registrar;
    string private label;
    bool private reentered;

    constructor(ArabixRegistrar registrar_, string memory label_) {
        registrar = registrar_;
        label = label_;
    }

    function buy(uint256 value) external {
        registrar.register{value: value}(label, address(this), address(0), 1);
    }

    receive() external payable {
        if (reentered) return;
        reentered = true;
        registrar.register{value: 1 ether}(label, address(this), address(0), 1);
    }
}

contract PlainBuyer {
    ArabixRegistrar private immutable registrar;

    constructor(ArabixRegistrar registrar_) {
        registrar = registrar_;
    }

    function buy(string calldata label) external payable {
        registrar.register{value: msg.value}(label, address(this), address(0), 1);
    }

    receive() external payable {}
}

contract RejectingBuyer {
    ArabixRegistrar private immutable registrar;

    constructor(ArabixRegistrar registrar_) {
        registrar = registrar_;
    }

    function buy(string calldata label) external payable {
        registrar.register{value: msg.value}(label, address(this), address(0), 1);
    }

    receive() external payable {
        revert("no refunds accepted");
    }
}

contract ReentrantWithdrawer {
    ArabixTreasury private immutable treasury;
    bool private reentered;

    constructor(ArabixTreasury treasury_) {
        treasury = treasury_;
    }

    receive() external payable {
        if (reentered) return;
        reentered = true;
        treasury.withdraw(address(this), 1);
    }
}

contract ReentrantTreasury is IArabixTreasury {
    ArabixRegistrar private immutable registrar;

    constructor(ArabixRegistrar registrar_) {
        registrar = registrar_;
    }

    function deposit() external payable {
        registrar.register{value: 0}("doctor", address(this), address(0), 1);
    }

    function withdraw(address, uint256) external {}

    function balance() external view returns (uint256) {
        return address(this).balance;
    }
}
