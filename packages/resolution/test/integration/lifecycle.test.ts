import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  ArabixClient,
  ResolutionError,
  defineChainConfig,
  labelhashOf,
  type ResolutionResult,
} from "../../src/index.js";
import { DOCTOR_WALLET, startHarness, type Harness } from "./harness.js";

const YEAR = 365 * 24 * 60 * 60;
const GRACE = 30 * 24 * 60 * 60;

let harness: Harness;
let client: ArabixClient;

before(async () => {
  harness = await startHarness();
  client = new ArabixClient({
    chain: defineChainConfig({
      chainId: harness.chainId,
      rpcUrl: harness.rpcUrl,
      registry: harness.registry,
      resolver: harness.resolver,
    }),
    content: harness.ipfs.fetcher,
  });
});

after(async () => {
  await harness.stop();
});

async function now(): Promise<bigint> {
  const block = await harness.publicClient.getBlock();
  return block.timestamp;
}

describe("lifecycle: expiry, grace and reclaim", () => {
  it("serves records while the name is active", async () => {
    await harness.register("legacy", harness.owner);
    const hash = labelhashOf("legacy");
    await harness.write("ArabixResolver", harness.resolver, "setAddr", [hash, DOCTOR_WALLET]);
    await harness.write("ArabixResolver", harness.resolver, "setText", [hash, "url", "https://legacy.example"]);

    const result = await client.resolve("legacy.arabix");
    assert.equal(result.status, "resolved");
    if (result.status !== "resolved") return;
    assert.equal(result.records.address, DOCTOR_WALLET);
    assert.equal(result.records.text["url"], "https://legacy.example");
  });

  it("stops serving records at expiry, while grace still allows renewal", async () => {
    await harness.increaseTime(YEAR + 60);

    const result = await client.resolve("legacy.arabix");
    assert.equal(result.status, "expired");
    if (result.status !== "expired") return;
    assert.equal(result.inGrace, true);
    assert.equal(await harness.isActive("legacy"), false);

    await assert.rejects(client.fetchWebsite(result), (error: unknown) => {
      assert.ok(error instanceof ResolutionError);
      assert.equal(error.code, "NAME_EXPIRED");
      return true;
    });
  });

  it("reports the name as reclaimable once grace has passed", async () => {
    await harness.increaseTime(GRACE + 60);

    const result = await client.resolve("legacy.arabix");
    assert.equal(result.status, "expired");
    if (result.status !== "expired") return;
    assert.equal(result.inGrace, false);

    assert.equal(await harness.available("legacy"), true);
  });

  it("gives a re-registered name a clean record set and the new owner", async () => {
    await harness.register("legacy", DOCTOR_WALLET);

    const result: ResolutionResult = await client.resolve("legacy.arabix");
    assert.equal(result.status, "resolved");
    if (result.status !== "resolved") return;

    assert.equal(result.owner, DOCTOR_WALLET, "the NFT must belong to the new registrant");
    assert.equal(result.records.address, null, "old address record must not survive reclaim");
    assert.equal(result.records.contenthash, null);
    assert.deepEqual(result.records.text, {});
    assert.equal(await harness.isActive("legacy"), true);
  });
});

describe("lifecycle: renewal arithmetic", () => {
  it("extends from the stored expiry when renewing while active", async () => {
    await harness.register("renewme", harness.owner);
    const before = await harness.record(BigInt(labelhashOf("renewme")));

    await harness.increaseTime(100 * 24 * 60 * 60);
    const price = await harness.price("renewme", 1n);
    await harness.write("ArabixRegistrar", harness.registrar, "renew", ["renewme", 1n], price);

    const afterRenewal = await harness.record(BigInt(labelhashOf("renewme")));
    assert.equal(
      afterRenewal.expiry,
      before.expiry + BigInt(YEAR),
      "renewing early must add a year to the existing expiry, not restart it",
    );
  });

  it("restarts from the renewal time when renewing during grace", async () => {
    await harness.register("graceful", harness.owner);
    const before = await harness.record(BigInt(labelhashOf("graceful")));

    await harness.increaseTime(YEAR + 5 * 24 * 60 * 60);
    const price = await harness.price("graceful", 1n);
    await harness.write("ArabixRegistrar", harness.registrar, "renew", ["graceful", 1n], price);

    const blockTime = await now();
    const afterRenewal = await harness.record(BigInt(labelhashOf("graceful")));
    assert.ok(afterRenewal.expiry > before.expiry);
    const delta = afterRenewal.expiry - blockTime;
    assert.ok(
      delta >= BigInt(YEAR) && delta <= BigInt(YEAR + 120),
      `expected expiry about one year from now, got ${delta} seconds`,
    );

    const result = await client.resolve("graceful.arabix");
    assert.equal(result.status, "resolved");
  });
});
