/**
 * The exact read surface the SDK needs, taken from the deployed contract interfaces:
 * `contracts/src/interfaces/IArabixRegistry.sol`, `IArabixResolver.sol` and `IArabixNFT.sol`.
 *
 * Only reads are declared here. Resolution never writes, so the SDK has no signer surface.
 */

import { parseAbi } from "viem";

export const REGISTRY_ABI = parseAbi([
  "function available(string label) view returns (bool)",
  "function record(uint256 tokenId) view returns ((address resolver, uint64 expiry))",
  "function labelOf(uint256 tokenId) view returns (string)",
  "function tokenIdOf(string label) pure returns (uint256)",
  "function expired(uint256 tokenId) view returns (bool)",
  "function isActive(uint256 tokenId) view returns (bool)",
  "function isNameOperator(uint256 tokenId, address account) view returns (bool)",
  "function isAuthorizedForName(uint256 tokenId, address account) view returns (bool)",
  "function gracePeriod() view returns (uint64)",
  "function minLabelLength() view returns (uint256)",
  "function nft() view returns (address)",
  "function resolverContract() view returns (address)",
]);

export const RESOLVER_ABI = parseAbi([
  "function addr(bytes32 labelhash) view returns (address)",
  "function contenthash(bytes32 labelhash) view returns (bytes)",
  "function text(bytes32 labelhash, string key) view returns (string)",
  "function metadata(bytes32 labelhash, string key) view returns (string)",
  "function isResolvable(bytes32 labelhash) view returns (bool)",
]);

export const NFT_ABI = parseAbi([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function exists(uint256 tokenId) view returns (bool)",
  "function getApproved(uint256 tokenId) view returns (address)",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
]);

/**
 * Text keys read by default. `url` is what the Web2 gateway redirects to; the rest follow the
 * usual ENS-style conventions and are read only so a caller does not need a second round trip.
 */
export const DEFAULT_TEXT_KEYS = ["url", "email", "avatar", "description"] as const;

/** Metadata keys read by default. Empty: metadata is application-specific, so callers opt in. */
export const DEFAULT_METADATA_KEYS: readonly string[] = [];
