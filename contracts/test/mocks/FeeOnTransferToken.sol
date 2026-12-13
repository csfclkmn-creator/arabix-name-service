// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test-only token that keeps a cut of every transfer.
/// @dev Used to prove the treasury and the marketplace reject a token whose delivered amount is
///      smaller than the declared amount, instead of crediting money that never arrived.
contract FeeOnTransferToken is ERC20 {
    address public constant SINK = address(0xFEE);

    constructor() ERC20("Fee Token", "FEE") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && value > 1) {
            uint256 fee = value / 100; // 1%
            super._update(from, SINK, fee);
            super._update(from, to, value - fee);
            return;
        }
        super._update(from, to, value);
    }
}
