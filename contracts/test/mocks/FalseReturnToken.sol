// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test-only token that reports failure without reverting.
/// @dev The classic "returns false" token. `SafeERC20` must turn the false into a revert, so a
///      registration can never be recorded against a payment that did not happen.
contract FalseReturnToken is ERC20 {
    constructor() ERC20("False Return Token", "FRT") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function transferFrom(address, address, uint256) public pure override returns (bool) {
        return false;
    }
}
