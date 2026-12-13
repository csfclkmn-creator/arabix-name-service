/**
 * IPFS retrieval for the gateway.
 *
 * The gateway does not run a node: it asks an operator-configured HTTP gateway for a CID. That
 * keeps the service small and makes the egress surface exactly one allowlisted destination
 * instead of a libp2p swarm. The price is trust: a path gateway returns the directory's index
 * file for a directory CID, and those bytes are not the block the CID addresses, so the gateway
 * reports `verified: "unverifiable"` rather than claiming a check it cannot perform. A raw block
 * CID is re-hashed and must match, or the content is refused.
 *
 * Guards, in the order they run:
 *
 * 1. the CID is parsed and re-serialised, so only canonical form reaches the URL;
 * 2. every path segment is validated, so no traversal reaches the upstream;
 * 3. the upstream URL is built from the configured base, never from request input;
 * 4. redirects are not followed blindly: a hop is allowed only to the same origin, still under
 *    the same CID, and at most twice;
 * 5. the body is capped while it is read, not after;
 * 6. the content type is filtered to a known-safe list.
 */

import { CID } from "multiformats/cid";
import { checkContent } from "@arabix/resolution";

import { isPrivateHost } from "./net.js";

export type ContentProblem =
  | "invalid-cid"
  | "invalid-path"
  | "upstream-error"
  | "timeout"
  | "too-large"
  | "redirect-refused"
  | "hash-mismatch";

export class ContentSourceError extends Error {
  readonly problem: ContentProblem;

  constructor(problem: ContentProblem, message: string, options: { cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ContentSourceError";
    this.problem = problem;
  }
}

export type Verification = "verified" | "unverifiable";

export interface FetchedContent {
  readonly cid: string;
  readonly path: readonly string[];
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly verified: Verification;
  readonly etag: string;
}

export interface ContentSource {
  fetch(cid: string, path: readonly string[]): Promise<FetchedContent>;
}

const MAX_PATH_SEGMENTS = 8;
const MAX_PATH_LENGTH = 512;
const SEGMENT = /^[A-Za-z0-9._~-]+$/;
const MAX_REDIRECTS = 2;

/** Parses a CID and returns its canonical string form. */
export function canonicalCid(raw: string): string {
  if (raw.length === 0 || raw.length > 128) {
    throw new ContentSourceError("invalid-cid", "CID length is out of range");
  }
  let cid: CID;
  try {
    cid = CID.parse(raw);
  } catch (cause) {
    throw new ContentSourceError("invalid-cid", "value is not a CID", { cause });
  }
  return cid.toString();
}

/**
 * Validates path segments from the request. Rejects traversal, empty segments, encoded
 * separators that survived decoding, over-long paths and characters the upstream does not need.
 */
export function validatePath(segments: readonly string[]): string[] {
  if (segments.length > MAX_PATH_SEGMENTS) {
    throw new ContentSourceError("invalid-path", "path has too many segments");
  }
  const cleaned: string[] = [];
  for (const segment of segments) {
    if (segment.length === 0) continue;
    if (segment === "." || segment === "..") {
      throw new ContentSourceError("invalid-path", "path contains a traversal segment");
    }
    if (segment.includes("/") || segment.includes("\\") || segment.includes("%") || segment.includes("\u0000")) {
      throw new ContentSourceError("invalid-path", "path segment contains a separator or escape");
    }
    if (!SEGMENT.test(segment)) {
      throw new ContentSourceError("invalid-path", "path segment contains an unsupported character");
    }
    cleaned.push(segment);
  }
  if (cleaned.join("/").length > MAX_PATH_LENGTH) {
    throw new ContentSourceError("invalid-path", "path is too long");
  }
  return cleaned;
}

const ALLOWED_TYPES = new Set([
  "text/html",
  "text/css",
  "text/plain",
  "text/javascript",
  "text/markdown",
  "text/xml",
  "application/javascript",
  "application/json",
  "application/ld+json",
  "application/xml",
  "application/pdf",
  "application/wasm",
  "application/octet-stream",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "font/woff",
  "font/woff2",
  "font/ttf",
  "font/otf",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "video/mp4",
  "video/webm",
]);

/** Keeps a safe type and a plain charset, and turns anything else into opaque bytes. */
export function sanitizeContentType(header: string | null): string {
  if (header === null) return "application/octet-stream";
  const [rawType, ...parameters] = header.split(";").map((part) => part.trim());
  const type = (rawType ?? "").toLowerCase();
  if (!ALLOWED_TYPES.has(type)) return "application/octet-stream";
  const charset = parameters
    .map((parameter) => parameter.toLowerCase())
    .find((parameter) => parameter.startsWith("charset="));
  if (charset === undefined) return type;
  const value = charset.slice("charset=".length);
  return /^[a-z0-9._-]{2,32}$/.test(value) ? `${type}; charset=${value}` : type;
}

export interface HttpContentSourceOptions {
  readonly gateways: readonly string[];
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly allowPrivateUpstreams: boolean;
  readonly fetchImpl?: typeof globalThis.fetch;
}

export class HttpIpfsContentSource implements ContentSource {
  readonly #gateways: readonly string[];
  readonly #timeoutMs: number;
  readonly #maxBytes: number;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: HttpContentSourceOptions) {
    if (options.gateways.length === 0) {
      throw new Error("HttpIpfsContentSource needs at least one gateway");
    }
    for (const gateway of options.gateways) {
      const host = new URL(gateway).hostname.toLowerCase();
      if (!options.allowPrivateUpstreams && isPrivateHost(host)) {
        throw new Error(`refusing private IPFS gateway host "${host}"`);
      }
    }
    this.#gateways = options.gateways.map((gateway) => gateway.replace(/\/+$/, ""));
    this.#timeoutMs = options.timeoutMs;
    this.#maxBytes = options.maxBytes;
    this.#fetch = options.fetchImpl ?? globalThis.fetch;
  }

