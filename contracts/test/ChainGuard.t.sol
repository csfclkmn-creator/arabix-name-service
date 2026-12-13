// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ChainGuard} from "../src/libraries/ChainGuard.sol";

/// @dev An external call frame, so the library's revert happens at a lower depth and
///      `vm.expectRevert` can observe it.
contract GuardHarness {
    function check(uint256 expected, uint256 actual) external pure {
        ChainGuard.requireChain(expected, actual);
    }
}

/// @notice The deployment guard: a testnet run must not be able to reach a production chain.
contract ChainGuardTest is Test {
    GuardHarness private harness = new GuardHarness();

    function test_acceptsBaseSepolia() public {
        harness.check(84532, 84532);
    }

    function test_acceptsLocalChainWhenDeclared() public {
        harness.check(31337, 31337);
    }

    function test_rejectsBaseMainnetEvenWhenDeclared() public {
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.ProductionChain.selector, uint256(8453)));
        harness.check(8453, 8453);
    }

    function test_rejectsEthereumMainnetEvenWhenDeclared() public {
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.ProductionChain.selector, uint256(1)));
        harness.check(1, 1);
    }

    function test_rejectsAnUndeclaredChain() public {
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.WrongChain.selector, uint256(84532), uint256(11155111)));
        harness.check(84532, 11155111);
    }

    function testFuzz_rejectsEveryNonExpectedChain(uint256 actual) public {
        actual = bound(actual, 2, type(uint64).max);
        vm.assume(actual != 84532 && actual != 8453 && actual != 1);
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.WrongChain.selector, uint256(84532), actual));
        harness.check(84532, actual);
    }
}
