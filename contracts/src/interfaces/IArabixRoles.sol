// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice The two delegated administrative roles, asked of `ArabixRoles` by the contracts that
///         honour them.
/// @dev The roles are deliberately narrow and separate:
///
///      - operator: change operational configuration that cannot move funds or names (grace
///        period, minimum label length, price schedules, marketplace fee within its cap).
///      - treasurer: move fee balances out of the two treasuries.
///
///      Neither role can mint, burn, transfer or seize a name, change who may mint, or change a
///      money destination. Those stay owner-gated, which in production is a timelock behind a
///      multisig. An address holding neither role has no administrative power at all.
interface IArabixRoles {
    /// @notice True when the account may make operational configuration changes.
    function isOperator(address account) external view returns (bool);

    /// @notice True when the account may withdraw accumulated fees.
    function isTreasurer(address account) external view returns (bool);
}
