// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix token treasury surface
/// @notice Custody and accounting for ERC-20 fees (USDC registration fees, marketplace fees).
/// @dev Deposits are pull-based and restricted to registered collectors (the registrar and the
///      marketplace). Every deposit measures the balance change, so a token that takes a cut in
///      transit cannot make the accounting claim more than the treasury actually holds.
interface IArabixTokenTreasury {
    event TokenDeposited(address indexed token, address indexed from, uint256 amount);
    event TokenWithdrawn(address indexed token, address indexed to, uint256 amount);
    event Swept(address indexed token, address indexed to, uint256 amount);
    event TokenAllowedChanged(address indexed token, bool allowed);
    event CollectorChanged(address indexed collector, bool allowed);
    event RolesChanged(address indexed previousRoles, address indexed newRoles);

    function depositToken(address token, address from, uint256 amount) external;
    function withdrawToken(address token, address to, uint256 amount) external;
    function balanceOf(address token) external view returns (uint256);
    function isTokenAllowed(address token) external view returns (bool);
    function isCollector(address account) external view returns (bool);
}
