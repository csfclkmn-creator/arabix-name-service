/**
 * Name resolution: what does this label point at, right now?
 *
 * The chain is the only source of truth. The previous skeleton read a PostgreSQL cache that an
 * indexer fills, which cannot answer the two questions that matter most to a gateway: is the name
 * live *now*, and may its records be served *now*. A cache row says what was true when the
 * indexer last ran. `ArabixClient.resolve()` asks the registry (`isActive`, `record`) and the
 * resolver directly, and the contracts themselves refuse records for an expired name, so the
 * gateway inherits that answer instead of re-deriving it from a timestamp it might get wrong.
 *
 * The cache in front of it is a latency and load optimisation only. Every entry's deadline is
 * capped at the name's expiry, so a cached answer cannot outlive the name it describes.
 */

import type { ResolutionResult } from "@arabix/resolution";

import { SingleFlight, TtlCache, type TtlCacheStats } from "./cache.js";

/** What the gateway needs to know about a name, and nothing else. */
export type NameState =
  | { readonly kind: "unregistered"; readonly label: string }
  | {
      readonly kind: "expired";
      readonly label: string;
      readonly expiry: Date;
      readonly graceEndsAt: Date;
      readonly inGrace: boolean;
    }
  | {
      readonly kind: "active";
      readonly label: string;
      readonly expiry: Date;
      /** The IPFS CID the name's content hash points at, when it has one this gateway serves. */
      readonly contentCid: string | null;
      /** Why a present content hash cannot be served, when that is the case. */
      readonly contentProblem: string | null;
      /** The `url` text record, exactly as stored. Validation happens before any redirect. */
      readonly websiteUrl: string | null;
    };

export interface NameResolver {
  resolve(label: string): Promise<NameState>;
}

/** The slice of `ArabixClient` this module needs, so tests can stand in for the chain. */
export interface ResolutionSource {
  resolve(name: string): Promise<ResolutionResult>;
}

export class ChainNameResolver implements NameResolver {
  readonly #source: ResolutionSource;
  readonly #suffix: string;

  constructor(source: ResolutionSource, suffix = ".arabix") {
    this.#source = source;
    this.#suffix = suffix;
  }

  async resolve(label: string): Promise<NameState> {
    const result = await this.#source.resolve(`${label}${this.#suffix}`);

    if (result.status === "unregistered") {
      return { kind: "unregistered", label };
    }
    if (result.status === "expired") {
      return {
        kind: "expired",
        label,
        expiry: result.expiry,
        graceEndsAt: result.graceEndsAt,
        inGrace: result.inGrace,
      };
    }

    const content = result.records.content;
    const contentCid = content !== null && content.codec === "ipfs" ? content.cid : null;
    const contentProblem =
      result.records.contentIssue !== null
        ? result.records.contentIssue.message
        : content !== null && content.codec !== "ipfs"
          ? `content hash codec "${content.codec}" is not served by this gateway`
          : null;

    return {
      kind: "active",
      label,
      expiry: result.expiry,
      contentCid,
      contentProblem,
      websiteUrl: result.records.text["url"] ?? null,
    };
  }
}

export interface CachingResolverOptions {
  readonly ttlSeconds: number;
  readonly negativeTtlSeconds: number;
  readonly expiredTtlSeconds: number;
  readonly maxEntries: number;
  readonly now?: () => number;
}

export class CachingNameResolver implements NameResolver {
  readonly #source: NameResolver;
  readonly #cache: TtlCache<string, NameState>;
  readonly #flight = new SingleFlight<string, NameState>();
  readonly #ttlMs: number;
  readonly #negativeMs: number;
  readonly #expiredMs: number;
  readonly #now: () => number;
  #hits = 0;
  #misses = 0;

  constructor(source: NameResolver, options: CachingResolverOptions) {
    this.#source = source;
    this.#cache = new TtlCache<string, NameState>(options.maxEntries, options.now ?? Date.now);
    this.#ttlMs = options.ttlSeconds * 1000;
    this.#negativeMs = options.negativeTtlSeconds * 1000;
    this.#expiredMs = options.expiredTtlSeconds * 1000;
    this.#now = options.now ?? Date.now;
  }

  async resolve(label: string): Promise<NameState> {
    const cached = this.#cache.get(label);
    if (cached !== undefined) {
      this.#hits += 1;
      return cached;
    }
    this.#misses += 1;
    return this.#flight.run(label, () => this.#load(label));
  }

  stats(): TtlCacheStats {
    return { hits: this.#hits, misses: this.#misses, entries: this.#cache.size };
  }

  async #load(label: string): Promise<NameState> {
    const state = await this.#source.resolve(label);
    const now = this.#now();

    if (state.kind === "active") {
      const remaining = state.expiry.getTime() - now;
      if (remaining <= 0) {
        // The chain said active a moment ago and the clock says the term has ended. The registry
        // compares against block time, so this only happens when the two clocks disagree; the
        // honest answer is "expired", and the next read confirms it.
        const expired: NameState = {
          kind: "expired",
          label,
          expiry: state.expiry,
          graceEndsAt: state.expiry,
          inGrace: false,
        };
        this.#cache.set(label, expired, now + this.#expiredMs);
        return expired;
      }
      this.#cache.set(label, state, now + Math.min(this.#ttlMs, remaining));
      return state;
    }

    this.#cache.set(label, state, now + (state.kind === "expired" ? this.#expiredMs : this.#negativeMs));
    return state;
  }
}
