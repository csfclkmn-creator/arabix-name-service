/**
 * The resolution client.
 *
 * `resolve()` answers one question: what does this name point at right now, according to the
 * chain? It reads the registry for existence, expiry and the resolver pointer, then the
 * resolver for the records, and it refuses to report records for a name that is not active.
 *
 * Expected states are results, not exceptions:
 *
 *   status: "unregistered" | "expired" | "resolved"
 *
 * Errors are reserved for bad input (`InvalidNameError`), unusable configuration
 * (`ConfigError`), failed chain reads (`RpcError`) and failed content retrieval (`IpfsError`).
 */

import { createPublicClient, http, type PublicClient, type Transport } from "viem";

import { DEFAULT_METADATA_KEYS, DEFAULT_TEXT_KEYS, NFT_ABI, REGISTRY_ABI, RESOLVER_ABI } from "./abi.js";
import { decodeContenthash } from "./contenthash.js";
import { ConfigError, ContenthashError, IpfsError, ResolutionError, RpcError } from "./errors.js";
import { checkContent, type ContentFetcher, type FetchOptions } from "./ipfs.js";
import { parseName, type ParsedName } from "./name.js";
import type {
  Address,
  ArabixChainConfig,
  Hex,
  ResolutionResult,
  ResolutionTargets,
  ResolverRecords,
  WebsiteContent,
} from "./types.js";

const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

export interface ArabixClientOptions {
  readonly chain: ArabixChainConfig;
  /** Override the HTTP transport, for example to add a provider, batching or a proxy. */
  readonly transport?: Transport;
  /** Text record keys to read. Defaults to `url`, `email`, `avatar`, `description`. */
  readonly textKeys?: readonly string[];
  /** Custom metadata keys to read. Defaults to none. */
  readonly metadataKeys?: readonly string[];
  /** Retries for transient RPC failures only (network errors, timeouts). Defaults to 2. */
  readonly retries?: number;
  /** Delay between retries in milliseconds. Defaults to 150. */
  readonly retryDelayMs?: number;
  /** Per-request timeout for the default HTTP transport, in milliseconds. */
  readonly timeoutMs?: number;
  /** Fetcher used by `fetchWebsite()`. Omitted means content retrieval is unavailable. */
  readonly content?: ContentFetcher;
}

function emptyRecords(): ResolverRecords {
  return {
    address: null,
    contenthash: null,
    content: null,
    contentIssue: null,
    text: {},
    metadata: {},
  };
}

