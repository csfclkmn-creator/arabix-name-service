/**
 * A small TTL cache with a hard entry ceiling.
 *
 * Two properties matter for the gateway:
 *
 * - every entry carries its own deadline, so a cached answer can never be served past it;
 * - the cache is bounded, so a hostile or simply busy set of names cannot grow it without limit.
 *
 * Single-flight lives here too: a burst of requests for the same cold name produces one chain
 * read, not one per request, which is what keeps a spike from becoming an RPC outage.
 */

export interface TtlCacheStats {
  readonly hits: number;
  readonly misses: number;
  readonly entries: number;
}

export class TtlCache<K, V> {
  readonly #entries = new Map<K, { value: V; expiresAt: number }>();
  readonly #maxEntries: number;
  readonly #now: () => number;

  constructor(maxEntries: number, now: () => number = Date.now) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error("maxEntries must be a positive integer");
    }
    this.#maxEntries = maxEntries;
    this.#now = now;
  }

  get(key: K): V | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAt <= this.#now()) {
      this.#entries.delete(key);
      return undefined;
    }
    // Refresh recency: delete and re-insert so the oldest key is always first.
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  set(key: K, value: V, expiresAt: number): void {
    if (expiresAt <= this.#now()) {
      this.#entries.delete(key);
      return;
    }
    this.#entries.delete(key);
    this.#entries.set(key, { value, expiresAt });
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) break;
      this.#entries.delete(oldest.value);
    }
  }

  delete(key: K): void {
    this.#entries.delete(key);
  }

  clear(): void {
    this.#entries.clear();
  }

  get size(): number {
    this.#purgeExpired();
    return this.#entries.size;
  }

  #purgeExpired(): void {
    const now = this.#now();
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= now) this.#entries.delete(key);
    }
  }
}

/** De-duplicates concurrent work for the same key. */
export class SingleFlight<K, V> {
  readonly #pending = new Map<K, Promise<V>>();

  run(key: K, work: () => Promise<V>): Promise<V> {
    const existing = this.#pending.get(key);
    if (existing !== undefined) return existing;

    const promise = work().finally(() => {
      this.#pending.delete(key);
    });
    this.#pending.set(key, promise);
    return promise;
  }

  get size(): number {
    return this.#pending.size;
  }
}