  async fetch(cidInput: string, pathInput: readonly string[]): Promise<FetchedContent> {
    const cid = canonicalCid(cidInput);
    const path = validatePath(pathInput);
    const suffix = path.length === 0 ? "" : `/${path.join("/")}`;

    let lastError: ContentSourceError | null = null;
    for (const gateway of this.#gateways) {
      try {
        return await this.#fetchFrom(gateway, cid, path, suffix);
      } catch (error) {
        lastError =
          error instanceof ContentSourceError
            ? error
            : new ContentSourceError("upstream-error", "gateway request failed", { cause: error });
        // A malformed request will not succeed on another gateway either.
        if (lastError.problem === "invalid-cid" || lastError.problem === "invalid-path") throw lastError;
      }
    }

    throw lastError ?? new ContentSourceError("upstream-error", "no IPFS gateway is configured");
  }

  async #fetchFrom(gateway: string, cid: string, path: readonly string[], suffix: string): Promise<FetchedContent> {
    let current = `${gateway}/${cid}${suffix}`;
    const gatewayUrl = new URL(gateway);
    const origin = gatewayUrl.origin;
    // The gateway's own base path (often `/ipfs`) plus the CID: a redirect may move within it
    // and nowhere else.
    const basePath = gatewayUrl.pathname.replace(/\/+$/, "");
    const expectedPrefix = `${basePath}/${cid}`;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const url = new URL(current);
      if (url.origin !== origin) {
        throw new ContentSourceError("redirect-refused", "gateway redirected to a different origin");
      }
      if (!url.pathname.startsWith(expectedPrefix)) {
        throw new ContentSourceError("redirect-refused", "gateway redirected away from the requested CID");
      }

      const response = await this.#request(url.toString());

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (location === null) {
          throw new ContentSourceError("upstream-error", `gateway returned ${response.status} with no location`);
        }
        await response.body?.cancel();
        current = new URL(location, url).toString();
        continue;
      }

      if (response.status === 504 || response.status === 408) {
        await response.body?.cancel();
        throw new ContentSourceError("timeout", `gateway returned ${response.status}`);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new ContentSourceError("upstream-error", `gateway returned ${response.status}`);
      }

      const declared = Number(response.headers.get("content-length") ?? "0");
      if (Number.isFinite(declared) && declared > this.#maxBytes) {
        await response.body?.cancel();
        throw new ContentSourceError("too-large", `content is larger than ${this.#maxBytes} bytes`);
      }

      const body = await this.#readCapped(response);
      const contentType = sanitizeContentType(response.headers.get("content-type"));
      const check = await checkContent(cid, body);
      if (check === "mismatch") {
        throw new ContentSourceError("hash-mismatch", "bytes do not hash to the requested CID");
      }

      return {
        cid,
        path,
        body,
        contentType,
        verified: check === "verified" ? "verified" : "unverifiable",
        etag: `"${cid}${path.length === 0 ? "" : `/${path.join("/")}`}"`,
      };
    }

    throw new ContentSourceError("redirect-refused", "gateway redirected too many times");
  }

  async #request(url: string): Promise<Response> {
    try {
      return await this.#fetch(url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(this.#timeoutMs),
        headers: { accept: "*/*", "user-agent": "arabix-gateway/0.1" },
      });
    } catch (cause) {
      const name = cause instanceof Error ? cause.name : "";
      const timedOut = name === "TimeoutError" || name === "AbortError";
      throw new ContentSourceError(
        timedOut ? "timeout" : "upstream-error",
        timedOut ? `gateway timed out after ${this.#timeoutMs}ms` : "gateway request failed",
        { cause },
      );
    }
  }

  /** Reads the body with a hard ceiling, so a gateway that lies about content-length still
   * cannot exhaust memory. */
  async #readCapped(response: Response): Promise<Uint8Array> {
    if (response.body === null) return new Uint8Array(0);

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value === undefined) continue;
        total += value.byteLength;
        if (total > this.#maxBytes) {
          await reader.cancel();
          throw new ContentSourceError("too-large", `content is larger than ${this.#maxBytes} bytes`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return body;
  }
}
