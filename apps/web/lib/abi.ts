/**
 * Contract ABIs, transcribed from `contracts/src/interfaces/*.sol` and the implementations.
 *
 * Every read and write the app performs goes through one of these objects, so a UI action can
 * always be traced to a contract function. Nothing here is invented: if a capability is not in
 * the deployed contracts (a first-party marketplace, for example) it has no ABI entry and the
 * UI says so instead of pretending.
 */

import { parseAbi, parseAbiItem } from "viem";

/** ArabixRegistry: lifecycle state, resolver pointer and the authorization answers. */
export const registryAbi = parseAbi([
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
  "function registrar() view returns (address)",
  "function resolverContract() view returns (address)",
  "function setResolver(uint256 tokenId, address resolver)",
  "event Registered(uint256 indexed tokenId, string label, address indexed owner, uint64 expiry, uint256 paid)",
  "event Renewed(uint256 indexed tokenId, string label, uint64 expiry, uint256 paid)",
  "event ResolverChanged(uint256 indexed tokenId, address indexed resolver)",
  "event Reclaimed(uint256 indexed tokenId, string label, address indexed newOwner)",
  "event RegistrarChanged(address indexed previousRegistrar, address indexed newRegistrar)",
  "event ResolverContractChanged(address indexed previousResolver, address indexed newResolver)",
  "event GracePeriodChanged(uint64 previousGracePeriod, uint64 newGracePeriod)",
  "event MinLabelLengthChanged(uint256 previousMinLabelLength, uint256 newMinLabelLength)",
  "error ZeroAddress()",
  "error NotRegistrar(address caller)",
  "error InvalidTerm(uint64 termYears)",
  "error NonCanonicalLabel()",
  "error LabelTooShort(uint256 length, uint256 minimum)",
  "error NameUnavailable(string label)",
  "error NotRenewable(string label)",
  "error NotAuthorized()",
  "error InvalidGracePeriod(uint64 gracePeriod)",
  "error InvalidMinLabelLength(uint256 minLabelLength)",
  "error TermOverflow()",
]);

/** ArabixRegistrar: the only payable contract, and the only lifecycle writer. */
export const registrarAbi = parseAbi([
  "function registerWithToken(string label, address owner, address resolver, uint64 termYears, uint256 maxAmount) returns (uint256 tokenId)",
  "function renewWithToken(string label, uint64 termYears, uint256 maxAmount) returns (uint64 expiry)",
  "function tokenPriceOf(string label, uint64 termYears) view returns (address token, uint256 amount)",
  "function paymentToken() view returns (address)",
  "function tokenTreasury() view returns (address)",
  "function tokenPriceOracle() view returns (address)",
  "event TokenPaymentCollected(uint256 indexed tokenId, address indexed payer, address indexed token, uint256 fee)",
  "event TokenRailChanged(address indexed previousToken, address indexed newToken, address priceOracle, address treasury)",
  "error TokenRailNotConfigured()",
  "error TokenPriceZero()",
  "error AmountExceedsMax(uint256 required, uint256 maxAmount)",
  "error InsufficientAllowance(uint256 required, uint256 available)",
  "function register(string label, address owner, address resolver, uint64 termYears) payable returns (uint256 tokenId)",
  "function renew(string label, uint64 termYears) payable returns (uint64 expiry)",
  "function priceOf(string label, uint64 termYears) view returns (uint256 amount)",
  "function registry() view returns (address)",
  "function priceOracle() view returns (address)",
  "function treasury() view returns (address)",
  "function MIN_TERM_YEARS() view returns (uint64)",
  "function MAX_TERM_YEARS() view returns (uint64)",
  "event PaymentCollected(uint256 indexed tokenId, address indexed payer, uint256 fee, uint256 refund)",
  "event PriceOracleChanged(address indexed previousOracle, address indexed newOracle)",
  "event TreasuryChanged(address indexed previousTreasury, address indexed newTreasury)",
  "event RegistryChanged(address indexed previousRegistry, address indexed newRegistry)",
  "error ZeroAddress()",
  "error InvalidTerm(uint64 termYears)",
  "error RegistryNotSet()",
  "error OracleNotSet()",
  "error TreasuryNotSet()",
  "error Underpaid(uint256 required, uint256 sent)",
  "error NotAuthorizedToRenew(uint256 tokenId)",
  "error NameExpired(uint256 tokenId)",
  "error RefundFailed(address to, uint256 amount)",
]);

/** ArabixNFT: standard ERC-721 plus the registry-gated mint/burn surface. */
export const nftAbi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function balanceOf(address owner) view returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function getApproved(uint256 tokenId) view returns (address)",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
  "function approve(address to, uint256 tokenId)",
  "function setApprovalForAll(address operator, bool approved)",
  "function transferFrom(address from, address to, uint256 tokenId)",
  "function safeTransferFrom(address from, address to, uint256 tokenId)",
  "function exists(uint256 tokenId) view returns (bool)",
  "function registry() view returns (address)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
  "event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId)",
  "event ApprovalForAll(address indexed owner, address indexed operator, bool approved)",
  "error ZeroAddress()",
  "error NotRegistry(address caller)",
]);

