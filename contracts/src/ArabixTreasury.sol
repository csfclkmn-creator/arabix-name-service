// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IArabixRoles} from "./interfaces/IArabixRoles.sol";
import {IArabixTreasury} from "./interfaces/IArabixTreasury.sol";

/// @title Arabix treasury
/// @notice Holds registration and renewal fees in the chain's native currency.
/// @dev The treasury has no logic beyond custody: no pricing, no lifecycle, no callbacks into
///      the registry or the registrar. Withdrawals are owner-gated and reentrancy-guarded.
///      In production the owner must be a multisig or a timelock, because it can move the
///      entire balance.
contract ArabixTreasury is Ownable2Step, ReentrancyGuard, IArabixTreasury {
    error ZeroAddress();
    error ZeroAmount();
    error InsufficientBalance(uint256 requested, uint256 available);
    error TransferFailed(address to, uint256 amount);

    /// @notice Delegated treasury role set, or zero when no delegation is configured.
    /// @dev Only withdrawals consult it. Deposits stay open, and the owner keeps the same power,
    ///      so the role adds callers without changing what a withdrawal can do.
    IArabixRoles public roles;

    error NotTreasurer(address caller);

    constructor(address initialOwner) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
    }

    /// @notice Point the treasury at the role set that may withdraw.
    function setRoles(IArabixRoles newRoles) external onlyOwner {
        emit RolesChanged(address(roles), address(newRoles));
        roles = newRoles;
    }

    /// @notice Accept a plain transfer of fees and record it.
    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    /// @inheritdoc IArabixTreasury
    function deposit() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    /// @inheritdoc IArabixTreasury
    /// @dev Checks-effects-interactions: the balance check happens before the call and the
    ///      contract holds no mutable accounting that a reentrant call could double-spend.
    function withdraw(address to, uint256 amount) external onlyOwnerOrTreasurer nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();

        uint256 available = address(this).balance;
        if (amount > available) revert InsufficientBalance(amount, available);

        emit Withdrawn(to, amount);

        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed(to, amount);
    }

    /// @notice Withdraw the whole balance to one address.
    function withdrawAll(address to) external onlyOwnerOrTreasurer nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = address(this).balance;
        if (amount == 0) revert ZeroAmount();

        emit Withdrawn(to, amount);

        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed(to, amount);
    }

    /// @inheritdoc IArabixTreasury
    function balance() external view returns (uint256) {
        return address(this).balance;
    }

    /// @dev The owner always keeps the power; the treasury role only adds callers.
    modifier onlyOwnerOrTreasurer() {
        if (!_isOwnerOrTreasurer(msg.sender)) revert NotTreasurer(msg.sender);
        _;
    }

    function _isOwnerOrTreasurer(address account) private view returns (bool) {
        if (account == owner()) return true;
        address roleSet = address(roles);
        return roleSet != address(0) && IArabixRoles(roleSet).isTreasurer(account);
    }
}
