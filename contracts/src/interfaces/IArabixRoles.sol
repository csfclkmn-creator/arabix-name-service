// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice The delegated treasury role, asked of `ArabixRoles` by the two treasuries.
/// @dev There is deliberately no operator role. Every policy setter in this protocol — the grace
///      window, the minimum label length, both price schedules, the marketplace fee — is
///      owner-gated, which in production means the timelock, which means a delay and a public
///      proposal before it can take effect. A delegated role that could change prices or fees in
///      one transaction would undo exactly that property.
///
///      The treasury role is the one exception, and it is narrow: it can move fee balances out,
///      bounded by what the treasury actually holds, and it cannot change any configuration.
interface IArabixRoles {
    /// @notice True when the account may withdraw accumulated fees.
    function isTreasurer(address account) external view returns (bool);
}