/** ArabixResolver: records, gated on the registry's live-ownership answer. */
export const resolverAbi = parseAbi([
  "function addr(bytes32 labelhash) view returns (address)",
  "function contenthash(bytes32 labelhash) view returns (bytes)",
  "function text(bytes32 labelhash, string key) view returns (string)",
  "function metadata(bytes32 labelhash, string key) view returns (string)",
  "function isResolvable(bytes32 labelhash) view returns (bool)",
  "function setAddr(bytes32 labelhash, address value)",
  "function setContenthash(bytes32 labelhash, bytes value)",
  "function setText(bytes32 labelhash, string key, string value)",
  "function setMetadata(bytes32 labelhash, string key, string value)",
  "function registry() view returns (address)",
  "function MAX_RECORDS_PER_NAME() view returns (uint256)",
  "event AddrChanged(bytes32 indexed labelhash, address addr)",
  "event ContenthashChanged(bytes32 indexed labelhash, bytes contenthash)",
  "event TextChanged(bytes32 indexed labelhash, string indexed key, string value)",
  "event MetadataChanged(bytes32 indexed labelhash, string indexed key, string value)",
  "event RecordsCleared(bytes32 indexed labelhash)",
  "error ZeroAddress()",
  "error NotAuthorized()",
  "error NotRegistry(address caller)",
  "error TooManyRecords(uint256 count)",
]);

/** ArabixTreasury: custody of fees. Read-only in this app; withdrawals are owner-gated. */
export const treasuryAbi = parseAbi([
  "function balance() view returns (uint256)",
  "function owner() view returns (address)",
  "event Deposited(address indexed from, uint256 amount)",
  "event Withdrawn(address indexed to, uint256 amount)",
]);

/** ArabixPriceOracle: the annual price schedule the registrar quotes from. */
export const oracleAbi = parseAbi([
  "function price(string normalizedLabel, uint64 termYears) view returns (uint256 amount)",
  "function priceOf(string normalizedLabel, uint64 termYears) view returns (uint256 amount)",
  "function price3Chars() view returns (uint256)",
  "function price4Chars() view returns (uint256)",
  "function price5PlusChars() view returns (uint256)",
  "function lengthPrice(uint256 length) view returns (uint256)",
  "event TierPricesUpdated(uint256 price3Chars, uint256 price4Chars, uint256 price5PlusChars)",
  "event LengthPriceUpdated(uint256 indexed length, uint256 pricePerYear)",
]);

/** ERC-20: the payment rail reads balances, allowances and the token's own scale. */
export const erc20Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "event Approval(address indexed owner, address indexed spender, uint256 value)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
]);

/** ArabixUSDPriceOracle: the annual USD schedule the token rail quotes from. */
export const usdOracleAbi = parseAbi([
  "function price(string normalizedLabel, uint64 termYears) view returns (uint256 amount)",
  "function priceOf(string normalizedLabel, uint64 termYears) view returns (uint256 amount)",
  "function decimals() view returns (uint8)",
  "function price3Chars() view returns (uint256)",
  "function price4Chars() view returns (uint256)",
  "function price5Chars() view returns (uint256)",
  "function price6PlusChars() view returns (uint256)",
  "function lengthPrice(uint256 length) view returns (uint256)",
  "function annualPriceOf(uint256 length) view returns (uint256)",
  "event TierPricesUpdated(uint256 price3Chars, uint256 price4Chars, uint256 price5Chars, uint256 price6PlusChars)",
  "event LengthPriceUpdated(uint256 indexed length, uint256 pricePerYear)",
]);

/** ArabixTokenTreasury: fee custody for the ERC-20 rail. Read-only in this app. */
export const tokenTreasuryAbi = parseAbi([
  "function balanceOf(address token) view returns (uint256)",
  "function heldBalance(address token) view returns (uint256)",
  "function isTokenAllowed(address token) view returns (bool)",
  "function isCollector(address account) view returns (bool)",
  "event TokenDeposited(address indexed token, address indexed from, uint256 amount)",
  "event TokenWithdrawn(address indexed token, address indexed to, uint256 amount)",
]);

