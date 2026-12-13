// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IArabixNFT} from "./interfaces/IArabixNFT.sol";
import {IArabixRegistry} from "./interfaces/IArabixRegistry.sol";
import {IArabixResolver} from "./interfaces/IArabixResolver.sol";
import {IArabixRoles} from "./interfaces/IArabixRoles.sol";
import {NameUtils} from "./libraries/NameUtils.sol";

/// @title Arabix Registry
/// @notice Independent registry for the proprietary .arabix namespace: expiry, grace period,
///         resolver pointer and the authorization questions the resolver and the registrar ask.
/// @dev The registry is the single authority for name lifecycle state. It holds no funds and
///      mints nothing itself: ownership lives in ArabixNFT, and only the registrar configured
///      here may create or extend a record.
///
///      Lifecycle: active (now <= expiry) -> grace (expiry < now <= expiry + gracePeriod) ->
///      reclaimable (beyond grace). Resolution is only allowed while active; renewal is
///      allowed while active or in grace; registration is allowed only when reclaimable or
///      never registered.
///
///      Not implemented: Arabic-script labels, subdomains, reserved names, auctions,
///      commit-reveal registration, upgradeability. See docs/architecture.md and docs/roadmap.md.
contract ArabixRegistry is Ownable2Step, ReentrancyGuard, IArabixRegistry {
    uint64 public constant SECONDS_PER_YEAR = 365 days;
    uint64 public constant MIN_TERM_YEARS = 1;
    uint64 public constant MAX_TERM_YEARS = 10;
    uint64 public constant DEFAULT_GRACE_PERIOD = 30 days;
    uint64 public constant MAX_GRACE_PERIOD = 365 days;
    uint256 public constant MAX_LABEL_LENGTH = 63;

    /// @notice The ERC-721 that carries ownership. Fixed at construction.
    IArabixNFT public immutable nft;

    /// @notice The only address allowed to create and extend records (the registrar).
    address public registrar;

    /// @notice Canonical resolver contract whose records the registry clears on reclaim.
    address public resolverContract;

    /// @notice Grace window after expiry during which only renewal is allowed.
    uint64 public gracePeriod = DEFAULT_GRACE_PERIOD;

    /// @notice Minimum accepted label length. Never below the normalization floor of 3.
    uint256 public minLabelLength = NameUtils.MIN_LABEL_LENGTH;

    /// @notice Delegated operational role set, or zero when no delegation is configured.
    /// @dev Honoured by `setGracePeriod` and `setMinLabelLength` only. Changing who may mint
    ///      (`setRegistrar`), which resolver is canonical (`setResolverContract`) and this
    ///      pointer itself stay owner-gated, because those decide who can create or destroy a
    ///      name and where its records live.
    IArabixRoles public roles;

    mapping(uint256 tokenId => Record) private _records;
    mapping(uint256 tokenId => string) private _labels;

    error ZeroAddress();
    error NotRegistrar(address caller);
    error InvalidTerm(uint64 termYears);
    error NonCanonicalLabel();
    error LabelTooShort(uint256 length, uint256 minimum);
    error NameUnavailable(string label);
    error NotRenewable(string label);
    error NotAuthorized();
    error InvalidGracePeriod(uint64 gracePeriod);
    error InvalidMinLabelLength(uint256 minLabelLength);
    error TermOverflow();
    error NotOperator(address caller);

    constructor(IArabixNFT nft_, address initialOwner) Ownable(initialOwner) {
        if (address(nft_) == address(0)) revert ZeroAddress();
        nft = nft_;
    }

    modifier onlyRegistrar() {
        if (msg.sender != registrar) revert NotRegistrar(msg.sender);
        _;
    }

    // ---------------------------------------------------------------------
    // Lifecycle writes (registrar only)
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRegistry
    /// @dev Reclaim path: when the stored record is beyond expiry plus grace the old token is
    ///      burned and the resolver records are cleared before the new record is written, so a
    ///      new registrant never inherits the previous owner's targets or approvals.
    function create(string calldata normalizedLabel, address owner_, address resolver_, uint64 termYears, uint256 paid)
        external
        onlyRegistrar
        nonReentrant
        returns (uint256 tokenId)
    {
        if (owner_ == address(0)) revert ZeroAddress();
        if (termYears < MIN_TERM_YEARS || termYears > MAX_TERM_YEARS) revert InvalidTerm(termYears);

        (string memory normalized, bytes32 labelhash) = _requireCanonical(normalizedLabel);
        if (bytes(normalized).length < minLabelLength) {
            revert LabelTooShort(bytes(normalized).length, minLabelLength);
        }
        tokenId = uint256(labelhash);

        if (nft.exists(tokenId)) {
            if (!_expiredBeyondGrace(tokenId)) revert NameUnavailable(normalized);
            nft.burn(tokenId);
            _clearResolverRecords(tokenId);
            emit Reclaimed(tokenId, normalized, owner_);
        }

        uint64 expiry = _addYears(uint64(block.timestamp), termYears);
        _records[tokenId] = Record({resolver: resolver_, expiry: expiry});
        _labels[tokenId] = normalized;

        nft.mint(owner_, tokenId);

        emit Registered(tokenId, normalized, owner_, expiry, paid);
    }

    /// @inheritdoc IArabixRegistry
    /// @dev Renewal extends the stored expiry when it is still in the future and restarts from
    ///      `block.timestamp` when the name is in grace, so a name cannot be kept alive cheaply
    ///      by renewing at the last moment of the grace window.
    function extend(string calldata normalizedLabel, uint64 termYears, uint256 paid)
        external
        onlyRegistrar
        nonReentrant
        returns (uint64 expiry)
    {
        if (termYears < MIN_TERM_YEARS || termYears > MAX_TERM_YEARS) revert InvalidTerm(termYears);

        (string memory normalized, bytes32 labelhash) = _requireCanonical(normalizedLabel);
        uint256 tokenId = uint256(labelhash);

        if (!nft.exists(tokenId)) revert NotRenewable(normalized);
        if (_expiredBeyondGrace(tokenId)) revert NotRenewable(normalized);

        uint64 storedExpiry = _records[tokenId].expiry;
        uint64 base = storedExpiry > block.timestamp ? storedExpiry : uint64(block.timestamp);
        expiry = _addYears(base, termYears);
        _records[tokenId].expiry = expiry;

        emit Renewed(tokenId, normalized, expiry, paid);
    }

    // ---------------------------------------------------------------------
    // Records
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRegistry
    /// @dev Only a live name controlled by the caller may repoint its resolver. When the name
    ///      moves away from the canonical resolver, that resolver's records are cleared so an
    ///      orphaned record set cannot keep resolving.
    function setResolver(uint256 tokenId, address resolver_) external nonReentrant {
        if (!isActive(tokenId) || !isNameOperator(tokenId, msg.sender)) revert NotAuthorized();

        address previous = _records[tokenId].resolver;
        if (previous == resolver_) return;

        _records[tokenId].resolver = resolver_;

        if (previous != address(0) && previous == resolverContract) {
            IArabixResolver(previous).clear(bytes32(tokenId));
        }

        emit ResolverChanged(tokenId, resolver_);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IArabixRegistry
    function available(string calldata label) public view returns (bool) {
        (, bytes32 labelhash) = NameUtils.normalize(label);
        uint256 tokenId = uint256(labelhash);
        if (!nft.exists(tokenId)) return true;
        return _expiredBeyondGrace(tokenId);
    }

    /// @inheritdoc IArabixRegistry
    function record(uint256 tokenId) external view returns (Record memory) {
        return _records[tokenId];
    }

    /// @inheritdoc IArabixRegistry
    function labelOf(uint256 tokenId) external view returns (string memory) {
        return _labels[tokenId];
    }

    /// @inheritdoc IArabixRegistry
    function tokenIdOf(string calldata label) external pure returns (uint256) {
        (, bytes32 labelhash) = NameUtils.normalize(label);
        return uint256(labelhash);
    }

    /// @notice True when the name is past expiry plus the grace period.
    function expired(uint256 tokenId) public view returns (bool) {
        return _expiredBeyondGrace(tokenId);
    }

    /// @notice True while the name exists and has not reached its expiry timestamp.
    /// @dev Resolution and resolver writes are gated on this. Grace keeps renewal open but
    ///      deliberately does not keep resolution alive.
    function isActive(uint256 tokenId) public view returns (bool) {
        if (!nft.exists(tokenId)) return false;
        uint64 expiry = _records[tokenId].expiry;
        return expiry != 0 && block.timestamp <= expiry;
    }

    /// @notice True when the account is the current owner or an ERC-721 approved operator.
    /// @dev Ownership-agnostic of expiry: used for renewal, which is allowed during grace.
    function isNameOperator(uint256 tokenId, address account) public view returns (bool) {
        if (account == address(0)) return false;
        if (!nft.exists(tokenId)) return false;
        address currentOwner = nft.ownerOf(tokenId);
        if (currentOwner == account) return true;
        if (nft.getApproved(tokenId) == account) return true;
        return nft.isApprovedForAll(currentOwner, account);
    }

    /// @notice True when the account may write resolver records for a live name.
    function isAuthorizedForName(uint256 tokenId, address account) external view returns (bool) {
        return isActive(tokenId) && isNameOperator(tokenId, account);
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    /// @notice Point the registry at the role set that may make operational changes.
    /// @dev Owner-gated: repointing it is how a deployment turns delegation on or off.
    function setRoles(IArabixRoles newRoles) external onlyOwner {
        emit RolesChanged(address(roles), address(newRoles));
        roles = newRoles;
    }

    /// @notice Set the registrar allowed to create and extend records.
    function setRegistrar(address newRegistrar) external onlyOwner {
        if (newRegistrar == address(0)) revert ZeroAddress();
        emit RegistrarChanged(registrar, newRegistrar);
        registrar = newRegistrar;
    }

    /// @notice Set the canonical resolver whose records are cleared on reclaim.
    function setResolverContract(address newResolver) external onlyOwner {
        emit ResolverContractChanged(resolverContract, newResolver);
        resolverContract = newResolver;
    }

    /// @notice Set the grace window. Bounded to one year.
    function setGracePeriod(uint64 newGracePeriod) external onlyOwnerOrOperator {
        if (newGracePeriod > MAX_GRACE_PERIOD) revert InvalidGracePeriod(newGracePeriod);
        emit GracePeriodChanged(gracePeriod, newGracePeriod);
        gracePeriod = newGracePeriod;
    }

    /// @notice Set the minimum label length. Bounded by the normalization floor and the byte cap.
    function setMinLabelLength(uint256 newMinLabelLength) external onlyOwnerOrOperator {
        if (newMinLabelLength < NameUtils.MIN_LABEL_LENGTH || newMinLabelLength > MAX_LABEL_LENGTH) {
            revert InvalidMinLabelLength(newMinLabelLength);
        }
        emit MinLabelLengthChanged(minLabelLength, newMinLabelLength);
        minLabelLength = newMinLabelLength;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _requireCanonical(string memory label) private pure returns (string memory normalized, bytes32 labelhash) {
        (normalized, labelhash) = NameUtils.normalize(label);
        if (keccak256(bytes(normalized)) != keccak256(bytes(label))) revert NonCanonicalLabel();
    }

    function _expiredBeyondGrace(uint256 tokenId) private view returns (bool) {
        uint64 expiry = _records[tokenId].expiry;
        if (expiry == 0) return false;
        return block.timestamp > uint256(expiry) + gracePeriod;
    }

    function _addYears(uint64 base, uint64 term) private pure returns (uint64) {
        uint256 sum = uint256(base) + uint256(term) * SECONDS_PER_YEAR;
        if (sum > type(uint64).max) revert TermOverflow();
        return uint64(sum);
    }

    function _clearResolverRecords(uint256 tokenId) private {
        address resolver = resolverContract;
        if (resolver == address(0)) return;
        IArabixResolver(resolver).clear(bytes32(tokenId));
    }

    /// @dev The owner always keeps the power; the operator role only adds callers. A role can
    ///      never widen what a function does, only who may call it.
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
