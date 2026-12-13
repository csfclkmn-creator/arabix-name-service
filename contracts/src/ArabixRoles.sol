// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {IArabixRoles} from "./interfaces/IArabixRoles.sol";

/// @title Arabix roles
/// @notice The single record of who holds the delegated administrative roles: an operator who
///         may change operational configuration, and a treasurer who may move fee balances.
/// @dev This contract holds no funds, no names and no callbacks. It answers two questions and
///      records who answered them, which is what makes the separation checkable from outside:
///      any contract that honours a role reads it here, and the dashboard can enumerate the
///      holders instead of trusting a list kept somewhere else.
///
///      Membership is owner-gated. In production the owner is a `TimelockController` whose
///      proposer is a multisig, so every grant and revocation is delayed and visible before it
///      takes effect. The role set is deliberately small (at most `MAX_ROLE_HOLDERS` per role)
///      so enumeration stays cheap and the dashboard can show the whole list.
///
///      An account can hold both roles, but no single role ever implies the other: an operator
///      cannot withdraw fees, and a treasurer cannot change configuration.
contract ArabixRoles is Ownable2Step, IArabixRoles {
    struct Roles {
        bool operator;
        bool treasurer;
    }

    /// @notice Upper bound on holders per role. Bounds enumeration cost for the contracts and
    ///         the dashboard that read this list.
    uint256 public constant MAX_ROLE_HOLDERS = 32;

    mapping(address account => Roles) private _roles;

    address[] private _operators;
    address[] private _treasurers;

    /// @dev 1-based positions in the arrays above; 0 means "not a holder".
    mapping(address account => uint256) private _operatorIndex;
    mapping(address account => uint256) private _treasurerIndex;

    error ZeroAddress();
    error AlreadyOperator(address account);
    error NotOperatorHolder(address account);
    error AlreadyTreasurer(address account);
    error NotTreasurerHolder(address account);
    error TooManyHolders(uint256 limit);

    event OperatorGranted(address indexed account, address indexed grantedBy);
    event OperatorRevoked(address indexed account, address indexed revokedBy);
    event TreasurerGranted(address indexed account, address indexed grantedBy);
    event TreasurerRevoked(address indexed account, address indexed revokedBy);

    constructor(address initialOwner) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
    }

    // ---------------------------------------------------------------------
    // Role management (owner only)
    // ---------------------------------------------------------------------

    /// @notice Give an account the operational role.
    function grantOperator(address account) external onlyOwner {
        if (account == address(0)) revert ZeroAddress();
        if (_roles[account].operator) revert AlreadyOperator(account);
        if (_operators.length >= MAX_ROLE_HOLDERS) revert TooManyHolders(MAX_ROLE_HOLDERS);

        _roles[account].operator = true;
        _operators.push(account);
        _operatorIndex[account] = _operators.length;

        emit OperatorGranted(account, msg.sender);
    }

    /// @notice Remove the operational role from an account.
    function revokeOperator(address account) external onlyOwner {
        if (!_roles[account].operator) revert NotOperatorHolder(account);

        _roles[account].operator = false;
        _removeAt(_operators, _operatorIndex, _operatorIndex[account]);
        delete _operatorIndex[account];

        emit OperatorRevoked(account, msg.sender);
    }

    /// @notice Give an account the treasury role.
    function grantTreasurer(address account) external onlyOwner {
        if (account == address(0)) revert ZeroAddress();
        if (_roles[account].treasurer) revert AlreadyTreasurer(account);
        if (_treasurers.length >= MAX_ROLE_HOLDERS) revert TooManyHolders(MAX_ROLE_HOLDERS);

        _roles[account].treasurer = true;
        _treasurers.push(account);
        _treasurerIndex[account] = _treasurers.length;

        emit TreasurerGranted(account, msg.sender);
    }

    /// @notice Remove the treasury role from an account.
    function revokeTreasurer(address account) external onlyOwner {
        if (!_roles[account].treasurer) revert NotTreasurerHolder(account);

        _roles[account].treasurer = false;
        _removeAt(_treasurers, _treasurerIndex, _treasurerIndex[account]);
        delete _treasurerIndex[account];

        emit TreasurerRevoked(account, msg.sender);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRoles
    function isOperator(address account) external view returns (bool) {
        return _roles[account].operator;
    }

    /// @inheritdoc IArabixRoles
    function isTreasurer(address account) external view returns (bool) {
        return _roles[account].treasurer;
    }

    /// @notice Both answers at once, for one round trip.
    function rolesOf(address account) external view returns (bool operator_, bool treasurer_) {
        Roles memory held = _roles[account];
        return (held.operator, held.treasurer);
    }

    /// @notice Every current operator, in grant order.
    function operators() external view returns (address[] memory) {
        return _operators;
    }

    /// @notice Every current treasurer, in grant order.
    function treasurers() external view returns (address[] memory) {
        return _treasurers;
    }

    function operatorCount() external view returns (uint256) {
        return _operators.length;
    }

    function treasurerCount() external view returns (uint256) {
        return _treasurers.length;
    }

    function operatorAt(uint256 index) external view returns (address) {
        return _operators[index];
    }

    function treasurerAt(uint256 index) external view returns (address) {
        return _treasurers[index];
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    /// @dev Swap-and-pop removal: order is presentation only, and the position map keeps it
    ///      consistent, so a revocation never shifts another holder's index.
    function _removeAt(address[] storage list, mapping(address account => uint256) storage index, uint256 position)
        private
    {
        uint256 last = list.length;
        if (position != last) {
            address moved = list[last - 1];
            list[position - 1] = moved;
            index[moved] = position;
        }
        list.pop();
    }
}
