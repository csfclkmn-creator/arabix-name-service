import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CID } from "multiformats/cid";
import { sha256 } from "multiformats/hashes/sha2";

import {
  ContentSourceError,
  HttpIpfsContentSource,
  canonicalCid,
  sanitizeContentType,
  validatePath,
} from "../../src/ipfs.js";

const DIRECTORY_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

function html(body = "<h1>fixture</h1>", headers: Record<string, string> = {}): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
}

interface Call {
  readonly url: string;
}

function fakeFetch(responses: (url: string) => Response | Promise<Response>): { fetch: typeof globalThis.fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url });
    return responses(url);
  };
  return { fetch: fetchImpl as unknown as typeof globalThis.fetch, calls };
}

function source(fetchImpl: typeof globalThis.fetch, overrides: Partial<{ allowPrivateUpstreams: boolean; maxBytes: number; gateways: string[] }> = {}) {
  return new HttpIpfsContentSource({
    gateways: overrides.gateways ?? ["https://ipfs.example"],
    timeoutMs: 1_000,
    maxBytes: overrides.maxBytes ?? 1024,
    allowPrivateUpstreams: overrides.allowPrivateUpstreams ?? false,
    fetchImpl,
  });
}

describe("canonicalCid", () => {
  it("accepts a v1 CID and returns canonical form", () => {
    assert.equal(canonicalCid(DIRECTORY_CID), DIRECTORY_CID);
  });

  it("accepts a v0 CID", () => {
    assert.equal(canonicalCid("QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG"), "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG");
  });

  it("rejects anything that is not a CID", () => {
    for (const value of ["", "notacid", "../etc/passwd", "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzd", "a".repeat(200)]) {
      assert.throws(() => canonicalCid(value), (error: unknown) => error instanceof ContentSourceError && error.problem === "invalid-cid", value);
    }
  });
});

describe("validatePath", () => {
  it("accepts ordinary segments", () => {
    assert.deepEqual(validatePath([]), []);
    assert.deepEqual(validatePath(["about.html"]), ["about.html"]);
    assert.deepEqual(validatePath(["assets", "app.css"]), ["assets", "app.css"]);
    assert.deepEqual(validatePath([""]), []);
  });

  it("rejects traversal and separators", () => {
    for (const path of [[".."], ["."], ["a", "..", "b"], ["a/b"], ["a\\b"], ["%2e%2e"], ["a\u0000b"], ["a b"], ["a?b"], ["a#b"]]) {
      assert.throws(
        () => validatePath(path),
        (error: unknown) => error instanceof ContentSourceError && error.problem === "invalid-path",
        JSON.stringify(path),
      );
    }
  });

  it("rejects paths that are too deep or too long", () => {
    assert.throws(() => validatePath(Array.from({ length: 9 }, () => "a")));
    assert.throws(() => validatePath([`${"a".repeat(600)}.html`]));
  });
});

describe("sanitizeContentType", () => {
  it("keeps a known type and a plain charset", () => {
    assert.equal(sanitizeContentType("text/html; charset=utf-8"), "text/html; charset=utf-8");
    assert.equal(sanitizeContentType("IMAGE/PNG"), "image/png");
  });

  it("drops an unknown type to opaque bytes", () => {
    assert.equal(sanitizeContentType("application/x-shockwave-flash"), "application/octet-stream");
    assert.equal(sanitizeContentType(null), "application/octet-stream");
    assert.equal(sanitizeContentType("text/html; charset=../../etc"), "text/html");
  });
});

