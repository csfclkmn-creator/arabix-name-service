// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Arabix treasury surface
/// @notice Custody of registration and renewal fees, and the only path that pays them out.
/// @dev Deposits are open (anyone may send fees); withdrawals are owner-gated.
interface IArabixTreasury {
    event Deposited(address indexed from, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);
    event RolesChanged(address indexed previousRoles, address indexed newRoles);

    function deposit() external payable;
    function withdraw(address to, uint256 amount) external;
    function balance() external view returns (uint256);
}
