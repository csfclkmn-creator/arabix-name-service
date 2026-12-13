// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {IArabixRoles} from "./interfaces/IArabixRoles.sol";
import {IArabixTokenPricing} from "./interfaces/IArabixTokenPricing.sol";
import {NameUtils} from "./libraries/NameUtils.sol";

/// @title Arabix USD price oracle
/// @notice Annual price of a .arabix label in token base units: the proposed schedule is
///         $30 for 3 characters, $15 for 4, $10 for 5 and $5 for 6 or more, per year.
/// @dev The amounts are plain integers in the configured scale (6 decimals for USDC), so
///      `price("abc", 1)` returns 30_000000 when the tier is $30. Nothing here is fixed: the
///      owner can change all four tiers, or override the price of one exact label length, which
///      is how the proposed test prices become a real schedule without redeploying.
///
///      Like the native-currency oracle, this contract only quotes. It cannot move funds, so a
///      compromised price key can mis-price a registration but cannot take custody of anything.
contract ArabixUSDPriceOracle is IArabixTokenPricing, Ownable2Step {
    uint64 public constant MIN_TERM_YEARS = 1;
    uint64 public constant MAX_TERM_YEARS = 10;
    uint256 public constant MIN_LABEL_LENGTH = NameUtils.MIN_LABEL_LENGTH;
    uint256 public constant MAX_LABEL_LENGTH = NameUtils.MAX_LABEL_LENGTH;

    /// @notice Base-unit scale of every amount this oracle quotes. 6 for USDC.
    uint8 public immutable decimals;

    /// @notice Annual price for 3-character labels, in base units ($30 → 30_000000).
    uint256 public price3Chars;
    /// @notice Annual price for 4-character labels ($15 → 15_000000).
    uint256 public price4Chars;
    /// @notice Annual price for 5-character labels ($10 → 10_000000).
    uint256 public price5Chars;
    /// @notice Annual price for labels of 6 characters or more ($5 → 5_000000).
    uint256 public price6PlusChars;

    /// @notice Per-length override in base units per year; zero means "use the tier price".
    mapping(uint256 length => uint256 pricePerYear) public lengthPrice;

    /// @notice Delegated operational role set, or zero when no delegation is configured.
    IArabixRoles public roles;

    error InvalidTerm(uint64 termYears);
    error InvalidLength(uint256 length);
    error NonCanonicalLabel();
    error PriceOverflow();
    error NotOperator(address caller);
    error InvalidDecimals(uint8 decimals);

    event RolesChanged(address indexed previousRoles, address indexed newRoles);
    event TierPricesUpdated(uint256 price3Chars, uint256 price4Chars, uint256 price5Chars, uint256 price6PlusChars);
    event LengthPriceUpdated(uint256 indexed length, uint256 pricePerYear);

    constructor(
        uint256 price3Chars_,
        uint256 price4Chars_,
        uint256 price5Chars_,
        uint256 price6PlusChars_,
        uint8 decimals_,
        address initialOwner
    ) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert OwnableInvalidOwner(address(0));
        if (decimals_ > 18) revert InvalidDecimals(decimals_);
        decimals = decimals_;
        price3Chars = price3Chars_;
        price4Chars = price4Chars_;
        price5Chars = price5Chars_;
        price6PlusChars = price6PlusChars_;
        emit TierPricesUpdated(price3Chars_, price4Chars_, price5Chars_, price6PlusChars_);
    }

    /// @notice Point the oracle at the role set that may change prices.
    function setRoles(IArabixRoles newRoles) external onlyOwner {
        emit RolesChanged(address(roles), address(newRoles));
        roles = newRoles;
    }

    /// @notice Replace all four tier prices, in base units per year.
    function setTierPrices(uint256 price3Chars_, uint256 price4Chars_, uint256 price5Chars_, uint256 price6PlusChars_)
        external
        onlyOwnerOrOperator
    {
        price3Chars = price3Chars_;
        price4Chars = price4Chars_;
        price5Chars = price5Chars_;
        price6PlusChars = price6PlusChars_;
        emit TierPricesUpdated(price3Chars_, price4Chars_, price5Chars_, price6PlusChars_);
    }

    /// @notice Set or clear (pricePerYear = 0) a per-length override.
    function setLengthPrice(uint256 length, uint256 pricePerYear) external onlyOwnerOrOperator {
        if (length < MIN_LABEL_LENGTH || length > MAX_LABEL_LENGTH) revert InvalidLength(length);
        lengthPrice[length] = pricePerYear;
        emit LengthPriceUpdated(length, pricePerYear);
    }

    /// @inheritdoc IArabixTokenPricing
    function price(string calldata normalizedLabel, uint64 termYears) external view returns (uint256 amount) {
        amount = priceOf(normalizedLabel, termYears);
    }

    /// @notice Quote for a canonical label, reverting on a non-canonical or invalid label.
    function priceOf(string memory normalizedLabel, uint64 termYears) public view returns (uint256 amount) {
        if (termYears < MIN_TERM_YEARS || termYears > MAX_TERM_YEARS) revert InvalidTerm(termYears);

        // Rejects non-ASCII, invalid characters, edge hyphens and out-of-range lengths.
        (string memory canonical,) = NameUtils.normalize(normalizedLabel);
        if (keccak256(bytes(canonical)) != keccak256(bytes(normalizedLabel))) revert NonCanonicalLabel();

        uint256 length = bytes(normalizedLabel).length;
        uint256 perYear = lengthPrice[length];
        if (perYear == 0) {
            if (length == 3) {
                perYear = price3Chars;
            } else if (length == 4) {
                perYear = price4Chars;
            } else if (length == 5) {
                perYear = price5Chars;
            } else {
                perYear = price6PlusChars;
            }
        }

        uint256 total = perYear * termYears;
        if (perYear != 0 && total / perYear != termYears) revert PriceOverflow();
        amount = total;
    }

    /// @notice Annual price of one length, in base units, without multiplying by a term.
    function annualPriceOf(uint256 length) external view returns (uint256 perYear) {
        perYear = lengthPrice[length];
        if (perYear != 0) return perYear;
        if (length == 3) return price3Chars;
        if (length == 4) return price4Chars;
        if (length == 5) return price5Chars;
        return price6PlusChars;
    }
    /// @dev The owner always keeps the power; the operator role only adds callers.
    modifier onlyOwnerOrOperator() {
        if (!_isOwnerOrOperator(msg.sender)) revert NotOperator(msg.sender);
        _;
    }

    function _isOwnerOrOperator(address account) private view returns (bool) {
        if (account == owner()) return true;
        address roleSet = address(roles);
        return roleSet != address(0) && IArabixRoles(roleSet).isOperator(account);
    }
}
