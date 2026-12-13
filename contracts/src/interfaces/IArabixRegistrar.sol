// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix registrar surface
/// @notice The user-facing entry point: quote, collect payment, and drive the registry.
/// @dev The registrar is the only address the registry accepts lifecycle writes from. It never
///      holds funds beyond the current transaction: every fee is forwarded to the treasury and
///      every overpayment is refunded before the call returns.
interface IArabixRegistrar {
    event PaymentCollected(uint256 indexed tokenId, address indexed payer, uint256 fee, uint256 refund);
    event TokenPaymentCollected(uint256 indexed tokenId, address indexed payer, address indexed token, uint256 fee);
    event TokenRailChanged(
        address indexed previousToken, address indexed newToken, address priceOracle, address treasury
    );
    event PriceOracleChanged(address indexed previousOracle, address indexed newOracle);
    event TreasuryChanged(address indexed previousTreasury, address indexed newTreasury);
    event RegistryChanged(address indexed previousRegistry, address indexed newRegistry);

    function register(string calldata label, address owner, address resolver, uint64 termYears)
        external
        payable
        returns (uint256 tokenId);
    function renew(string calldata label, uint64 termYears) external payable returns (uint64 expiry);
    function priceOf(string calldata label, uint64 termYears) external view returns (uint256 amount);

    /// @notice ERC-20 rail: pay the annual fee in the configured token instead of the chain's
    ///         native currency. `maxAmount` caps what the caller is willing to pay.
    function registerWithToken(
        string calldata label,
        address owner,
        address resolver,
        uint64 termYears,
        uint256 maxAmount
    ) external returns (uint256 tokenId);
    function renewWithToken(string calldata label, uint64 termYears, uint256 maxAmount) external returns (uint64 expiry);
    function tokenPriceOf(string calldata label, uint64 termYears) external view returns (address token, uint256 amount);
}
