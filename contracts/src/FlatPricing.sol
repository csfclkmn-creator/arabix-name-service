// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IArabixPricing} from "./interfaces/IArabixPricing.sol";
import {NameUtils} from "./libraries/NameUtils.sol";

/// @title Flat length-tiered pricing
/// @notice Skeleton pricing policy: shorter labels cost more per year.
/// @dev Deliberately immutable and ownerless. A real deployment should move pricing to a
///      governed contract with published change history (see docs/roadmap.md, phase 3).
contract FlatPricing is IArabixPricing {
    uint256 public constant PRICE_3_CHARS = 0.05 ether;
    uint256 public constant PRICE_4_CHARS = 0.01 ether;
    uint256 public constant PRICE_5_PLUS_CHARS = 0.002 ether;

    /// @inheritdoc IArabixPricing
    function price(string calldata normalizedLabel, uint64 termYears) external pure returns (uint256 amount) {
        require(termYears > 0, "years=0");
        NameUtils.normalize(normalizedLabel); // reverts on a non-canonical label
        uint256 length = bytes(normalizedLabel).length;
        uint256 perYear = length == 3 ? PRICE_3_CHARS : length == 4 ? PRICE_4_CHARS : PRICE_5_PLUS_CHARS;
        amount = perYear * termYears;
    }
}
