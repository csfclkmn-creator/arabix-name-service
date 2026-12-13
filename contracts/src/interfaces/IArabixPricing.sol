// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix pricing policy
/// @notice Annual price of a label, in the chain's native currency (ETH on Base).
/// @dev Prices are quoted per year; the registry multiplies by the number of years.
interface IArabixPricing {
    /// @param normalizedLabel Label after NameUtils.normalize (lowercase ASCII).
    /// @param termYears Number of years being paid for.
    /// @return amount Total price in wei.
    function price(string calldata normalizedLabel, uint64 termYears) external view returns (uint256 amount);
}
