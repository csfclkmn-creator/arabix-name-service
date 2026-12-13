// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {NameUtils} from "../src/libraries/NameUtils.sol";
import {NameUtilsHarness} from "./NameUtilsHarness.sol";

contract NameUtilsTest is Test {
    NameUtilsHarness internal names;

    function setUp() public {
        names = new NameUtilsHarness();
    }

    function testNormalizeLowercases() public pure {
        (string memory normalized, bytes32 labelhash) = NameUtils.normalize("Doctor");
        assertEq(normalized, "doctor");
        assertEq(labelhash, keccak256(bytes("doctor")));
    }

    function testNormalizeRejectsTooShort() public {
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelLength.selector, 2));
        names.normalize("ab");
    }

    function testNormalizeRejectsTooLong() public {
        bytes memory long = new bytes(64);
        for (uint256 i = 0; i < 64; i++) {
            long[i] = "a";
        }
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelLength.selector, 64));
        names.normalize(string(long));
    }

    function testNormalizeRejectsUnderscore() public {
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelCharacter.selector, uint8(0x5F)));
        names.normalize("do_ctor");
    }

    function testNormalizeRejectsNonAscii() public {
        // Arabic script is out of scope: first byte of "طبيب".
        vm.expectRevert(abi.encodeWithSelector(NameUtils.InvalidLabelCharacter.selector, uint8(0xD8)));
        names.normalize(unicode"طبيب");
    }

    function testNormalizeRejectsEmptyLabel() public {
        vm.expectRevert(NameUtils.EmptyLabel.selector);
        names.normalize("");
    }

    function testNormalizeRejectsLeadingAndTrailingHyphen() public {
        vm.expectRevert(NameUtils.HyphenAtEdge.selector);
        names.normalize("-doctor");
        vm.expectRevert(NameUtils.HyphenAtEdge.selector);
        names.normalize("doctor-");
    }

    function testNormalizeAcceptsInternalHyphenAndDigits() public {
        (string memory normalized,) = NameUtils.normalize("Med-Route24");
        assertEq(normalized, "med-route24");
    }

    function testFuzzNormalizeIsIdempotent(uint256 seed) public pure {
        bytes memory alphabet = "abcdefghijklmnopqrstuvwxyz0123456789-";
        uint256 length = 3 + (seed % 20);
        bytes memory raw = new bytes(length);
        for (uint256 i = 0; i < length; i++) {
            uint256 index = uint256(keccak256(abi.encode(seed, i))) % alphabet.length;
            raw[i] = alphabet[index];
        }
        if (raw[0] == 0x2D) raw[0] = "a";
        if (raw[length - 1] == 0x2D) raw[length - 1] = "a";

        (string memory once,) = NameUtils.normalize(string(raw));
        (string memory twice,) = NameUtils.normalize(once);
        assertEq(once, twice);
    }
}
