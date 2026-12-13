/**
 * Arabix Web3 resolution SDK.
 *
 * Resolves a `.arabix` name to a wallet address, an IPFS website or a conventional URL, using
 * the registry and resolver contracts as the only source of truth.
 */

export { ArabixClient, type ArabixClientOptions } from "./client.js";
export { DEFAULT_METADATA_KEYS, DEFAULT_TEXT_KEYS, NFT_ABI, REGISTRY_ABI, RESOLVER_ABI } from "./abi.js";
export {
  ARABIX_SUFFIX,
  ARABIX_TLD,
  MAX_LABEL_LENGTH,
  MIN_LABEL_LENGTH,
  isArabixName,
  labelhashOf,
  normalizeLabel,
  parseName,
  tokenIdOf,
  tryParseName,
  type Labelhash,
  type ParsedName,
} from "./name.js";
export {
  CODEC_IPFS_NS,
  CODEC_IPNS_NS,
  CODEC_SWARM_FEED,
  CODEC_SWARM_MANIFEST,
  decodeContenthash,
  encodeIpfsContenthash,
  isIpfsContenthash,
} from "./contenthash.js";
export {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_RPC_URL,
  baseSepoliaConfig,
  configFromEnv,
  defineChainConfig,
  type ChainConfigInput,
} from "./chains.js";
export {
  HeliaContentFetcher,
  HttpGatewayContentFetcher,
  checkContent,
  createInMemoryIpfs,
  type ContentCheck,
  type ContentFetcher,
  type HttpGatewayFetcherOptions,
  type ImportEntry,
  type InMemoryIpfs,
  type UnixfsApi,
} from "./ipfs.js";
export {
  ArabixError,
  ConfigError,
  ContenthashError,
  InvalidNameError,
  IpfsError,
  ResolutionError,
  RpcError,
  describeError,
  isArabixError,
  type ArabixErrorCode,
  type ArabixErrorOptions,
} from "./errors.js";
export type {
  Address,
  ArabixChainConfig,
  ContentCodec,
  DecodedContent,
  ExpiredResolution,
  Hex,
  NameIdentity,
  RecordIssue,
  ResolutionResult,
  ResolutionTargets,
  ResolvedResolution,
  ResolverRecords,
  UnregisteredResolution,
  WebsiteContent,
} from "./types.js";
