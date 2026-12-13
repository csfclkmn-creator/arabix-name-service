// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {NameUtils} from "../src/libraries/NameUtils.sol";

/// @notice Thin external wrapper so tests can assert reverts from the internal library.
contract NameUtilsHarness {
    function normalize(string calldata label) external pure returns (string memory, bytes32) {
        return NameUtils.normalize(label);
    }
}
