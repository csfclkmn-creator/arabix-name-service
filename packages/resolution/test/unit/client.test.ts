import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CID } from "multiformats/cid";
import { sha256 } from "multiformats/hashes/sha2";

import {
  ArabixClient,
  InvalidNameError,
  IpfsError,
  ResolutionError,
  RpcError,
  encodeIpfsContenthash,
  labelhashOf,
  type Address,
  type ContentFetcher,
  type Hex,
  type ResolutionResult,
} from "../../src/index.js";
import {
  FAKE_NFT,
  FAKE_OWNER,
  FAKE_REGISTRY,
  FAKE_RESOLVER,
  FAKE_TARGET,
  ZERO,
  createFakeChain,
} from "./fake-rpc.js";

const CHAIN = {
  chainId: 84532,
  rpcUrl: "http://127.0.0.1:1",
  registry: FAKE_REGISTRY,
  resolver: FAKE_RESOLVER,
  nft: FAKE_NFT,
} as const;

function clientFor(overrides: Parameters<typeof createFakeChain>[0] = {}, options: { content?: ContentFetcher; retries?: number } = {}) {
  const chain = createFakeChain(overrides);
  const client = new ArabixClient({
    chain: CHAIN,
    transport: chain.transport,
    retries: options.retries ?? 0,
    ...(options.content === undefined ? {} : { content: options.content }),
  });
  return { chain, client };
}

async function ipfsContenthash(bytes: string): Promise<Hex> {
  const encoded = new TextEncoder().encode(bytes);
  const cid = CID.createV1(0x55, await sha256.digest(encoded)).toString();
  return encodeIpfsContenthash(cid);
}

describe("resolve: live name", () => {
  it("returns owner, expiry and every record type", async () => {
    const contenthash = await ipfsContenthash("<html>doctor</html>");
    const { client } = clientFor({
      contenthashRecord: contenthash,
      text: { url: "https://medroute.example/doctor", email: "doctor@medroute.example" },
      metadata: { "clinic-id": "cairo-01" },
    });

    const result = await client.resolve("doctor.arabix");
    assert.equal(result.status, "resolved");
    if (result.status !== "resolved") return;

    assert.equal(result.name, "doctor.arabix");
    assert.equal(result.label, "doctor");
    assert.equal(result.labelhash, labelhashOf("doctor"));
    assert.equal(result.owner, FAKE_OWNER);
    assert.equal(result.resolver, FAKE_RESOLVER);
    assert.equal(result.records.address, FAKE_TARGET);
    assert.equal(result.records.text["url"], "https://medroute.example/doctor");
    assert.equal(result.records.text["email"], "doctor@medroute.example");
    assert.equal(result.records.content?.codec, "ipfs");
    assert.ok(result.records.content?.uri?.startsWith("ipfs://"));
    assert.equal(result.records.contentIssue, null);

    const targets = ArabixClient.targets(result);
    assert.equal(targets.address, FAKE_TARGET);
    assert.equal(targets.websiteUrl, "https://medroute.example/doctor");
    assert.equal(targets.contentCid, result.records.content?.cid);
  });

  it("omits text keys the resolver has no value for", async () => {
    const { client } = clientFor({ text: { url: "https://shop.example" } });
    const result = await client.resolve("shop.arabix");
    assert.equal(result.status, "resolved");
    if (result.status !== "resolved") return;
    assert.deepEqual(Object.keys(result.records.text), ["url"]);
  });

  it("reads extra metadata keys on request", async () => {
    const { client } = clientFor({ metadata: { "clinic-id": "cairo-01" } });
    const records = await client.getRecords("doctor.arabix", { metadataKeys: ["clinic-id"] });
    assert.equal(records.metadata["clinic-id"], "cairo-01");
  });

  it("reports no address as null rather than the zero address", async () => {
    const { client } = clientFor({ addressRecord: ZERO });
    const result = await client.resolve("doctor.arabix");
    assert.equal(result.status, "resolved");
    if (result.status !== "resolved") return;
    assert.equal(result.records.address, null);
    assert.equal(ArabixClient.targets(result).address, null);
  });
});

