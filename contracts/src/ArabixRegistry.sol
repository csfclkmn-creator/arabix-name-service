// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

import {IArabixPricing} from "./interfaces/IArabixPricing.sol";
import {IArabixRegistry} from "./interfaces/IArabixRegistry.sol";
import {NameUtils} from "./libraries/NameUtils.sol";

/// @title Arabix Registry (skeleton)
/// @notice Independent registry for the proprietary .arabix namespace.
///         One ERC-721 token per name; tokenId is the keccak256 hash of the normalized label.
/// @dev Implemented in this skeleton: normalization, registration, annual renewal, grace period,
///      resolver pointer, transfer through ERC-721, treasury withdrawal.
///      Not implemented: Arabic-script labels, resolver contracts, marketplace, auctions,
///      reserved-name policy, upgradeability. See docs/architecture.md and docs/roadmap.md.
contract ArabixRegistry is ERC721, Ownable2Step, ReentrancyGuard, IArabixRegistry {
    using Strings for uint256;

    uint64 public constant SECONDS_PER_YEAR = 365 days;
    uint64 public constant GRACE_PERIOD = 30 days;
    uint64 public constant MIN_YEARS = 1;
    uint64 public constant MAX_YEARS = 10;

    IArabixPricing public pricing;
    address public treasury;

    mapping(uint256 tokenId => Record) private _records;
    mapping(uint256 tokenId => string) private _labels;
    string private _baseTokenURI;

    error ZeroAddress();
    error InvalidYears(uint64 termYears);
    error PricingNotSet();
    error NameUnavailable(string label);
    error NotRenewable(string label);
    error Underpaid(uint256 required, uint256 sent);
    error NotAuthorized();

    constructor(IArabixPricing pricing_, address treasury_, address initialOwner)
        ERC721("Arabix Name Service", "ANS")
        Ownable(initialOwner)
    {
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        pricing = pricing_;
    }

    // ---------------------------------------------------------------------
    // Registration
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRegistry
    function register(string calldata label, address owner_, address resolver_, uint64 termYears)
        external
        payable
        nonReentrant
        returns (uint256 tokenId)
    {
        if (owner_ == address(0)) revert ZeroAddress();
        if (address(pricing) == address(0)) revert PricingNotSet();
        if (termYears < MIN_YEARS || termYears > MAX_YEARS) revert InvalidYears(termYears);

        (string memory normalized, bytes32 labelhash) = NameUtils.normalize(label);
        tokenId = uint256(labelhash);

        address currentOwner = _ownerOf(tokenId);
        if (currentOwner != address(0)) {
            if (!_expiredBeyondGrace(_records[tokenId])) revert NameUnavailable(normalized);
            // The previous owner lost the name after expiry + grace: burn and reissue.
            _burn(tokenId);
            emit Reclaimed(tokenId, normalized, owner_);
        }

        uint256 total = pricing.price(normalized, termYears);
        if (msg.value < total) revert Underpaid(total, msg.value);

        uint64 expiry = uint64(block.timestamp) + termYears * SECONDS_PER_YEAR;
        _records[tokenId] = Record({resolver: resolver_, expiry: expiry});
        _labels[tokenId] = normalized;

        _safeMint(owner_, tokenId);
        emit Registered(tokenId, normalized, owner_, expiry, total);

        _refundExcess(msg.value - total);
    }

    /// @inheritdoc IArabixRegistry
    function renew(string calldata label, uint64 termYears) external payable nonReentrant {
        if (address(pricing) == address(0)) revert PricingNotSet();
        if (termYears < MIN_YEARS || termYears > MAX_YEARS) revert InvalidYears(termYears);

        (string memory normalized, bytes32 labelhash) = NameUtils.normalize(label);
        uint256 tokenId = uint256(labelhash);

        if (_ownerOf(tokenId) == address(0)) revert NotRenewable(normalized);
        Record storage stored = _records[tokenId];
        if (_expiredBeyondGrace(stored)) revert NotRenewable(normalized);

        uint256 total = pricing.price(normalized, termYears);
        if (msg.value < total) revert Underpaid(total, msg.value);

        // Renewing during the grace period restarts from now, not from the stale expiry.
        uint64 base = stored.expiry > block.timestamp ? stored.expiry : uint64(block.timestamp);
        stored.expiry = base + termYears * SECONDS_PER_YEAR;

        emit Renewed(tokenId, normalized, stored.expiry, total);
        _refundExcess(msg.value - total);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRegistry
    function available(string calldata label) external view returns (bool) {
        (, bytes32 labelhash) = NameUtils.normalize(label);
        uint256 tokenId = uint256(labelhash);
        if (_ownerOf(tokenId) == address(0)) return true;
        return _expiredBeyondGrace(_records[tokenId]);
    }

    /// @inheritdoc IArabixRegistry
    function record(uint256 tokenId) external view returns (Record memory) {
        return _records[tokenId];
    }

    /// @inheritdoc IArabixRegistry
    function labelOf(uint256 tokenId) external view returns (string memory) {
        return _labels[tokenId];
    }

    /// @notice True when the name is past expiry plus the grace period.
    function expired(uint256 tokenId) public view returns (bool) {
        return _expiredBeyondGrace(_records[tokenId]);
    }

    /// @notice tokenId for a label, without reverting on invalid input only through normalize().
    function tokenIdOf(string calldata label) external pure returns (uint256) {
        (, bytes32 labelhash) = NameUtils.normalize(label);
        return uint256(labelhash);
    }

    // ---------------------------------------------------------------------
    // Records
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRegistry
    function setResolver(uint256 tokenId, address resolver) external {
        address currentOwner = _ownerOf(tokenId);
        if (currentOwner == address(0)) revert NotAuthorized();
        if (
            msg.sender != currentOwner && getApproved(tokenId) != msg.sender
                && !isApprovedForAll(currentOwner, msg.sender)
        ) {
            revert NotAuthorized();
        }
        _records[tokenId].resolver = resolver;
        emit ResolverChanged(tokenId, resolver);
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    function setPricing(IArabixPricing newPricing) external onlyOwner {
        pricing = newPricing;
    }

    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert ZeroAddress();
        treasury = newTreasury;
    }

    function setBaseURI(string calldata baseURI) external onlyOwner {
        _baseTokenURI = baseURI;
    }

    /// @notice Sweeps accrued registration fees to the treasury.
    function withdraw() external nonReentrant onlyOwner {
        uint256 balance = address(this).balance;
        if (balance == 0) return;
        (bool ok,) = treasury.call{value: balance}("");
        require(ok, "withdraw failed");
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _expiredBeyondGrace(Record memory stored) private view returns (bool) {
        if (stored.expiry == 0) return false;
        return block.timestamp > uint256(stored.expiry) + GRACE_PERIOD;
    }

    function _refundExcess(uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "refund failed");
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        if (bytes(_baseTokenURI).length == 0) return "";
        return string.concat(_baseTokenURI, tokenId.toString());
    }
}
