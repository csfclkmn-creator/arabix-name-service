// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {IArabixRoles} from "./interfaces/IArabixRoles.sol";

/// @title Arabix roles
/// @notice The single record of who may withdraw accumulated fees: the treasury role.
/// @dev This contract holds no funds, no names and no callbacks. It answers one question and
///      records who answered it, which is what makes the separation checkable from outside: the
///      two treasuries read it, and the admin panel enumerates the holders instead of trusting a
///      list kept somewhere else.
///
///      Membership is owner-gated. In production the owner is a `TimelockController` whose
///      proposer is a multisig, so every grant and revocation is delayed and visible before it
///      takes effect.
///
///      Why there is no operator role: an operator that could change prices, fees, the grace
///      window or the minimum label length in one transaction would bypass the timelock for
///      exactly the changes a timelock exists to slow down. Those setters are owner-gated instead,
///      so a policy change is always a scheduled, visible operation. The only delegated power in
///      the protocol is the one below, and it cannot touch configuration.
contract ArabixRoles is Ownable2Step, IArabixRoles {
    /// @notice Upper bound on holders. Bounds enumeration cost for the contracts and the
    ///         dashboard that read this list.
    uint256 public constant MAX_ROLE_HOLDERS = 32;

    mapping(address account => bool) private _treasurer;

    address[] private _treasurers;

    /// @dev 1-based position in the array above; 0 means "not a holder".
    mapping(address account => uint256) private _treasurerIndex;

    error ZeroAddress();
    error AlreadyTreasurer(address account);
    error NotTreasurerHolder(address account);
    error TooManyHolders(uint256 limit);

    event TreasurerGranted(address indexed account, address indexed grantedBy);
    event TreasurerRevoked(address indexed account, address indexed revokedBy);

    constructor(address initialOwner) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
    }

    // ---------------------------------------------------------------------
    // Role management (owner only)
    // ---------------------------------------------------------------------

    /// @notice Give an account the treasury role.
    function grantTreasurer(address account) external onlyOwner {
        if (account == address(0)) revert ZeroAddress();
        if (_treasurer[account]) revert AlreadyTreasurer(account);
        if (_treasurers.length >= MAX_ROLE_HOLDERS) revert TooManyHolders(MAX_ROLE_HOLDERS);

        _treasurer[account] = true;
        _treasurers.push(account);
        _treasurerIndex[account] = _treasurers.length;

        emit TreasurerGranted(account, msg.sender);
    }

    /// @notice Remove the treasury role from an account.
    function revokeTreasurer(address account) external onlyOwner {
        if (!_treasurer[account]) revert NotTreasurerHolder(account);

        _treasurer[account] = false;
        uint256 position = _treasurerIndex[account];
        uint256 last = _treasurers.length;
        if (position != last) {
            address moved = _treasurers[last - 1];
            _treasurers[position - 1] = moved;
            _treasurerIndex[moved] = position;
        }
        _treasurers.pop();
        delete _treasurerIndex[account];

        emit TreasurerRevoked(account, msg.sender);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRoles
    function isTreasurer(address account) external view returns (bool) {
        return _treasurer[account];
    }

    /// @notice Every current treasurer, in grant order.
    function treasurers() external view returns (address[] memory) {
        return _treasurers;
    }

    function treasurerCount() external view returns (uint256) {
        return _treasurers.length;
    }

    function treasurerAt(uint256 index) external view returns (address) {
        return _treasurers[index];
    }
}