describe("resolve: states that are not errors", () => {
  it("reports an unregistered name without reading the resolver", async () => {
    const { client, chain } = clientFor({ exists: false });
    const result = await client.resolve("medroute.arabix");
    assert.equal(result.status, "unregistered");
    assert.equal(result.name, "medroute.arabix");
    assert.ok(!chain.state.calls.includes("ownerOf"));
    assert.ok(!chain.state.calls.includes("addr"));
  });

  it("reports an expired name and serves no records", async () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const { client, chain } = clientFor({
      activeAnswers: [false],
      expiry: now - 1000n,
      gracePeriod: 30n * 24n * 60n * 60n,
      addressRecord: FAKE_TARGET,
    });

    const result = await client.resolve("doctor.arabix");
    assert.equal(result.status, "expired");
    if (result.status !== "expired") return;
    assert.equal(result.owner, FAKE_OWNER);
    assert.equal(result.inGrace, true);
    assert.ok(!chain.state.calls.includes("addr"), "records must not be read for an expired name");
  });

  it("reports a name past grace as not renewable", async () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const { client } = clientFor({
      activeAnswers: [false],
      expiry: now - 90n * 24n * 60n * 60n,
      gracePeriod: 30n * 24n * 60n * 60n,
    });
    const result = await client.resolve("doctor.arabix");
    assert.equal(result.status, "expired");
    if (result.status !== "expired") return;
    assert.equal(result.inGrace, false);
  });

  it("treats a name that expired mid-read as expired, not resolved", async () => {
    const { client } = clientFor({ activeAnswers: [true, false], text: { url: "https://shop.example" } });
    const result = await client.resolve("shop.arabix");
    assert.equal(result.status, "expired");
  });

  it("falls back to the configured canonical resolver when the pointer is zero", async () => {
    const { client } = clientFor({ resolverPointer: ZERO, addressRecord: FAKE_TARGET });
    const result = await client.resolve("doctor.arabix");
    assert.equal(result.status, "resolved");
    if (result.status !== "resolved") return;
    assert.equal(result.resolver, FAKE_RESOLVER);
    assert.equal(result.records.address, FAKE_TARGET);
  });

  it("reports a name with no resolver at all", async () => {
    const chain = createFakeChain({ resolverPointer: ZERO });
    const client = new ArabixClient({
      chain: { chainId: 84532, rpcUrl: "http://127.0.0.1:1", registry: FAKE_REGISTRY, nft: FAKE_NFT },
      transport: chain.transport,
      retries: 0,
    });
    const result = await client.resolve("doctor.arabix");
    assert.equal(result.status, "resolved");
    if (result.status !== "resolved") return;
    assert.equal(result.resolver, null);
    assert.equal(result.records.address, null);
    await assert.rejects(client.fetchWebsite(result), (error: unknown) => {
      assert.ok(error instanceof ResolutionError);
      assert.equal(error.code, "NO_RESOLVER");
      return true;
    });
  });

  it("keeps a malformed content hash from breaking the rest of the resolution", async () => {
    const { client } = clientFor({ contenthashRecord: "0xe301deadbeef", addressRecord: FAKE_TARGET });
    const result = await client.resolve("doctor.arabix");
    assert.equal(result.status, "resolved");
    if (result.status !== "resolved") return;
    assert.equal(result.records.content, null);
    assert.equal(result.records.contentIssue?.code, "MALFORMED_CONTENTHASH");
    assert.equal(result.records.address, FAKE_TARGET);
  });
});

describe("resolve: input and infrastructure failures", () => {
  it("rejects a name outside the namespace", async () => {
    const { client } = clientFor();
    await assert.rejects(client.resolve("doctor.eth"), (error: unknown) => {
      assert.ok(error instanceof InvalidNameError);
      assert.equal(error.code, "WRONG_NAMESPACE");
      return true;
    });
  });

  it("retries a transient failure and then succeeds", async () => {
    const { client, chain } = clientFor();
    chain.state.faults.set("isActive", { error: new Error("fetch failed"), times: 2 });

    const result = await client.resolve("doctor.arabix");
    assert.equal(result.status, "resolved");
    const isActiveCalls = chain.state.calls.filter((name) => name === "isActive").length;
    assert.equal(isActiveCalls, 4, "two failed attempts plus the two successful reads");
  });

  it("gives up after the configured attempts and raises RpcError", async () => {
    const { client } = clientFor();
    const chain = createFakeChain();
    chain.state.faults.set("record", { error: new Error("fetch failed"), times: 99 });
    const failing = new ArabixClient({ chain: CHAIN, transport: chain.transport, retries: 2 });

    await assert.rejects(failing.resolve("doctor.arabix"), (error: unknown) => {
      assert.ok(error instanceof RpcError);
      assert.equal(error.code, "RPC_ERROR");
      assert.equal(error.attempts, 3);
      return true;
    });
    assert.equal(client.chain.chainId, 84532);
  });

  it("does not retry a non-transient failure", async () => {
    const chain = createFakeChain();
    chain.state.faults.set("record", { error: new Error("execution reverted: NotAuthorized"), times: 99 });
    const client = new ArabixClient({ chain: CHAIN, transport: chain.transport, retries: 2 });

    await assert.rejects(client.resolve("doctor.arabix"), (error: unknown) => {
      assert.ok(error instanceof RpcError);
      assert.equal(error.attempts, 1);
      return true;
    });
  });

  it("raises RpcError when the RPC endpoint is unreachable", async () => {
    const client = new ArabixClient({
      chain: { chainId: 84532, rpcUrl: "http://127.0.0.1:1", registry: FAKE_REGISTRY, nft: FAKE_NFT },
      retries: 0,
      timeoutMs: 300,
    });
    await assert.rejects(client.resolve("doctor.arabix"), (error: unknown) => {
      assert.ok(error instanceof RpcError);
      assert.equal(error.code, "RPC_ERROR");
      return true;
    });
  });
});

