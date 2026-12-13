import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { after, before, describe, it } from "node:test";

import {
  ArabixClient,
  ArabixError,
  InvalidNameError,
  RpcError,
  defineChainConfig,
  labelhashOf,
  type ResolutionResult,
} from "../../src/index.js";
import {
  DOCTOR_CLINIC_ID,
  DOCTOR_EMAIL,
  DOCTOR_URL,
  DOCTOR_WALLET,
  SHOP_URL,
  startHarness,
  type Harness,
} from "./harness.js";

const run = promisify(execFile);
const PACKAGE_DIR = fileURLToPath(new URL("../..", import.meta.url));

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

async function resolved(name: string): Promise<Extract<ResolutionResult, { status: "resolved" }>> {
  const result = await client.resolve(name);
  assert.equal(result.status, "resolved", `${name} should resolve`);
  if (result.status !== "resolved") throw new Error("unreachable");
  return result;
}

describe("resolution against a seeded local chain", () => {
  it("reports the owner the NFT actually has", async () => {
    const result = await resolved("doctor.arabix");
    assert.equal(result.owner, harness.owner);
    assert.equal(result.labelhash, labelhashOf("doctor"));
    assert.equal(result.tokenId, BigInt(labelhashOf("doctor")));
    assert.equal(result.resolver, harness.resolver);
  });

  it("reports the expiry the registry stores, not a computed guess", async () => {
    const result = await resolved("doctor.arabix");
    const record = await harness.record(BigInt(labelhashOf("doctor")));
    assert.equal(BigInt(Math.floor(result.expiry.getTime() / 1000)), record.expiry);
    assert.ok(result.expiry.getTime() > Date.now());
    assert.ok(result.graceEndsAt.getTime() > result.expiry.getTime());
  });

  it("resolves doctor.arabix to a wallet address", async () => {
    const result = await resolved("doctor.arabix");
    assert.equal(result.records.address, DOCTOR_WALLET);
    assert.equal(ArabixClient.targets(result).address, DOCTOR_WALLET);
  });

  it("resolves doctor.arabix to an IPFS website that really retrieves", async () => {
    const result = await resolved("doctor.arabix");
    assert.equal(result.records.content?.codec, "ipfs");
    assert.equal(result.records.content?.cid, harness.siteCid);
    assert.equal(result.records.content?.uri, `ipfs://${harness.siteCid}`);

    const website = await client.fetchWebsite(result);
    assert.equal(website.cid, harness.siteCid);
    const expected = readFileSync(new URL("../fixtures/site/index.html", import.meta.url), "utf8");
    assert.equal(website.text, expected);
    assert.match(website.text ?? "", /<title>Doctor on Arabix<\/title>/);
    // A directory CID addresses a DAG, not a byte string, so an honest check cannot claim
    // "verified" here; the block-level hash checks happen inside the UnixFS exporter.
    assert.equal(website.verified, false);
  });

  it("serves a second file from the same directory by path", async () => {
    const result = await resolved("doctor.arabix");
    const about = await client.fetchWebsite(result, { path: "about.html" });
    assert.match(about.text ?? "", /Fixture content/);
  });

  it("resolves doctor.arabix to a conventional website URL", async () => {
    const result = await resolved("doctor.arabix");
    assert.equal(result.records.text["url"], DOCTOR_URL);
    assert.equal(ArabixClient.targets(result).websiteUrl, DOCTOR_URL);
    assert.equal(result.records.text["email"], DOCTOR_EMAIL);
  });

  it("reads a custom metadata record on request", async () => {
    const records = await client.getRecords("doctor.arabix", { metadataKeys: ["clinic-id"] });
    assert.equal(records.metadata["clinic-id"], DOCTOR_CLINIC_ID);
  });

  it("resolves shop.arabix to a URL with no address and no content hash", async () => {
    const result = await resolved("shop.arabix");
    assert.equal(result.records.address, null);
    assert.equal(result.records.content, null);
    assert.equal(result.records.contenthash, null);
    assert.equal(result.records.text["url"], SHOP_URL);
    assert.equal(result.records.text["email"], undefined);
  });

  it("reports an unregistered name", async () => {
    const result = await client.resolve("medroute.arabix");
    assert.equal(result.status, "unregistered");
    assert.equal(result.name, "medroute.arabix");
  });

  it("rejects a name outside the namespace before touching the chain", async () => {
    await assert.rejects(client.resolve("doctor.eth"), (error: unknown) => {
      assert.ok(error instanceof InvalidNameError);
      assert.equal(error.code, "WRONG_NAMESPACE");
      return true;
    });
  });

  it("reports a dead RPC endpoint as RpcError", async () => {
    const broken = new ArabixClient({
      chain: defineChainConfig({
        chainId: harness.chainId,
        rpcUrl: "http://127.0.0.1:1",
        registry: harness.registry,
      }),
      retries: 0,
      timeoutMs: 500,
    });
    await assert.rejects(broken.resolve("doctor.arabix"), (error: unknown) => {
      assert.ok(error instanceof RpcError);
      assert.equal(error.code, "RPC_ERROR");
      return true;
    });
  });

  it("reports a registry that answers with a revert as a chain read failure", async () => {
    const wrong = new ArabixClient({
      chain: defineChainConfig({
        chainId: harness.chainId,
        rpcUrl: harness.rpcUrl,
        registry: harness.treasury, // a contract without the registry surface
        nft: harness.nft,
      }),
      retries: 0,
    });
    await assert.rejects(wrong.resolve("doctor.arabix"), (error: unknown) => {
      assert.ok(error instanceof ArabixError);
      assert.equal(error.code, "RPC_ERROR");
      return true;
    });
  });
});

describe("the example script, run as a caller would run it", () => {
  it("prints the same facts the SDK returns", async () => {
    const { stdout } = await run(
      process.execPath,
      ["--import", "tsx", "examples/resolve-doctor.ts", "doctor.arabix"],
      {
        cwd: PACKAGE_DIR,
        env: {
          ...process.env,
          ARABIX_RPC_URL: harness.rpcUrl,
          ARABIX_CHAIN_ID: String(harness.chainId),
          ARABIX_REGISTRY: harness.registry,
          ARABIX_RESOLVER: harness.resolver,
          ARABIX_IPFS_GATEWAY: harness.gatewayBase,
        },
      },
    );

    const output = JSON.parse(stdout) as {
      status: string;
      owner: string;
      targets: { address: string | null; websiteUrl: string | null; contentCid: string | null };
      website: { fetched: boolean; title: string | null; verified: boolean; source: string };
    };

    assert.equal(output.status, "resolved");
    assert.equal(output.owner, harness.owner);
    assert.equal(output.targets.address, DOCTOR_WALLET);
    assert.equal(output.targets.websiteUrl, DOCTOR_URL);
    assert.equal(output.targets.contentCid, harness.siteCid);
    assert.equal(output.website.fetched, true);
    assert.equal(output.website.title, "Doctor on Arabix");
    assert.equal(output.website.verified, false);
    assert.ok(output.website.source.startsWith("http-gateway:"));
  });
});
