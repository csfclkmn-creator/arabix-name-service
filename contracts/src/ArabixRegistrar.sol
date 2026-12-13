// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IArabixPricing} from "./interfaces/IArabixPricing.sol";
import {IArabixRegistrar} from "./interfaces/IArabixRegistrar.sol";
import {IArabixRegistry} from "./interfaces/IArabixRegistry.sol";
import {IArabixTokenPricing} from "./interfaces/IArabixTokenPricing.sol";
import {IArabixTokenTreasury} from "./interfaces/IArabixTokenTreasury.sol";
import {IArabixTreasury} from "./interfaces/IArabixTreasury.sol";
import {NameUtils} from "./libraries/NameUtils.sol";

/// @title Arabix Registrar
/// @notice Registration and renewal: quotes the price, validates the name, moves the fee to the
///         treasury and asks the registry to write the lifecycle state.
/// @dev Ordering in every mutating path is: validate, price, check payment, write state through
///      the registry, forward the fee, then refund any excess. State is committed before any
///      value leaves the contract, and both entry points are `nonReentrant`, so a refund
///      recipient cannot re-enter registration with the contract mid-update.
///
///      Renewal is restricted to the name's owner or an ERC-721 approved operator. Third-party
///      gift renewal is deliberately not supported in this version.
///
///      Two payment rails share this one lifecycle writer, because the registry accepts writes
///      from a single registrar address:
///
///      - Native currency (ETH on Base), unchanged: `register` / `renew`, quoted by `priceOracle`.
///      - ERC-20 (USDC on Base), added: `registerWithToken` / `renewWithToken`, quoted by
///        `tokenPriceOracle` and collected by `tokenTreasury` through an explicit allowance.
///
///      The ERC-20 rail is pull-based. The caller approves this registrar's treasury for the
///      quoted amount, and the treasury pulls it directly from the caller in the same
///      transaction that writes the name. This registrar never holds tokens, so there is no
///      balance to steal and nothing to refund. `maxAmount` caps what the caller can be charged,
///      and the treasury measures the amount it actually received.
contract ArabixRegistrar is Ownable2Step, ReentrancyGuard, IArabixRegistrar {
    using SafeERC20 for IERC20;

    uint64 public constant MIN_TERM_YEARS = 1;
    uint64 public constant MAX_TERM_YEARS = 10;

    IArabixRegistry public registry;
    IArabixPricing public priceOracle;
    IArabixTreasury public treasury;

    /// @notice ERC-20 collected on the token rail (USDC on Base). Zero means the rail is off.
    address public paymentToken;
    /// @notice USD-style price policy for the token rail.
    IArabixTokenPricing public tokenPriceOracle;
    /// @notice Custody and accounting for token fees.
    IArabixTokenTreasury public tokenTreasury;

    error ZeroAddress();
    error InvalidTerm(uint64 termYears);
    error RegistryNotSet();
    error OracleNotSet();
    error TreasuryNotSet();
    error Underpaid(uint256 required, uint256 sent);
    error NotAuthorizedToRenew(uint256 tokenId);
    error NameExpired(uint256 tokenId);
    error RefundFailed(address to, uint256 amount);
    error TokenRailNotConfigured();
    error TokenPriceZero();
    error AmountExceedsMax(uint256 required, uint256 maxAmount);
    error InsufficientAllowance(uint256 required, uint256 available);

    constructor(IArabixRegistry registry_, IArabixPricing priceOracle_, IArabixTreasury treasury_, address initialOwner)
        Ownable(initialOwner)
    {
        if (address(registry_) == address(0) || address(priceOracle_) == address(0) || address(treasury_) == address(0))
        {
            revert ZeroAddress();
        }
        registry = registry_;
        priceOracle = priceOracle_;
        treasury = treasury_;
    }

    // ---------------------------------------------------------------------
    // Registration and renewal
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRegistrar
    function register(string calldata label, address owner_, address resolver_, uint64 termYears)
        external
        payable
        nonReentrant
        returns (uint256 tokenId)
    {
        if (address(registry) == address(0)) revert RegistryNotSet();
        (string memory normalized, uint256 total) = _quote(label, termYears);
        if (msg.value < total) revert Underpaid(total, msg.value);

        tokenId = registry.create(normalized, owner_, resolver_, termYears, total);

        _settle(tokenId, total);
    }

    /// @inheritdoc IArabixRegistrar
    function renew(string calldata label, uint64 termYears) external payable nonReentrant returns (uint64 expiry) {
        if (address(registry) == address(0)) revert RegistryNotSet();
        (string memory normalized, uint256 total) = _quote(label, termYears);

        uint256 tokenId = registry.tokenIdOf(normalized);
        if (!registry.isNameOperator(tokenId, msg.sender)) revert NotAuthorizedToRenew(tokenId);
        if (registry.expired(tokenId)) revert NameExpired(tokenId);
        if (msg.value < total) revert Underpaid(total, msg.value);

        expiry = registry.extend(normalized, termYears, total);

        _settle(tokenId, total);
    }

    /// @inheritdoc IArabixRegistrar
    function priceOf(string calldata label, uint64 termYears) external view returns (uint256 amount) {
        (, amount) = _quote(label, termYears);
    }

    // ---------------------------------------------------------------------
    // ERC-20 rail (USDC on Base)
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRegistrar
    /// @dev One transaction: the registry writes the name, then the treasury pulls the exact
    ///      quoted amount from the caller. If either step fails, both revert, so a name is never
    ///      created without payment and a payment is never taken without the name.
    function registerWithToken(
        string calldata label,
        address owner_,
        address resolver_,
        uint64 termYears,
        uint256 maxAmount
    ) external nonReentrant returns (uint256 tokenId) {
        if (address(registry) == address(0)) revert RegistryNotSet();
        (string memory normalized, uint256 total) = _quoteToken(label, termYears);
        _requirePayable(total, maxAmount);

        tokenId = registry.create(normalized, owner_, resolver_, termYears, total);

        _settleToken(tokenId, total);
    }

    /// @inheritdoc IArabixRegistrar
    function renewWithToken(string calldata label, uint64 termYears, uint256 maxAmount)
        external
        nonReentrant
        returns (uint64 expiry)
    {
        if (address(registry) == address(0)) revert RegistryNotSet();
        (string memory normalized, uint256 total) = _quoteToken(label, termYears);

        uint256 tokenId = registry.tokenIdOf(normalized);
        if (!registry.isNameOperator(tokenId, msg.sender)) revert NotAuthorizedToRenew(tokenId);
        if (registry.expired(tokenId)) revert NameExpired(tokenId);

        _requirePayable(total, maxAmount);

        expiry = registry.extend(normalized, termYears, total);

        _settleToken(tokenId, total);
    }

    /// @inheritdoc IArabixRegistrar
    function tokenPriceOf(string calldata label, uint64 termYears)
        external
        view
        returns (address token, uint256 amount)
    {
        (, amount) = _quoteToken(label, termYears);
        token = paymentToken;
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    /// @notice Point the registrar at a new registry (migration path).
    function setRegistry(IArabixRegistry newRegistry) external onlyOwner {
        if (address(newRegistry) == address(0)) revert ZeroAddress();
        emit RegistryChanged(address(registry), address(newRegistry));
        registry = newRegistry;
    }

    /// @notice Point the registrar at a new price oracle.
    function setPriceOracle(IArabixPricing newOracle) external onlyOwner {
        if (address(newOracle) == address(0)) revert ZeroAddress();
        emit PriceOracleChanged(address(priceOracle), address(newOracle));
        priceOracle = newOracle;
    }

    /// @notice Point the registrar at a new treasury.
    function setTreasury(IArabixTreasury newTreasury) external onlyOwner {
        if (address(newTreasury) == address(0)) revert ZeroAddress();
        emit TreasuryChanged(address(treasury), address(newTreasury));
        treasury = newTreasury;
    }

    /// @notice Configure the ERC-20 rail. Any of the three may be the zero address to turn the
    ///         rail off, in which case the token entry points revert.
    function setTokenRail(address paymentToken_, IArabixTokenPricing priceOracle_, IArabixTokenTreasury treasury_)
        external
        onlyOwner
    {
        emit TokenRailChanged(paymentToken, paymentToken_, address(priceOracle_), address(treasury_));
        paymentToken = paymentToken_;
        tokenPriceOracle = priceOracle_;
        tokenTreasury = treasury_;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    /// @dev Normalizes once and prices the canonical form, so a caller cannot pay a 3-character
    ///      price for a longer label by relying on a case difference.
    function _quote(string calldata label, uint64 termYears)
        private
        view
        returns (string memory normalized, uint256 total)
    {
        if (address(priceOracle) == address(0)) revert OracleNotSet();
        if (termYears < MIN_TERM_YEARS || termYears > MAX_TERM_YEARS) revert InvalidTerm(termYears);

        (normalized,) = NameUtils.normalize(label);
        total = priceOracle.price(normalized, termYears);
    }

    /// @dev Normalizes once and prices the canonical form against the token policy.
    function _quoteToken(string calldata label, uint64 termYears)
        private
        view
        returns (string memory normalized, uint256 total)
    {
        if (paymentToken == address(0) || address(tokenPriceOracle) == address(0)) revert TokenRailNotConfigured();
        if (termYears < MIN_TERM_YEARS || termYears > MAX_TERM_YEARS) revert InvalidTerm(termYears);

        (normalized,) = NameUtils.normalize(label);
        total = tokenPriceOracle.price(normalized, termYears);
        if (total == 0) revert TokenPriceZero();
    }

    /// @dev A caller states the most they are willing to pay. A quote that moved above it is
    ///      refused before anything is written or pulled.
    function _requirePayable(uint256 total, uint256 maxAmount) private view {
        if (total > maxAmount) revert AmountExceedsMax(total, maxAmount);
        if (address(tokenTreasury) == address(0)) revert TreasuryNotSet();

        uint256 allowance = IERC20(paymentToken).allowance(msg.sender, address(tokenTreasury));
        if (allowance < total) revert InsufficientAllowance(total, allowance);
    }

    /// @dev The treasury pulls the exact amount from the payer. The registrar never holds the
    ///      token, so there is no refund path and no balance to leave behind.
    function _settleToken(uint256 tokenId, uint256 total) private {
        tokenTreasury.depositToken(paymentToken, msg.sender, total);
        emit TokenPaymentCollected(tokenId, msg.sender, paymentToken, total);
    }

    /// @dev Forward the fee, then refund the excess. State is already committed by the registry
    ///      before this runs, and `nonReentrant` blocks a re-entrant registration attempt.
    function _settle(uint256 tokenId, uint256 total) private {
        if (address(treasury) == address(0)) revert TreasuryNotSet();

        uint256 excess = msg.value - total;

        treasury.deposit{value: total}();

        emit PaymentCollected(tokenId, msg.sender, total, excess);

        if (excess != 0) {
            (bool ok,) = msg.sender.call{value: excess}("");
            if (!ok) revert RefundFailed(msg.sender, excess);
        }
    }
}
