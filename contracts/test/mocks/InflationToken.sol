// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test-only token that credits the recipient more than it debits the sender.
/// @dev A token whose balance change does not match the declared amount must be refused by the
///      treasury's measured deposit, otherwise the books credit less than the contract holds and
///      a later sweep could take real fees.
contract InflationToken is ERC20 {
    constructor() ERC20("Inflation Token", "INF") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (from != address(0) && to != address(0)) {
            _mint(to, value / 100); // 1% extra, minted on every transfer
        }
    }
}
