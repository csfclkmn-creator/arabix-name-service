// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IArabixRoles} from "./interfaces/IArabixRoles.sol";
import {IArabixTokenTreasury} from "./interfaces/IArabixTokenTreasury.sol";

/// @title Arabix token treasury
/// @notice Custody and per-token accounting for ERC-20 fees: annual USDC registration and
///         renewal fees from the registrar, and marketplace fees from the marketplace.
/// @dev The native-currency treasury (`ArabixTreasury`) is unchanged and still holds ETH fees.
///      This contract is the ERC-20 side of the same idea, with three rules that keep the
///      accounting honest:
///
///      1. Only registered collectors can deposit, so an arbitrary caller cannot move a
///         third party's tokens here or inflate the books.
///      2. Every deposit measures the balance change. A token that takes a cut in transit (or a
///         rebasing token) reverts with `TransferMismatch` instead of crediting more than arrived.
///      3. Withdrawals are bounded by the accounted balance per token, and the only way to move
///         an unexplained transfer is `sweep`, which can never touch accounted funds.
contract ArabixTokenTreasury is Ownable2Step, ReentrancyGuard, IArabixTokenTreasury {
    using SafeERC20 for IERC20;

    /// @notice Tokens the treasury accepts (USDC on Base, plus anything the owner adds).
    mapping(address token => bool) public isTokenAllowed;

    /// @notice Contracts allowed to pull fees into the treasury (registrar, marketplace).
    mapping(address collector => bool) public isCollector;

    mapping(address token => uint256) private _accounted;

    error ZeroAddress();
    error ZeroAmount();
    error TokenNotAccepted(address token);
    error NotCollector(address caller);
    error TransferMismatch(uint256 declared, uint256 received);
    error InsufficientBalance(address token, uint256 requested, uint256 available);

    /// @notice Delegated treasury role set, or zero when no delegation is configured.
    /// @dev Only the two withdrawal paths consult it. Which tokens are accepted and which
    ///      contracts may deposit stay owner-gated: those decide the shape of the money coming
    ///      in, not how it leaves.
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

    // ---------------------------------------------------------------------
    // Owner configuration
    // ---------------------------------------------------------------------

    /// @notice Accept or refuse a token. Refusing a token stops new deposits of it.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        isTokenAllowed[token] = allowed;
        emit TokenAllowedChanged(token, allowed);
    }

    /// @notice Allow or disallow a contract to pull fees into the treasury.
    function setCollector(address collector, bool allowed) external onlyOwner {
        if (collector == address(0)) revert ZeroAddress();
        isCollector[collector] = allowed;
        emit CollectorChanged(collector, allowed);
    }

    // ---------------------------------------------------------------------
    // Deposits (collectors only)
    // ---------------------------------------------------------------------

    /// @notice Pull `amount` of `token` from `from` and credit it.
    /// @dev The caller must be a collector and must have been approved by `from` for `amount`.
    ///      The credited amount is the measured balance change, and a mismatch reverts, so a
    ///      fee-on-transfer token cannot leave the books above the real balance.
    function depositToken(address token, address from, uint256 amount) external onlyCollector nonReentrant {
        if (from == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (!isTokenAllowed[token]) revert TokenNotAccepted(token);

        IERC20 erc20 = IERC20(token);
        uint256 before = erc20.balanceOf(address(this));
        erc20.safeTransferFrom(from, address(this), amount);
        uint256 received = erc20.balanceOf(address(this)) - before;
        if (received != amount) revert TransferMismatch(amount, received);

        _accounted[token] += received;
        emit TokenDeposited(token, from, received);
    }

    // ---------------------------------------------------------------------
    // Withdrawals (owner only)
    // ---------------------------------------------------------------------

    /// @notice Withdraw accounted fees. Bounded by what this token's accounting holds.
    function withdrawToken(address token, address to, uint256 amount) external onlyOwnerOrTreasurer nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();

        uint256 available = _accounted[token];
        if (amount > available) revert InsufficientBalance(token, amount, available);

        _accounted[token] = available - amount;
        emit TokenWithdrawn(token, to, amount);

        IERC20(token).safeTransfer(to, amount);
    }

    /// @notice Move tokens that arrived without a deposit (a direct transfer) to `to`.
    /// @dev Can only ever move the excess above the accounted balance, so a sweep cannot touch
    ///      fees the books have already credited.
    function sweep(address token, address to) external onlyOwnerOrTreasurer nonReentrant returns (uint256 amount) {
        if (to == address(0)) revert ZeroAddress();

        uint256 held = IERC20(token).balanceOf(address(this));
        uint256 accounted = _accounted[token];
        if (held <= accounted) revert ZeroAmount();
        amount = held - accounted;

        emit Swept(token, to, amount);
        IERC20(token).safeTransfer(to, amount);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixTokenTreasury
    function balanceOf(address token) external view returns (uint256) {
        return _accounted[token];
    }

    /// @notice Tokens held right now, including any transfer that was not a deposit.
    function heldBalance(address token) external view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }

    modifier onlyCollector() {
        if (!isCollector[msg.sender]) revert NotCollector(msg.sender);
        _;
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
