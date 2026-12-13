// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test-only token that calls back into a target during `transferFrom`.
/// @dev Proves the marketplace and the registrar keep their reentrancy guards: the callback
///      cannot complete a second sale or a second registration inside the first one. The armed
///      call is a normal state-changing call, not a crafted exploit.
contract ReentrantToken is ERC20 {
    address public target;
    bytes public payload;
    bool public armed;
    bool public reentered;
    bytes public lastRevertData;

    constructor() ERC20("Reentrant Token", "REENT") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    /// @notice Arm the next `transferFrom` to call `target` with `payload`.
    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
        armed = true;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        bool ok = super.transferFrom(from, to, value);
        if (armed) {
            armed = false;
            // Record the outcome instead of bubbling the revert, so the test can assert on it
            // while the outer transaction still reverts on the treasury's accounting check.
            (bool success, bytes memory data) = target.call(payload);
            reentered = success;
            lastRevertData = data;
        }
        return ok;
    }
}
