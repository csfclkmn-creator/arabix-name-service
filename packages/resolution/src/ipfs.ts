/**
 * IPFS retrieval.
 *
 * Two fetchers ship here:
 *
 * - `HeliaContentFetcher` reads from a Helia node the caller controls. The node verifies every
 *   block it reads against its CID, so bytes it returns are content-addressed by construction.
 * - `HttpGatewayContentFetcher` reads from any HTTP gateway. It is the pragmatic option for a
 *   server or a browser, but it trusts the gateway for directory CIDs, so the SDK reports
 *   `verified: false` there instead of pretending otherwise.
 *
 * A CID is an address, not a promise of hosting. Content is only retrievable while some peer
 * pins it. See docs/resolution-sdk.md ("Pinning") before relying on a CID in production.
 */

import { CID } from "multiformats/cid";
import { sha256 } from "multiformats/hashes/sha2";
import { equals } from "multiformats/bytes";

import { IpfsError } from "./errors.js";

/** Options for a single retrieval. `path` selects a file inside a UnixFS directory. */
export interface FetchOptions {
  readonly path?: string;
}

/** Anything that can turn a CID string into bytes. */
export interface ContentFetcher {
  readonly name: string;
  fetch(cid: string, options?: FetchOptions): Promise<Uint8Array>;
}

export interface HttpGatewayFetcherOptions {
  /** Base URL of the gateway, for example `https://ipfs.example`. */
  readonly gatewayBase: string;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
  /** Refuse responses larger than this. Defaults to 4 MiB. */
  readonly maxBytes?: number;
}

/** Reads content through an HTTP gateway. No gateway is assumed: the caller names one. */
export class HttpGatewayContentFetcher implements ContentFetcher {
  readonly name: string;
  readonly #base: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #timeoutMs: number;
  readonly #maxBytes: number;

  constructor(options: HttpGatewayFetcherOptions) {
    if (options.gatewayBase.trim().length === 0) {
      throw new IpfsError("IPFS_GATEWAY_ERROR", "gatewayBase is empty");
    }
    this.name = `http-gateway:${options.gatewayBase}`;
    this.#base = options.gatewayBase.replace(/\/+$/, "");
    this.#fetch = options.fetchImpl ?? globalThis.fetch;
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#maxBytes = options.maxBytes ?? 4 * 1024 * 1024;
  }

  async fetch(cid: string, options?: FetchOptions): Promise<Uint8Array> {
    const suffix = options?.path === undefined ? "" : `/${options.path.replace(/^\/+/, "")}`;
    const url = `${this.#base}/${cid}${suffix}`;
    let response: Response;
    try {
      response = await this.#fetch(url, {
        signal: AbortSignal.timeout(this.#timeoutMs),
        headers: { accept: "*/*" },
      });
    } catch (cause) {
      throw new IpfsError("IPFS_GATEWAY_ERROR", `gateway request failed for ${cid}`, { cause, details: { url } });
    }

    if (!response.ok) {
      throw new IpfsError("IPFS_GATEWAY_ERROR", `gateway returned ${response.status} for ${cid}`, {
        details: { url, status: response.status },
      });
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > this.#maxBytes) {
      throw new IpfsError("IPFS_GATEWAY_ERROR", `response for ${cid} exceeds ${this.#maxBytes} bytes`, {
        details: { url, bytes: buffer.byteLength },
      });
    }
    return new Uint8Array(buffer);
  }
}

/** One entry handed to the UnixFS importer. */
export interface ImportEntry {
  readonly path: string;
  readonly content: Uint8Array;
}

/**
 * The slice of `@helia/unixfs` this SDK uses, kept narrow so a caller can inject any
 * UnixFS-compatible implementation. `cat` takes a CID only; reaching a file inside a directory
 * goes through `stat(cid, { path })`, which is how `@helia/unixfs` v8 exposes paths.
 */
export interface UnixfsApi {
  cat(cid: CID, options?: { readonly offset?: number; readonly length?: number }): AsyncIterable<Uint8Array>;
  stat?(cid: CID, options?: { readonly path?: string }): Promise<{ readonly cid: CID }>;
  addAll?(
    source: Iterable<ImportEntry> | AsyncIterable<ImportEntry>,
    options?: { readonly wrapWithDirectory?: boolean },
  ): AsyncIterable<{ readonly path: string; readonly cid: CID }>;
}

/** Reads from a Helia (or any UnixFS-compatible) node. */
export class HeliaContentFetcher implements ContentFetcher {
  readonly name: string;
  readonly #fs: UnixfsApi;

  constructor(fs: UnixfsApi, name = "helia") {
    this.#fs = fs;
    this.name = name;
  }

