// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix registrar surface
/// @notice The user-facing entry point: quote, collect payment, and drive the registry.
/// @dev The registrar is the only address the registry accepts lifecycle writes from. It never
///      holds funds beyond the current transaction: every fee is forwarded to the treasury and
///      every overpayment is refunded before the call returns.
interface IArabixRegistrar {
    event PaymentCollected(uint256 indexed tokenId, address indexed payer, uint256 fee, uint256 refund);
    event PriceOracleChanged(address indexed previousOracle, address indexed newOracle);
    event TreasuryChanged(address indexed previousTreasury, address indexed newTreasury);
    event RegistryChanged(address indexed previousRegistry, address indexed newRegistry);

    function register(string calldata label, address owner, address resolver, uint64 termYears)
        external
        payable
        returns (uint256 tokenId);
    function renew(string calldata label, uint64 termYears) external payable returns (uint64 expiry);
    function priceOf(string calldata label, uint64 termYears) external view returns (uint256 amount);
}