/** ArabixMarketplace: non-custodial listings settled in an accepted ERC-20. */
export const marketplaceAbi = parseAbi([
  "function list(uint256 tokenId, address token, uint256 price, uint64 expiresAt)",
  "function updateListing(uint256 tokenId, uint256 price, uint64 expiresAt)",
  "function delist(uint256 tokenId)",
  "function buy(uint256 tokenId, uint256 maxPrice) returns (uint256 paid)",
  "function prune(uint256 tokenId)",
  "function listingOf(uint256 tokenId) view returns ((address seller, address token, uint128 price, uint64 expiresAt, uint64 listedAt, uint16 feeBps))",
  "function isListingLive(uint256 tokenId) view returns (bool)",
  "function quoteSale(uint256 tokenId) view returns (uint256 price, uint256 fee, uint256 sellerProceeds, uint16 feeBps)",
  "function effectiveFeeBps(uint256 tokenId) view returns (uint16)",
  "function feeBps() view returns (uint16)",
  "function MAX_FEE_BPS() view returns (uint16)",
  "function nft() view returns (address)",
  "function registry() view returns (address)",
  "function treasury() view returns (address)",
  "event Listed(uint256 indexed tokenId, address indexed seller, address indexed token, uint256 price, uint64 expiresAt)",
  "event ListingUpdated(uint256 indexed tokenId, uint256 price, uint64 expiresAt)",
  "event Delisted(uint256 indexed tokenId, address indexed seller)",
  "event ListingPruned(uint256 indexed tokenId, address indexed seller, uint8 reason)",
  "event Sold(uint256 indexed tokenId, address indexed seller, address indexed buyer, address token, uint256 price, uint256 fee, uint256 sellerProceeds)",
  "event FeeUpdated(uint16 previousFeeBps, uint16 newFeeBps)",
  "error NotListed(uint256 tokenId)",
  "error NotNameOwner(uint256 tokenId, address caller)",
  "error NotListingSeller(uint256 tokenId, address caller)",
  "error NameNotActive(uint256 tokenId)",
  "error ListingExpired(uint256 tokenId, uint64 expiresAt)",
  "error InvalidListingExpiry(uint64 expiresAt)",
  "error ListingOutlivesName(uint64 expiresAt, uint64 nameExpiry)",
  "error InvalidPrice(uint256 price)",
  "error MarketplaceNotApproved(uint256 tokenId)",
  "error TokenNotAccepted(address token)",
  "error PriceAboveMax(uint256 price, uint256 maxPrice)",
  "error SellerNoLongerOwner(uint256 tokenId, address seller)",
  "error CannotBuyOwnListing()",
  "error FeeTooHigh(uint16 feeBps)",
  "error NotPrunable(uint256 tokenId)",
  "error TransferMismatch(uint256 declared, uint256 received)",
]);

/** Text record keys the resolver UI offers, matching the SDK's default read set. */
export const TEXT_RECORD_KEYS = ["url", "email", "avatar", "description"] as const;

/**
 * Event items, exported separately so log queries are typed against one event instead of the
 * union of every event in a contract ABI. `getLogs({ event, args })` then checks the filter
 * against the exact indexed parameters of that event.
 */
export const registryRegistered = parseAbiItem(
  "event Registered(uint256 indexed tokenId, string label, address indexed owner, uint64 expiry, uint256 paid)",
);
export const registryRenewed = parseAbiItem("event Renewed(uint256 indexed tokenId, string label, uint64 expiry, uint256 paid)");
export const registryReclaimed = parseAbiItem("event Reclaimed(uint256 indexed tokenId, string label, address indexed newOwner)");
export const registryResolverChanged = parseAbiItem("event ResolverChanged(uint256 indexed tokenId, address indexed resolver)");
export const registrarPaymentCollected = parseAbiItem(
  "event PaymentCollected(uint256 indexed tokenId, address indexed payer, uint256 fee, uint256 refund)",
);
export const nftTransfer = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)");
export const resolverTextChanged = parseAbiItem("event TextChanged(bytes32 indexed labelhash, string indexed key, string value)");
export const resolverAddrChanged = parseAbiItem("event AddrChanged(bytes32 indexed labelhash, address addr)");
export const resolverContenthashChanged = parseAbiItem("event ContenthashChanged(bytes32 indexed labelhash, bytes contenthash)");
export const resolverMetadataChanged = parseAbiItem("event MetadataChanged(bytes32 indexed labelhash, string indexed key, string value)");
export const resolverRecordsCleared = parseAbiItem("event RecordsCleared(bytes32 indexed labelhash)");
export const registrarTokenPayment = parseAbiItem(
  "event TokenPaymentCollected(uint256 indexed tokenId, address indexed payer, address indexed token, uint256 fee)",
);
export const marketplaceListed = parseAbiItem(
  "event Listed(uint256 indexed tokenId, address indexed seller, address indexed token, uint256 price, uint64 expiresAt)",
);
export const marketplaceListingUpdated = parseAbiItem(
  "event ListingUpdated(uint256 indexed tokenId, uint256 price, uint64 expiresAt)",
);
export const marketplaceDelisted = parseAbiItem("event Delisted(uint256 indexed tokenId, address indexed seller)");
export const marketplaceListingPruned = parseAbiItem(
  "event ListingPruned(uint256 indexed tokenId, address indexed seller, uint8 reason)",
);
export const marketplaceSold = parseAbiItem(
  "event Sold(uint256 indexed tokenId, address indexed seller, address indexed buyer, address token, uint256 price, uint256 fee, uint256 sellerProceeds)",
);