describe("fetchWebsite", () => {
  it("returns the bytes and marks a raw block verified", async () => {
    const body = "<html>fixture</html>";
    const bytes = new TextEncoder().encode(body);
    const cid = CID.createV1(0x55, await sha256.digest(bytes)).toString();
    const fetcher: ContentFetcher = {
      name: "test-fetcher",
      async fetch() {
        return bytes;
      },
    };

    const { client } = clientFor({ contenthashRecord: encodeIpfsContenthash(cid) }, { content: fetcher });
    const result = await client.resolve("doctor.arabix");
    const website = await client.fetchWebsite(result);
    assert.equal(website.cid, cid);
    assert.equal(website.text, body);
    assert.equal(website.verified, true);
    assert.equal(website.source, "test-fetcher");
  });

  it("rejects bytes that do not hash to the CID", async () => {
    const bytes = new TextEncoder().encode("<html>fixture</html>");
    const cid = CID.createV1(0x55, await sha256.digest(bytes)).toString();
    const fetcher: ContentFetcher = {
      name: "lying-fetcher",
      async fetch() {
        return new TextEncoder().encode("<html>tampered</html>");
      },
    };

    const { client } = clientFor({ contenthashRecord: encodeIpfsContenthash(cid) }, { content: fetcher });
    const result = await client.resolve("doctor.arabix");
    await assert.rejects(client.fetchWebsite(result), (error: unknown) => {
      assert.ok(error instanceof IpfsError);
      assert.equal(error.code, "IPFS_HASH_MISMATCH");
      return true;
    });
  });

  it("refuses to fetch content for an expired name", async () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const fetcher: ContentFetcher = {
      name: "unused",
      async fetch() {
        throw new Error("should not be called");
      },
    };
    const { client } = clientFor(
      { activeAnswers: [false], expiry: now - 10n, contenthashRecord: await ipfsContenthash("x") },
      { content: fetcher },
    );
    const result = await client.resolve("doctor.arabix");
    await assert.rejects(client.fetchWebsite(result), (error: unknown) => {
      assert.ok(error instanceof ResolutionError);
      assert.equal(error.code, "NAME_EXPIRED");
      return true;
    });
  });

  it("reports a missing content hash", async () => {
    const { client } = clientFor({}, { content: { name: "unused", async fetch() { return new Uint8Array(); } } });
    const result = await client.resolve("doctor.arabix");
    await assert.rejects(client.fetchWebsite(result), (error: unknown) => {
      assert.ok(error instanceof ResolutionError);
      assert.equal(error.code, "MISSING_RECORD");
      return true;
    });
  });

  it("reports that no fetcher is configured", async () => {
    const { client } = clientFor({ contenthashRecord: await ipfsContenthash("x") });
    const result = await client.resolve("doctor.arabix");
    await assert.rejects(client.fetchWebsite(result), (error: unknown) => {
      assert.ok(error instanceof IpfsError);
      assert.equal(error.code, "IPFS_UNAVAILABLE");
      return true;
    });
  });
});

describe("targets", () => {
  it("are all null for a name that is not resolved", () => {
    const result: ResolutionResult = {
      status: "unregistered",
      name: "medroute.arabix",
      label: "medroute",
      labelhash: labelhashOf("medroute") as Address,
      tokenId: 1n,
    };
    assert.deepEqual(ArabixClient.targets(result), {
      address: null,
      websiteUrl: null,
      contentUri: null,
      contentCid: null,
    });
  });
});
