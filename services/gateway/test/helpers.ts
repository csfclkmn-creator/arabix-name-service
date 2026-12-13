import type { GatewayConfig } from "../src/config.js";
import type { ContentSource, FetchedContent } from "../src/ipfs.js";
import type { NameResolver, NameState } from "../src/resolve.js";

export const BASE_DOMAIN = "arabix.test";

export function makeConfig(overrides: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    port: 8080,
    baseDomain: BASE_DOMAIN,
    publicScheme: "https",
    appUrl: null,
    tls: null,
    ipfsGateways: [],
    allowPrivateUpstreams: true,
    contentMaxBytes: 1024 * 1024,
    contentTimeoutMs: 5_000,
    contentCacheSeconds: 60,
    resolutionTtlSeconds: 60,
    negativeTtlSeconds: 10,
    expiredTtlSeconds: 30,
    cacheMaxEntries: 100,
    rateLimitPerMinute: 1000,
    reservedLabels: ["www", "app", "api"],
    chain: {
      rpcUrl: "http://127.0.0.1:8545",
      chainId: 84532,
      registry: "0x00000000000000000000000000000000000000aa",
    },
    ...overrides,
  };
}

export class FakeResolver implements NameResolver {
  readonly states = new Map<string, NameState>();
  calls: string[] = [];

  set(label: string, state: NameState): this {
    this.states.set(label, state);
    return this;
  }

  async resolve(label: string): Promise<NameState> {
    this.calls.push(label);
    return this.states.get(label) ?? { kind: "unregistered", label };
  }
}

export function activeState(label: string, overrides: Partial<Extract<NameState, { kind: "active" }>> = {}): NameState {
  return {
    kind: "active",
    label,
    expiry: new Date(Date.now() + 30 * 24 * 3600 * 1000),
    contentCid: null,
    contentProblem: null,
    websiteUrl: null,
    ...overrides,
  };
}

export class FakeContent implements ContentSource {
  readonly calls: { cid: string; path: readonly string[] }[] = [];
  result: FetchedContent | Error;

  constructor(result?: FetchedContent | Error) {
    this.result =
      result ??
      ({
        cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
        path: [],
        body: new TextEncoder().encode("<h1>fixture</h1>"),
        contentType: "text/html; charset=utf-8",
        verified: "unverifiable",
        etag: '"fixture"',
      } satisfies FetchedContent);
  }

  async fetch(cid: string, path: readonly string[]): Promise<FetchedContent> {
    this.calls.push({ cid, path });
    if (this.result instanceof Error) throw this.result;
    return this.result;
  }
}

/** Extracts the text of a Fastify inject response. */
export function text(body: string): string {
  return body;
}
