import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ResolutionResult } from "@arabix/resolution";

import { CachingNameResolver, ChainNameResolver, type NameState } from "../../src/resolve.js";

function resolved(overrides: Partial<Extract<ResolutionResult, { status: "resolved" }>> = {}): ResolutionResult {
  return {
    status: "resolved",
    name: "doctor.arabix",
    label: "doctor",
    labelhash: "0x0000000000000000000000000000000000000000000000000000000000000001",
    tokenId: 1n,
    owner: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    expiry: new Date(Date.now() + 30 * 24 * 3600 * 1000),
    graceEndsAt: new Date(Date.now() + 60 * 24 * 3600 * 1000),
    resolver: "0x00000000000000000000000000000000000000bb",
    records: {
      address: null,
      contenthash: null,
      content: null,
      contentIssue: null,
      text: {},
      metadata: {},
    },
    ...overrides,
  };
}

describe("ChainNameResolver", () => {
  it("maps an unregistered name", async () => {
    const resolver = new ChainNameResolver({
      resolve: async (): Promise<ResolutionResult> => ({
        status: "unregistered",
        name: "doctor.arabix",
        label: "doctor",
        labelhash: "0x00",
        tokenId: 1n,
      }),
    });
    assert.deepEqual(await resolver.resolve("doctor"), { kind: "unregistered", label: "doctor" });
  });

  it("maps an expired name and keeps its dates", async () => {
    const expiry = new Date("2026-01-01T00:00:00Z");
    const resolver = new ChainNameResolver({
      resolve: async (): Promise<ResolutionResult> => ({
        status: "expired",
        name: "doctor.arabix",
        label: "doctor",
        labelhash: "0x00",
        tokenId: 1n,
        owner: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        expiry,
        graceEndsAt: new Date("2026-01-31T00:00:00Z"),
        inGrace: true,
      }),
    });

    const state = await resolver.resolve("doctor");
    assert.equal(state.kind, "expired");
    assert.equal(state.kind === "expired" && state.expiry.getTime(), expiry.getTime());
    assert.equal(state.kind === "expired" && state.inGrace, true);
  });

  it("maps a live name to the CID, the URL and any content problem", async () => {
    const resolver = new ChainNameResolver({
      resolve: async (): Promise<ResolutionResult> =>
        resolved({
          records: {
            address: null,
            contenthash: "0xe30101701220",
            content: {
              codec: "ipfs",
              codecCode: 0xe3,
              cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
              uri: "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
              raw: "0xe30101701220",
            },
            contentIssue: null,
            text: { url: "https://medroute.example/doctor" },
            metadata: {},
          },
        }),
    });

    const state = await resolver.resolve("doctor");
    assert.equal(state.kind, "active");
    assert.equal(state.kind === "active" && state.contentCid, "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi");
    assert.equal(state.kind === "active" && state.websiteUrl, "https://medroute.example/doctor");
    assert.equal(state.kind === "active" && state.contentProblem, null);
  });

  it("reports a content hash it cannot serve instead of pretending there is none", async () => {
    const resolver = new ChainNameResolver({
      resolve: async (): Promise<ResolutionResult> =>
        resolved({
          records: {
            address: null,
            contenthash: "0xe5010172",
            content: { codec: "ipns", codecCode: 0xe5, cid: null, uri: "ipns://example.com", raw: "0xe5010172" },
            contentIssue: null,
            text: {},
            metadata: {},
          },
        }),
    });

    const state = await resolver.resolve("doctor");
    assert.equal(state.kind, "active");
    assert.equal(state.kind === "active" && state.contentCid, null);
    assert.match(state.kind === "active" ? (state.contentProblem ?? "") : "", /ipns/);
  });
});

describe("CachingNameResolver", () => {
  function cached(source: { resolve: (label: string) => Promise<NameState> }, now: () => number) {
    return new CachingNameResolver(source, {
      ttlSeconds: 60,
      negativeTtlSeconds: 10,
      expiredTtlSeconds: 30,
      maxEntries: 100,
      now,
    });
  }

  it("serves the second read from the cache", async () => {
    let calls = 0;
    let clock = 1_000_000;
    const resolver = cached(
      {
        resolve: async (label): Promise<NameState> => {
          calls += 1;
          return { kind: "unregistered", label };
        },
      },
      () => clock,
    );

    await resolver.resolve("doctor");
    await resolver.resolve("doctor");
    assert.equal(calls, 1);
    assert.deepEqual(resolver.stats(), { hits: 1, misses: 1, entries: 1 });
  });

  it("expires a negative entry quickly, so a new registration shows up", async () => {
    let calls = 0;
    let clock = 1_000_000;
    const resolver = cached(
      {
        resolve: async (label): Promise<NameState> => {
          calls += 1;
          return { kind: "unregistered", label };
        },
      },
      () => clock,
    );

    await resolver.resolve("doctor");
    clock += 9_000;
    await resolver.resolve("doctor");
    assert.equal(calls, 1);
    clock += 2_000;
    await resolver.resolve("doctor");
    assert.equal(calls, 2);
  });

  it("never caches a live name past its expiry", async () => {
    let calls = 0;
    let clock = 1_000_000;
    const expiry = new Date(clock + 20_000);
    const resolver = cached(
      {
        resolve: async (label): Promise<NameState> => {
          calls += 1;
          return {
            kind: "active",
            label,
            expiry,
            contentCid: null,
            contentProblem: null,
            websiteUrl: null,
          };
        },
      },
      () => clock,
    );

    await resolver.resolve("doctor");
    // The TTL is 60s but the name has 20s left, so the entry dies with the name.
    clock += 19_000;
    await resolver.resolve("doctor");
    assert.equal(calls, 1);
    clock += 2_000;
    const state = await resolver.resolve("doctor");
    assert.equal(calls, 2);
    // The source still says active; once the clock passes the expiry the answer is expired.
    assert.equal(state.kind, "expired");
  });

  it("reports a name as expired when the clock has passed its expiry", async () => {
    const clock = 1_000_000;
    const resolver = cached(
      {
        resolve: async (label): Promise<NameState> => ({
          kind: "active",
          label,
          expiry: new Date(clock - 1_000),
          contentCid: null,
          contentProblem: null,
          websiteUrl: null,
        }),
      },
      () => clock,
    );

    const state = await resolver.resolve("doctor");
    assert.equal(state.kind, "expired");
  });

  it("does not cache an error", async () => {
    let calls = 0;
    const clock = 1_000_000;
    const resolver = cached(
      {
        resolve: async (): Promise<NameState> => {
          calls += 1;
          throw new Error("rpc down");
        },
      },
      () => clock,
    );

    await assert.rejects(() => resolver.resolve("doctor"));
    await assert.rejects(() => resolver.resolve("doctor"));
    assert.equal(calls, 2);
  });

  it("de-duplicates concurrent reads of a cold name", async () => {
    let calls = 0;
    const clock = 1_000_000;
    const resolver = cached(
      {
        resolve: async (label): Promise<NameState> => {
          calls += 1;
          await new Promise((resolve) => setTimeout(resolve, 5));
          return { kind: "unregistered", label };
        },
      },
      () => clock,
    );

    await Promise.all([resolver.resolve("doctor"), resolver.resolve("doctor"), resolver.resolve("doctor")]);
    assert.equal(calls, 1);
  });
});
