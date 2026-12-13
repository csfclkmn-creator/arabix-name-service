// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {IArabixPricing} from "./interfaces/IArabixPricing.sol";
import {IArabixRoles} from "./interfaces/IArabixRoles.sol";
import {NameUtils} from "./libraries/NameUtils.sol";

/// @title Arabix price oracle
/// @notice Annual price of a .arabix label, in the chain's native currency (ETH on Base).
/// @dev Prices are per year and denominated in wei. The default schedule is length-tiered
///      (3, 4, 5+ characters) and the owner may override any single length. The contract is
///      deliberately a pure quote source: it never moves funds, so a compromised price key
///      can mis-price registrations but cannot take custody of anything.
contract ArabixPriceOracle is IArabixPricing, Ownable2Step {
    uint64 public constant MIN_TERM_YEARS = 1;
    uint64 public constant MAX_TERM_YEARS = 10;
    uint256 public constant MIN_LABEL_LENGTH = 3;
    uint256 public constant MAX_LABEL_LENGTH = 63;

    uint256 public price3Chars;
    uint256 public price4Chars;
    uint256 public price5PlusChars;

    /// @notice Per-length override in wei per year; zero means "use the tier price".
    mapping(uint256 length => uint256 pricePerYear) public lengthPrice;

    /// @notice Delegated operational role set, or zero when no delegation is configured.
    IArabixRoles public roles;

    error InvalidTerm(uint64 termYears);
    error InvalidLength(uint256 length);
    error NonCanonicalLabel();
    error PriceOverflow();
    error NotOperator(address caller);

    event RolesChanged(address indexed previousRoles, address indexed newRoles);
    event TierPricesUpdated(uint256 price3Chars, uint256 price4Chars, uint256 price5PlusChars);
    event LengthPriceUpdated(uint256 indexed length, uint256 pricePerYear);

    constructor(uint256 price3Chars_, uint256 price4Chars_, uint256 price5PlusChars_, address initialOwner)
        Ownable(initialOwner)
    {
        price3Chars = price3Chars_;
        price4Chars = price4Chars_;
        price5PlusChars = price5PlusChars_;
        emit TierPricesUpdated(price3Chars_, price4Chars_, price5PlusChars_);
    }

    /// @notice Point the oracle at the role set that may change prices.
    function setRoles(IArabixRoles newRoles) external onlyOwner {
        emit RolesChanged(address(roles), address(newRoles));
        roles = newRoles;
    }

    /// @notice Replace the three tier prices (wei per year).
    function setTierPrices(uint256 price3Chars_, uint256 price4Chars_, uint256 price5PlusChars_)
        external
        onlyOwnerOrOperator
    {
        price3Chars = price3Chars_;
        price4Chars = price4Chars_;
        price5PlusChars = price5PlusChars_;
        emit TierPricesUpdated(price3Chars_, price4Chars_, price5PlusChars_);
    }

    /// @notice Set or clear (pricePerYear = 0) a per-length override.
    function setLengthPrice(uint256 length, uint256 pricePerYear) external onlyOwnerOrOperator {
        if (length < MIN_LABEL_LENGTH || length > MAX_LABEL_LENGTH) revert InvalidLength(length);
        lengthPrice[length] = pricePerYear;
        emit LengthPriceUpdated(length, pricePerYear);
    }

    /// @inheritdoc IArabixPricing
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
            perYear = length == 3 ? price3Chars : length == 4 ? price4Chars : price5PlusChars;
        }

        uint256 total = perYear * termYears;
        if (total / termYears != perYear) revert PriceOverflow();
        amount = total;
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
