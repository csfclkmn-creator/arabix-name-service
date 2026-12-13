// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IArabixPricing} from "./interfaces/IArabixPricing.sol";
import {IArabixRegistrar} from "./interfaces/IArabixRegistrar.sol";
import {IArabixRegistry} from "./interfaces/IArabixRegistry.sol";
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
contract ArabixRegistrar is Ownable2Step, ReentrancyGuard, IArabixRegistrar {
    uint64 public constant MIN_TERM_YEARS = 1;
    uint64 public constant MAX_TERM_YEARS = 10;

    IArabixRegistry public registry;
    IArabixPricing public priceOracle;
    IArabixTreasury public treasury;

    error ZeroAddress();
    error InvalidTerm(uint64 termYears);
    error RegistryNotSet();
    error OracleNotSet();
    error TreasuryNotSet();
    error Underpaid(uint256 required, uint256 sent);
    error NotAuthorizedToRenew(uint256 tokenId);
    error NameExpired(uint256 tokenId);
    error RefundFailed(address to, uint256 amount);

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
