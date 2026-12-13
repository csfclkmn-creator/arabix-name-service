// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @title Deployment checks
/// @notice Pre-flight assertions for a deployment, shared by the deployment and verification
///         scripts.
/// @dev Every check here fails closed and names the value it saw, because the two mistakes that
///      matter at deployment time are silent: wiring a token whose decimals differ from the price
///      oracle's scale (a 1e12 pricing error that still "works"), and pointing a contract at an
///      address with no code (which reverts only when a user tries to pay).
library DeploymentChecks {
    error NotAContract(string what, address target);
    error WrongDecimals(string what, uint8 expected, uint8 actual);
    error WrongValue(string what, address expected, address actual);
    error ValueOutOfRange(string what, uint256 value, uint256 maximum);

    /// @notice Reverts when `target` has no code, so a typo cannot become a dead deployment.
    function requireContract(string memory what, address target) internal view {
        if (target == address(0) || target.code.length == 0) revert NotAContract(what, target);
    }

    /// @notice Reverts when the token's decimals differ from the price oracle's scale.
    /// @dev USDC on Base has 6 decimals. An oracle configured for 6 and a token with 18 would
    ///      quote 30_000000 base units, which is 0.00000000003 tokens: the name is sold for
    ///      almost nothing. This check is the only place that mismatch is caught before a user
    ///      pays it.
    function requireDecimals(string memory what, address token, uint8 expected) internal view {
        requireContract(what, token);
        uint8 actual = IERC20Metadata(token).decimals();
        if (actual != expected) revert WrongDecimals(what, expected, actual);
    }

    /// @notice Reverts when two addresses that must match do not.
    function requireSame(string memory what, address expected, address actual) internal pure {
        if (expected != actual) revert WrongValue(what, expected, actual);
    }

    /// @notice Reverts when a bounded setting is outside its documented range.
    function requireAtMost(string memory what, uint256 value, uint256 maximum) internal pure {
        if (value > maximum) revert ValueOutOfRange(what, value, maximum);
    }
}
