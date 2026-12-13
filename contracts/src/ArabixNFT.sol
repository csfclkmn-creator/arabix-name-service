// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

import {IArabixNFT} from "./interfaces/IArabixNFT.sol";

/// @title Arabix NFT
/// @notice ERC-721 ownership token for .arabix names. tokenId is the labelhash of the
///         normalized label, so ownership and the registry record share one identifier.
/// @dev Mint and burn are restricted to the registry. Transfers are ordinary ERC-721
///      transfers, which means OpenZeppelin clears the per-token approval on every transfer
///      and on burn, so a lapsed name cannot be re-registered carrying a stale approval.
///      Operator approvals (`setApprovalForAll`) belong to an account, not a token, so they
///      never survive to a new owner of a reclaimed name.
contract ArabixNFT is ERC721, Ownable2Step {
    using Strings for uint256;

    /// @notice Registry allowed to mint and burn. Set once during wiring, changeable by the owner.
    address public registry;

    string private _baseTokenURI;

    error ZeroAddress();
    error NotRegistry(address caller);

    event RegistryChanged(address indexed previousRegistry, address indexed newRegistry);
    event BaseURIChanged(string baseURI);

    constructor(address initialOwner) ERC721("Arabix Name Service", "ANS") Ownable(initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
    }

    modifier onlyRegistry() {
        if (msg.sender != registry) revert NotRegistry(msg.sender);
        _;
    }

    /// @notice Point the NFT at the registry that owns the name lifecycle.
    /// @dev Wiring step after deployment. In production the NFT owner should be a timelock or
    ///      the registry itself, because the owner can redirect minting rights.
    function setRegistry(address newRegistry) external onlyOwner {
        if (newRegistry == address(0)) revert ZeroAddress();
        emit RegistryChanged(registry, newRegistry);
        registry = newRegistry;
    }

    /// @notice Mint one name token. Registry only.
    /// @dev Deliberately `_mint`, not `_safeMint`: a receiver callback inside registration
    ///      would add a reentrancy surface to the money path for no benefit, since a name can
    ///      always be transferred with `safeTransferFrom` afterwards.
    function mint(address to, uint256 tokenId) external onlyRegistry {
        _mint(to, tokenId);
    }

    /// @notice Burn one name token. Registry only, used when a lapsed name is reclaimed.
    function burn(uint256 tokenId) external onlyRegistry {
        _burn(tokenId);
    }

    /// @notice True when the token has an owner.
    function exists(uint256 tokenId) public view returns (bool) {
        return _ownerOf(tokenId) != address(0);
    }

    /// @notice Metadata base URI, owner only.
    function setBaseURI(string calldata newBaseURI) external onlyOwner {
        _baseTokenURI = newBaseURI;
        emit BaseURIChanged(newBaseURI);
    }

    /// @notice Current metadata base URI.
    function baseURI() external view returns (string memory) {
        return _baseTokenURI;
    }

    /// @inheritdoc ERC721
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        if (bytes(_baseTokenURI).length == 0) return "";
        return string.concat(_baseTokenURI, tokenId.toString());
    }
}
