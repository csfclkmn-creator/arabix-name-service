/**
 * End-to-end gateway test: a real local chain, the real contracts, real IPFS bytes.
 *
 * `startHarness()` (from the resolution package's integration suite) starts `anvil`, deploys the
 * six Arabix contracts, registers `doctor.arabix` and `shop.arabix` through the real registrar,
 * writes their records through the real resolver, and imports a two-file site into an in-memory
 * IPFS node served by a local HTTP gateway. Nothing here is mocked: the gateway reads the chain
 * over JSON-RPC and fetches the fixture through HTTP.
 *
 * The wall clock is advanced together with chain time, because in production they move together.
 * That is what lets the test prove the property the cache exists for: an active name cached a
 * moment ago must not keep serving after its term ends.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { ArabixClient } from "@arabix/resolution";
import type { FastifyInstance } from "fastify";

import { startHarness, type Harness } from "../../../../packages/resolution/test/integration/harness.js";
import { HttpIpfsContentSource } from "../../src/ipfs.js";
import { CachingNameResolver, ChainNameResolver } from "../../src/resolve.js";
import { buildServer } from "../../src/server.js";
import { makeConfig } from "../helpers.js";

const HOST = "arabix.test";
const YEAR_SECONDS = 366 * 24 * 3600;

let harness: Harness;
let app: FastifyInstance;
let clock = Date.now();

before(async () => {
  harness = await startHarness();
  clock = Date.now();

  const client = new ArabixClient({
    chain: {
      chainId: harness.chainId,
      rpcUrl: harness.rpcUrl,
      registry: harness.registry,
      resolver: harness.resolver,
    },
    textKeys: ["url"],
    metadataKeys: [],
  });

  const resolver = new CachingNameResolver(new ChainNameResolver(client), {
    ttlSeconds: 60,
    negativeTtlSeconds: 10,
    expiredTtlSeconds: 30,
    maxEntries: 100,
    now: () => clock,
  });

  const content = new HttpIpfsContentSource({
    gateways: [harness.gatewayBase],
    timeoutMs: 10_000,
    maxBytes: 1024 * 1024,
    allowPrivateUpstreams: true,
  });

  app = buildServer({
    config: makeConfig({
      baseDomain: HOST,
      ipfsGateways: [harness.gatewayBase],
      appUrl: "https://app.arabix.test",
      chain: {
        rpcUrl: harness.rpcUrl,
        chainId: harness.chainId,
        registry: harness.registry,
        resolver: harness.resolver,
      },
    }),
    resolver,
    content,
    now: () => clock,
    logger: false,
  });
});

after(async () => {
  await app.close();
  await harness.stop();
});

function get(url: string, host: string) {
  return app.inject({ method: "GET", url, headers: { host } });
}

describe("a live name with an IPFS site", () => {
  it("serves the content hash recorded on chain", async () => {
    const response = await get("/", `doctor.${HOST}`);
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /published as a UnixFS directory/);
    assert.equal(response.headers["x-arabix-name"], "doctor.arabix");
    assert.equal(response.headers["x-arabix-content-cid"], harness.siteCid);
    // A directory CID through a path gateway cannot be re-hashed, and the gateway says so.
    assert.equal(response.headers["x-arabix-content-verified"], "unverifiable");
    assert.match(response.headers["content-security-policy"] ?? "", /script-src 'self'/);
  });

  it("serves a file from inside the directory", async () => {
    const response = await get("/about.html", `doctor.${HOST}`);
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /Fixture content/);
  });

  it("answers HEAD with the same headers and no body", async () => {
    const response = await app.inject({ method: "HEAD", url: "/", headers: { host: `doctor.${HOST}` } });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["x-arabix-name"], "doctor.arabix");
    assert.equal(response.body, "");
  });

  it("resolves the same name through the apex /n/ path, sandboxed", async () => {
    const response = await get("/n/doctor", HOST);
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /published as a UnixFS directory/);
    assert.match(response.headers["content-security-policy"] ?? "", /sandbox/);
  });
});

describe("a live name with only a conventional website", () => {
  it("forwards to the URL recorded on chain", async () => {
    const response = await get("/", `shop.${HOST}`);
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, "https://shop.example/catalogue");
  });
});

describe("names the chain does not answer for", () => {
  it("404s an unregistered name", async () => {
    const response = await get("/", `nothing-here.${HOST}`);
    assert.equal(response.statusCode, 404);
    assert.match(response.body, /not registered/i);
  });

  it("refuses a reserved label", async () => {
    const response = await get("/", `www.${HOST}`);
    assert.equal(response.statusCode, 404);
    assert.match(response.body, /Reserved for infrastructure/i);
  });

  it("refuses a foreign host", async () => {
    const response = await get("/", "example.com");
    assert.equal(response.statusCode, 421);
  });
});

describe("expiry", () => {
  it("stops serving a cached name once its term ends", async () => {
    // Warm the cache while the name is live.
    const before = await get("/", `doctor.${HOST}`);
    assert.equal(before.statusCode, 200);

    await harness.increaseTime(YEAR_SECONDS);
    clock += YEAR_SECONDS * 1000;

    assert.equal(await harness.isActive("doctor"), false, "the chain must agree the term ended");

    const after = await get("/", `doctor.${HOST}`);
    assert.equal(after.statusCode, 410);
    assert.match(after.body, /expired/i);
    assert.match(after.body, /domain\/renew\?name=doctor\.arabix/);
    // The bytes are still in IPFS; the gateway refuses them because the name is not live.
    assert.doesNotMatch(after.body, /published as a UnixFS directory/);
  });

  it("stops forwarding an expired name", async () => {
    const response = await get("/", `shop.${HOST}`);
    assert.equal(response.statusCode, 410);
    assert.equal(response.headers.location, undefined);
  });
});