function isTransient(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const transientNames = new Set([
    "HttpRequestError",
    "TimeoutError",
    "SocketError",
    "WebSocketRequestError",
    "InternalRpcError",
  ]);
  if (transientNames.has(error.name)) return true;
  return /ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|network/i.test(error.message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export class ArabixClient {
  readonly chain: ArabixChainConfig;
  readonly publicClient: PublicClient;
  readonly #textKeys: readonly string[];
  readonly #metadataKeys: readonly string[];
  readonly #attempts: number;
  readonly #retryDelayMs: number;
  readonly #content: ContentFetcher | undefined;
  #nftAddress: Address | null;

  constructor(options: ArabixClientOptions) {
    if (options.chain === undefined || options.chain.registry === undefined) {
      throw new ConfigError("chain.registry is required");
    }
    this.chain = options.chain;
    this.publicClient = createPublicClient({
      transport: options.transport ?? http(options.chain.rpcUrl, options.timeoutMs === undefined ? {} : { timeout: options.timeoutMs }),
    }) as PublicClient;
    this.#textKeys = options.textKeys ?? DEFAULT_TEXT_KEYS;
    this.#metadataKeys = options.metadataKeys ?? DEFAULT_METADATA_KEYS;
    this.#attempts = Math.max(1, (options.retries ?? 2) + 1);
    this.#retryDelayMs = options.retryDelayMs ?? 150;
    this.#content = options.content;
    this.#nftAddress = options.chain.nft ?? null;
  }

  static create(options: ArabixClientOptions): ArabixClient {
    return new ArabixClient(options);
  }

  /** The content fetcher in use, if any. */
  get contentFetcher(): ContentFetcher | undefined {
    return this.#content;
  }

  /** Resolves a name such as `doctor.arabix`. Throws `InvalidNameError` on bad input. */
  async resolve(name: string): Promise<ResolutionResult> {
    return this.resolveParsed(parseName(name));
  }

  /** Resolves a name that was already parsed and validated. */
  async resolveParsed(parsed: ParsedName): Promise<ResolutionResult> {
    const nft = await this.nftAddress();
    const registry = this.chain.registry;

    const [exists, record, gracePeriod, active, nowSeconds] = await Promise.all([
      this.read("nft.exists", () =>
        this.publicClient.readContract({
          address: nft,
          abi: NFT_ABI,
          functionName: "exists",
          args: [parsed.tokenId],
        }),
      ),
      this.read("registry.record", () =>
        this.publicClient.readContract({
          address: registry,
          abi: REGISTRY_ABI,
          functionName: "record",
          args: [parsed.tokenId],
        }),
      ),
      this.read("registry.gracePeriod", () =>
        this.publicClient.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "gracePeriod" }),
      ),
      this.read("registry.isActive", () =>
        this.publicClient.readContract({
          address: registry,
          abi: REGISTRY_ABI,
          functionName: "isActive",
          args: [parsed.tokenId],
        }),
      ),
      this.chainNowSeconds(),
    ]);

    const identity = {
      name: parsed.name,
      label: parsed.label,
      labelhash: parsed.labelhash,
      tokenId: parsed.tokenId,
    };

    if (!exists) {
      return { status: "unregistered", ...identity };
    }

    const expirySeconds = Number(record.expiry);
    const expiry = new Date(expirySeconds * 1000);
    const graceEndsAt = new Date((expirySeconds + Number(gracePeriod)) * 1000);

    const owner = await this.read("nft.ownerOf", () =>
      this.publicClient.readContract({
        address: nft,
        abi: NFT_ABI,
        functionName: "ownerOf",
        args: [parsed.tokenId],
      }),
    );

    if (!active) {
      return {
        status: "expired",
        ...identity,
        owner,
        expiry,
        graceEndsAt,
        inGrace: BigInt(nowSeconds) <= BigInt(expirySeconds) + gracePeriod,
      };
    }

    const pointer = record.resolver;
    const resolver = pointer === ZERO_ADDRESS ? (this.chain.resolver ?? null) : pointer;
    const records = resolver === null ? emptyRecords() : await this.readRecords(resolver, parsed.labelhash);

    // Re-check after the record reads. A name can expire between the two calls; if it did, the
    // records we just read were served for a name that is no longer allowed to resolve, so we
    // report the name as expired rather than returning them.
    const stillActive = await this.read("registry.isActive", () =>
      this.publicClient.readContract({
        address: registry,
        abi: REGISTRY_ABI,
        functionName: "isActive",
        args: [parsed.tokenId],
      }),
    );

    if (!stillActive) {
      return {
        status: "expired",
        ...identity,
        owner,
        expiry,
        graceEndsAt,
        inGrace: BigInt(nowSeconds) <= BigInt(expirySeconds) + gracePeriod,
      };
    }

    return {
      status: "resolved",
      ...identity,
      owner,
      expiry,
      graceEndsAt,
      resolver,
      records,
    };
  }

  /**
   * Reads the records of a live name, with the same expiry gate as `resolve()`. Useful when a
   * caller only needs one record type, or needs extra text keys after a first resolution.
   */
  async getRecords(
    name: string,
    options: { readonly textKeys?: readonly string[]; readonly metadataKeys?: readonly string[] } = {},
  ): Promise<ResolverRecords> {
    const parsed = parseName(name);
    const result = await this.resolveParsed(parsed);
    if (result.status === "unregistered") {
      throw new ResolutionError("NAME_NOT_FOUND", `${parsed.name} is not registered`);
    }
    if (result.status === "expired") {
      throw new ResolutionError("NAME_EXPIRED", `${parsed.name} expired on ${result.expiry.toISOString()}`);
    }
    if (result.resolver === null) {
      throw new ResolutionError("NO_RESOLVER", `${parsed.name} has no resolver`);
    }

    const extraText = options.textKeys ?? [];
    const extraMetadata = options.metadataKeys ?? [];
    if (extraText.length === 0 && extraMetadata.length === 0) {
      return result.records;
    }

    const records = await this.readRecords(result.resolver, parsed.labelhash, {
      textKeys: [...new Set([...this.#textKeys, ...extraText])],
      metadataKeys: [...new Set([...this.#metadataKeys, ...extraMetadata])],
    });
    return records;
  }

  /**
   * Fetches the content behind a resolved name's content hash and checks it where the CID
   * allows a check. Refuses expired and unregistered names outright.
   */
  async fetchWebsite(result: ResolutionResult, options: FetchOptions = {}): Promise<WebsiteContent> {
    if (result.status === "unregistered") {
      throw new ResolutionError("NAME_NOT_FOUND", `${result.name} is not registered`);
    }
    if (result.status === "expired") {
      throw new ResolutionError(
        "NAME_EXPIRED",
        `${result.name} expired on ${result.expiry.toISOString()}; records are not served after expiry`,
      );
    }
    if (result.resolver === null) {
      throw new ResolutionError("NO_RESOLVER", `${result.name} has no resolver`);
    }
    if (this.#content === undefined) {
      throw new IpfsError(
        "IPFS_UNAVAILABLE",
        "no content fetcher configured; pass `content` to the client to retrieve IPFS content",
      );
    }
    if (result.records.contentIssue !== null) {
      throw new ContenthashError("MALFORMED_CONTENTHASH", result.records.contentIssue.message);
    }

    const content = result.records.content;
    if (content === null) {
      throw new ResolutionError("MISSING_RECORD", `${result.name} has no content hash`);
    }
    if (content.codec !== "ipfs" || content.cid === null) {
      throw new ContenthashError(
        "UNSUPPORTED_CONTENTHASH",
        `content hash codec "${content.codec}" cannot be fetched as an IPFS website`,
      );
    }

    const fetcher = this.#content;

    // A website is usually a UnixFS directory, so a bare `cat` of the CID fails with "this is a
    // directory". Try the requested path first, then `index.html`, which is the same default a
    // path gateway applies. Each attempt reports its own failure; the last one is rethrown.
    const paths: readonly (string | undefined)[] =
      options.path === undefined ? [undefined, "index.html"] : [options.path];

    let bytes: Uint8Array | null = null;
    let lastError: unknown;
    for (const path of paths) {
      try {
        bytes = await fetcher.fetch(content.cid, path === undefined ? undefined : { path });
        break;
      } catch (error) {
        lastError = error;
      }
    }

    if (bytes === null) {
      throw lastError instanceof Error
        ? lastError
        : new IpfsError("IPFS_CONTENT_NOT_FOUND", `no content for ${content.cid}`);
    }

    const check = await checkContent(content.cid, bytes);
    if (check === "mismatch") {
      throw new IpfsError("IPFS_HASH_MISMATCH", `bytes returned for ${content.cid} do not hash to that CID`, {
        details: { cid: content.cid, source: fetcher.name },
      });
    }

    return {
      cid: content.cid,
      bytes,
      text: decodeUtf8(bytes),
      verified: check === "verified",
      source: fetcher.name,
    };
  }

  /** The three destinations a name offers, with missing ones as null. */
  static targets(result: ResolutionResult): ResolutionTargets {
    if (result.status !== "resolved") {
      return { address: null, websiteUrl: null, contentUri: null, contentCid: null };
    }
    return {
      address: result.records.address,
      websiteUrl: result.records.text["url"] ?? null,
      contentUri: result.records.content?.uri ?? null,
      contentCid: result.records.content?.cid ?? null,
    };
  }

  /** Address of `ArabixNFT`, from config or from `registry.nft()`. */
  async nftAddress(): Promise<Address> {
    if (this.#nftAddress !== null) {
      return this.#nftAddress;
    }
    const address = await this.read("registry.nft", () =>
      this.publicClient.readContract({ address: this.chain.registry, abi: REGISTRY_ABI, functionName: "nft" }),
    );
    if (address === ZERO_ADDRESS) {
      throw new ConfigError("registry.nft() returned the zero address");
    }
    this.#nftAddress = address;
    return address;
  }

  private async readRecords(
    resolver: Address,
    labelhash: Hex,
    keys: { readonly textKeys: readonly string[]; readonly metadataKeys: readonly string[] } = {
      textKeys: this.#textKeys,
      metadataKeys: this.#metadataKeys,
    },
  ): Promise<ResolverRecords> {
    const [address, contenthash, textValues, metadataValues] = await Promise.all([
      this.read("resolver.addr", () =>
        this.publicClient.readContract({
          address: resolver,
          abi: RESOLVER_ABI,
          functionName: "addr",
          args: [labelhash],
        }),
      ),
      this.read("resolver.contenthash", () =>
        this.publicClient.readContract({
          address: resolver,
          abi: RESOLVER_ABI,
          functionName: "contenthash",
          args: [labelhash],
        }),
      ),
      Promise.all(
        keys.textKeys.map((key) =>
          this.read(`resolver.text(${key})`, () =>
            this.publicClient.readContract({
              address: resolver,
              abi: RESOLVER_ABI,
              functionName: "text",
              args: [labelhash, key],
            }),
          ),
        ),
      ),
      Promise.all(
        keys.metadataKeys.map((key) =>
          this.read(`resolver.metadata(${key})`, () =>
            this.publicClient.readContract({
              address: resolver,
              abi: RESOLVER_ABI,
              functionName: "metadata",
              args: [labelhash, key],
            }),
          ),
        ),
      ),
    ]);

    const text: Record<string, string> = {};
    keys.textKeys.forEach((key, index) => {
      const value = textValues[index];
      if (value !== undefined && value.length > 0) {
        text[key] = value;
      }
    });

    const metadata: Record<string, string> = {};
    keys.metadataKeys.forEach((key, index) => {
      const value = metadataValues[index];
      if (value !== undefined && value.length > 0) {
        metadata[key] = value;
      }
    });

    const storedContenthash = contenthash === "0x" ? null : (contenthash as Hex);
    let content = null;
    let contentIssue = null;
    if (storedContenthash !== null) {
      try {
        content = decodeContenthash(storedContenthash);
      } catch (error) {
        contentIssue = {
          code: error instanceof ContenthashError ? error.code : "MALFORMED_CONTENTHASH",
          message: error instanceof Error ? error.message : String(error),
        };
      }
    }

    return {
      address: address === ZERO_ADDRESS ? null : address,
      contenthash: storedContenthash,
      content,
      contentIssue,
      text,
      metadata,
    };
  }

  /**
   * The chain's own notion of "now", taken from the latest block.
   *
   * `inGrace` has to agree with the registry, which compares against `block.timestamp`. A
   * caller's wall clock can drift from the chain, so the block time wins; if the block cannot be
   * read, the local clock is used as a fallback and the authoritative gate stays `isActive`,
   * which is always answered by the chain.
   */
  private async chainNowSeconds(): Promise<number> {
    try {
      const block = (await this.publicClient.request({
        method: "eth_getBlockByNumber",
        params: ["latest", false],
      } as never)) as { timestamp?: Hex } | null;
      if (block !== null && typeof block.timestamp === "string") {
        return Number(BigInt(block.timestamp));
      }
    } catch {
      // Fall through to the local clock.
    }
    return Math.floor(Date.now() / 1000);
  }

  /** Runs one chain read, retrying only transient failures, and wraps failures as `RpcError`. */
  private async read<T>(operation: string, fn: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.#attempts; attempt++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        const retryable = isTransient(error) && attempt < this.#attempts;
        if (retryable) {
          await sleep(this.#retryDelayMs);
          continue;
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new RpcError(`chain read "${operation}" failed: ${message}`, attempt, {
          cause: error,
          details: { operation, chainId: this.chain.chainId, registry: this.chain.registry },
        });
      }
    }
    throw new RpcError(`chain read "${operation}" failed`, this.#attempts, { cause: lastError });
  }
}
