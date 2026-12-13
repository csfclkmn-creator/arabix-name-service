// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test-only token whose transfer path always reverts, like a paused or blacklisting
///         token whose holder has been blocked.
contract RevertingToken is ERC20 {
    error TransfersPaused();

    constructor() ERC20("Reverting Token", "RVT") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function transferFrom(address, address, uint256) public pure override returns (bool) {
        revert TransfersPaused();
    }
}
