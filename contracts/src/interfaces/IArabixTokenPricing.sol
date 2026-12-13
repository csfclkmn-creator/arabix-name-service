// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix token pricing policy
/// @notice Annual price of a label in the base units of a payment token (USDC on Base: 6 decimals).
/// @dev The scale is explicit: `decimals` is the number of base units in one whole token, and
///      every amount this contract returns is expressed in those units. Nothing here reads the
///      token itself, so a quote can be produced without an RPC call to the token contract, and a
///      deployment must configure the scale to match the token it collects.
interface IArabixTokenPricing {
    /// @return The base-unit scale of the amounts this policy quotes (6 for USDC).
    function decimals() external view returns (uint8);

    /// @param normalizedLabel Label after NameUtils.normalize (lowercase ASCII).
    /// @param termYears Number of years being paid for.
    /// @return amount Total price in token base units.
    function price(string calldata normalizedLabel, uint64 termYears) external view returns (uint256 amount);
}