describe("HttpIpfsContentSource", () => {
  it("requests the canonical URL and returns the bytes", async () => {
    const fake = fakeFetch(() => html());
    const result = await source(fake.fetch).fetch(DIRECTORY_CID, []);
    assert.equal(fake.calls[0]?.url, `https://ipfs.example/${DIRECTORY_CID}`);
    assert.equal(result.contentType, "text/html; charset=utf-8");
    assert.equal(new TextDecoder().decode(result.body), "<h1>fixture</h1>");
    assert.equal(result.verified, "unverifiable");
  });

  it("appends validated path segments", async () => {
    const fake = fakeFetch(() => html("about"));
    await source(fake.fetch).fetch(DIRECTORY_CID, ["about.html"]);
    assert.equal(fake.calls[0]?.url, `https://ipfs.example/${DIRECTORY_CID}/about.html`);
  });

  it("follows the trailing-slash redirect a path gateway sends for a directory CID", async () => {
    const fake = fakeFetch((url) =>
      url.endsWith(`/ipfs/${DIRECTORY_CID}`)
        ? new Response(null, { status: 301, headers: { location: `/ipfs/${DIRECTORY_CID}/` } })
        : html("index"),
    );
    const result = await source(fake.fetch, { gateways: ["https://ipfs.example/ipfs"] }).fetch(DIRECTORY_CID, []);
    assert.equal(fake.calls.length, 2);
    assert.equal(fake.calls[0]?.url, `https://ipfs.example/ipfs/${DIRECTORY_CID}`);
    assert.equal(fake.calls[1]?.url, `https://ipfs.example/ipfs/${DIRECTORY_CID}/`);
    assert.equal(new TextDecoder().decode(result.body), "index");
  });

  it("refuses a redirect to another origin", async () => {
    const fake = fakeFetch(() => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }));
    await assert.rejects(
      () => source(fake.fetch).fetch(DIRECTORY_CID, []),
      (error: unknown) => error instanceof ContentSourceError && error.problem === "redirect-refused",
    );
    assert.equal(fake.calls.length, 1, "the redirect target must not be requested");
  });

  it("refuses a redirect that leaves the requested CID", async () => {
    const other = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
    const fake = fakeFetch(() => new Response(null, { status: 302, headers: { location: `/ipfs/${other}/` } }));
    await assert.rejects(
      () => source(fake.fetch).fetch(DIRECTORY_CID, []),
      (error: unknown) => error instanceof ContentSourceError && error.problem === "redirect-refused",
    );
  });

  it("refuses a redirect chain that never ends", async () => {
    const fake = fakeFetch(() => new Response(null, { status: 307, headers: { location: `/ipfs/${DIRECTORY_CID}/loop` } }));
    await assert.rejects(
      () => source(fake.fetch).fetch(DIRECTORY_CID, []),
      (error: unknown) => error instanceof ContentSourceError && error.problem === "redirect-refused",
    );
  });

  it("reports an upstream error status", async () => {
    const fake = fakeFetch(() => new Response("nope", { status: 404 }));
    await assert.rejects(
      () => source(fake.fetch).fetch(DIRECTORY_CID, []),
      (error: unknown) => error instanceof ContentSourceError && error.problem === "upstream-error",
    );
  });

  it("reports a gateway timeout as a timeout", async () => {
    const fake = fakeFetch(() => new Response("slow", { status: 504 }));
    await assert.rejects(
      () => source(fake.fetch).fetch(DIRECTORY_CID, []),
      (error: unknown) => error instanceof ContentSourceError && error.problem === "timeout",
    );
  });

  it("refuses a declared length over the cap", async () => {
    const fake = fakeFetch(() => html("x", { "content-length": "999999" }));
    await assert.rejects(
      () => source(fake.fetch, { maxBytes: 100 }).fetch(DIRECTORY_CID, []),
      (error: unknown) => error instanceof ContentSourceError && error.problem === "too-large",
    );
  });

  it("stops reading when the body passes the cap, even without a length header", async () => {
    const fake = fakeFetch(() => new Response("x".repeat(4096), { status: 200, headers: { "content-type": "text/html" } }));
    await assert.rejects(
      () => source(fake.fetch, { maxBytes: 100 }).fetch(DIRECTORY_CID, []),
      (error: unknown) => error instanceof ContentSourceError && error.problem === "too-large",
    );
  });

  it("verifies a raw block and refuses bytes that do not hash to it", async () => {
    const bytes = new TextEncoder().encode("hello world");
    const cid = CID.createV1(0x55, await sha256.digest(bytes)).toString();

    const good = fakeFetch(() => new Response(bytes, { status: 200, headers: { "content-type": "text/plain" } }));
    const result = await source(good.fetch).fetch(cid, []);
    assert.equal(result.verified, "verified");

    const bad = fakeFetch(() => new Response("tampered", { status: 200, headers: { "content-type": "text/plain" } }));
    await assert.rejects(
      () => source(bad.fetch).fetch(cid, []),
      (error: unknown) => error instanceof ContentSourceError && error.problem === "hash-mismatch",
    );
  });

  it("fails over to the next gateway", async () => {
    const fake = fakeFetch((url) => (url.startsWith("https://first.example") ? new Response("no", { status: 500 }) : html("second")));
    const result = await source(fake.fetch, { gateways: ["https://first.example", "https://second.example"] }).fetch(DIRECTORY_CID, []);
    assert.equal(fake.calls.length, 2);
    assert.equal(new TextDecoder().decode(result.body), "second");
  });

  it("refuses a private gateway host unless private upstreams are allowed", () => {
    assert.throws(() => source(fakeFetch(() => html()).fetch, { gateways: ["http://127.0.0.1:8080/ipfs"] }));
    assert.doesNotThrow(() =>
      source(fakeFetch(() => html()).fetch, { gateways: ["http://127.0.0.1:8080/ipfs"], allowPrivateUpstreams: true }),
    );
  });
});