  async fetch(cidString: string, options?: FetchOptions): Promise<Uint8Array> {
    let cid: CID;
    try {
      cid = CID.parse(cidString);
    } catch (cause) {
      throw new IpfsError("IPFS_CONTENT_NOT_FOUND", `"${cidString}" is not a CID`, { cause });
    }

    let target = cid;
    if (options?.path !== undefined) {
      const path = options.path.replace(/^\/+/, "");
      if (this.#fs.stat === undefined) {
        throw new IpfsError("IPFS_CONTENT_NOT_FOUND", "this UnixFS implementation cannot resolve a path", {
          details: { cid: cidString, path },
        });
      }
      try {
        target = (await this.#fs.stat(cid, { path })).cid;
      } catch (cause) {
        throw new IpfsError("IPFS_CONTENT_NOT_FOUND", `no entry "${path}" in ${cidString}`, {
          cause,
          details: { cid: cidString, path },
        });
      }
    }

    const chunks: Uint8Array[] = [];
    try {
      for await (const chunk of this.#fs.cat(target)) {
        chunks.push(chunk);
      }
    } catch (cause) {
      throw new IpfsError("IPFS_CONTENT_NOT_FOUND", `no content for ${cidString}`, {
        cause,
        details: { cid: cidString, path: options?.path ?? null },
      });
    }

    const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }
}

export interface InMemoryIpfs {
  readonly fetcher: HeliaContentFetcher;
  readonly fs: UnixfsApi;
  /** Import a set of files as one directory and return the directory CID. */
  addDirectory(entries: readonly ImportEntry[]): Promise<string>;
  stop(): Promise<void>;
}

/**
 * Starts a local, in-memory IPFS node (no libp2p, no network) for tests, fixtures and demos.
 *
 * This is the honest way to demonstrate IPFS resolution without assuming that a public
 * gateway holds the content: the same node that imports the fixture serves it back.
 */
export async function createInMemoryIpfs(): Promise<InMemoryIpfs> {
  let createHeliaLight: typeof import("helia/light").createHeliaLight;
  let unixfs: typeof import("@helia/unixfs").unixfs;
  let MemoryBlockstore: typeof import("blockstore-core").MemoryBlockstore;
  let MemoryDatastore: typeof import("datastore-core/memory").MemoryDatastore;

  try {
    ({ createHeliaLight } = await import("helia/light"));
    ({ unixfs } = await import("@helia/unixfs"));
    ({ MemoryBlockstore } = await import("blockstore-core"));
    ({ MemoryDatastore } = await import("datastore-core/memory"));
  } catch (cause) {
    throw new IpfsError(
      "IPFS_UNAVAILABLE",
      "the optional helia, @helia/unixfs, blockstore-core and datastore-core packages are not installed",
      { cause },
    );
  }

  // `helia/light` has no libp2p and no block broker: the node can only serve blocks that are
  // already in its own blockstore, so this helper never touches the network.
  const node = createHeliaLight({
    blockstore: new MemoryBlockstore(),
    datastore: new MemoryDatastore(),
  });
  await node.start();

  const fs = unixfs(node) as unknown as UnixfsApi;

  return {
    fetcher: new HeliaContentFetcher(fs),
    fs,
    async addDirectory(entries) {
      if (fs.addAll === undefined) {
        throw new IpfsError("IPFS_UNAVAILABLE", "the injected UnixFS implementation cannot import files");
      }
      let root: string | null = null;
      for await (const result of fs.addAll(entries, { wrapWithDirectory: true })) {
        if (result.path === "") {
          root = result.cid.toString();
        }
      }
      if (root === null) {
        throw new IpfsError("IPFS_UNAVAILABLE", "the importer returned no root directory");
      }
      return root;
    },
    async stop() {
      await node.stop();
    },
  };
}

/** The result of comparing bytes to the CID they were requested by. */
export type ContentCheck = "verified" | "unverifiable" | "mismatch";

/**
 * Re-hashes bytes and compares them to the CID.
 *
 * Only a `raw` block can be checked this way. A `dag-pb` CID addresses a UnixFS DAG or
 * directory, whose bytes are not the content the gateway returned, so the honest answer there
 * is `unverifiable` rather than a false `verified`.
 */
export async function checkContent(cidString: string, bytes: Uint8Array): Promise<ContentCheck> {
  let cid: CID;
  try {
    cid = CID.parse(cidString);
  } catch (cause) {
    throw new IpfsError("IPFS_CONTENT_NOT_FOUND", `"${cidString}" is not a CID`, { cause });
  }

  if (cid.code !== 0x55) {
    return "unverifiable";
  }

  const digest = await sha256.digest(bytes);
  const computed = CID.createV1(0x55, digest);
  return equals(computed.multihash.bytes, cid.multihash.bytes) ? "verified" : "mismatch";
}
