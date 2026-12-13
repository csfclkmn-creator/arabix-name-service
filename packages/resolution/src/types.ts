/** Public types for the Arabix resolution SDK. */

export type Address = `0x${string}`;
export type Hex = `0x${string}`;

/** Where the registry and resolver live on a given chain. */
export interface ArabixChainConfig {
  readonly chainId: number;
  readonly rpcUrl: string;
  /** Address of `ArabixRegistry`. */
  readonly registry: Address;
  /**
   * Canonical resolver to fall back on when a record has no resolver pointer set. The
   * per-record pointer always wins; this is only used when it is the zero address.
   */
  readonly resolver?: Address;
  /** Address of `ArabixNFT`. Read from `registry.nft()` when omitted. */
  readonly nft?: Address;
}

/** Identity of a parsed name: what the chain keys everything by. */
export interface NameIdentity {
  readonly name: string;
  readonly label: string;
  readonly labelhash: Hex;
  readonly tokenId: bigint;
}

export type ContentCodec = "ipfs" | "ipns" | "swarm" | "unknown";

/** A decoded EIP-1577 content hash. */
export interface DecodedContent {
  readonly codec: ContentCodec;
  /** The raw multicodec value, for example `0xe3` for `ipfs-ns`. */
  readonly codecCode: number;
  /** The CID string when the record holds an IPFS CID, otherwise null. */
  readonly cid: string | null;
  /** A URI the record points at (`ipfs://...`, `ipns://...`) when one can be built. */
  readonly uri: string | null;
  /** The stored bytes, unchanged. */
  readonly raw: Hex;
}

/** Why a stored content hash could not be turned into a target. */
export interface RecordIssue {
  readonly code: string;
  readonly message: string;
}

/** Everything the resolver holds for one name. */
export interface ResolverRecords {
  readonly address: Address | null;
  readonly contenthash: Hex | null;
  readonly content: DecodedContent | null;
  /** Set when `contenthash` is present but undecodable or of an unsupported codec. */
  readonly contentIssue: RecordIssue | null;
  readonly text: Readonly<Record<string, string>>;
  readonly metadata: Readonly<Record<string, string>>;
}

/** A name that was never registered, or whose registration has been reclaimed. */
export interface UnregisteredResolution extends NameIdentity {
  readonly status: "unregistered";
}

/**
 * A registered name past its expiry. The chain still holds the owner and the records, but the
 * resolver refuses to serve them, so the SDK reports no targets.
 */
export interface ExpiredResolution extends NameIdentity {
  readonly status: "expired";
  readonly owner: Address;
  readonly expiry: Date;
  readonly graceEndsAt: Date;
  /** True while the name can still be renewed by its owner (local clock; see the docs). */
  readonly inGrace: boolean;
}

/** A live name. Records are only read while the name is active. */
export interface ResolvedResolution extends NameIdentity {
  readonly status: "resolved";
  readonly owner: Address;
  readonly expiry: Date;
  readonly graceEndsAt: Date;
  /** The resolver the registry points at, or the configured canonical resolver. */
  readonly resolver: Address | null;
  readonly records: ResolverRecords;
}

export type ResolutionResult = UnregisteredResolution | ExpiredResolution | ResolvedResolution;

/** Content retrieved for a name's content hash. */
export interface WebsiteContent {
  readonly cid: string;
  readonly bytes: Uint8Array;
  readonly text: string | null;
  /**
   * True when the bytes were checked against the CID. A directory CID served by an HTTP
   * gateway cannot be re-hashed, because the gateway returns the directory's index file
   * rather than the directory block itself.
   */
  readonly verified: boolean;
  /** Which fetcher produced the bytes, for logs and debugging. */
  readonly source: string;
}

/** The three destinations a name can offer. Any of them may be absent. */
export interface ResolutionTargets {
  /** Wallet address record. */
  readonly address: Address | null;
  /** Conventional website from the `url` text record. */
  readonly websiteUrl: string | null;
  /** Decentralized website from the content hash. */
  readonly contentUri: string | null;
  readonly contentCid: string | null;
}
