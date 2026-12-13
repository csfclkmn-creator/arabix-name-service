import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";

import { CID } from "multiformats/cid";
import { sha256 } from "multiformats/hashes/sha2";

import {
  HeliaContentFetcher,
  HttpGatewayContentFetcher,
  IpfsError,
  checkContent,
  createInMemoryIpfs,
} from "../../src/index.js";

const indexHtml = readFileSync(new URL("../fixtures/site/index.html", import.meta.url));
const aboutHtml = readFileSync(new URL("../fixtures/site/about.html", import.meta.url));

describe("in-memory IPFS (Helia, no network)", () => {
  it("imports the fixture site and serves it back by CID", async () => {
    const ipfs = await createInMemoryIpfs();
    try {
      const cid = await ipfs.addDirectory([
        { path: "index.html", content: new Uint8Array(indexHtml) },
        { path: "about.html", content: new Uint8Array(aboutHtml) },
      ]);

      assert.ok(cid.startsWith("bafy"), `expected a dag-pb CID, got ${cid}`);

      const fetched = await ipfs.fetcher.fetch(cid, { path: "index.html" });
      assert.equal(Buffer.from(fetched).toString("utf8"), indexHtml.toString("utf8"));

      const about = await ipfs.fetcher.fetch(cid, { path: "about.html" });
      assert.equal(Buffer.from(about).toString("utf8"), aboutHtml.toString("utf8"));
    } finally {
      await ipfs.stop();
    }
  });

  it("fails with a typed error for a CID the node does not hold", async () => {
    const ipfs = await createInMemoryIpfs();
    try {
      const missing = CID.createV1(0x55, await sha256.digest(new TextEncoder().encode("not stored"))).toString();
      await assert.rejects(ipfs.fetcher.fetch(missing), (error: unknown) => {
        assert.ok(error instanceof IpfsError);
        assert.equal(error.code, "IPFS_CONTENT_NOT_FOUND");
        return true;
      });
    } finally {
      await ipfs.stop();
    }
  });

  it("rejects a value that is not a CID", async () => {
    const fetcher = new HeliaContentFetcher({ cat: () => (async function* () {})() });
    await assert.rejects(fetcher.fetch("nope"), (error: unknown) => {
      assert.ok(error instanceof IpfsError);
      assert.equal(error.code, "IPFS_CONTENT_NOT_FOUND");
      return true;
    });
  });
});

describe("checkContent", () => {
  it("verifies a raw block", async () => {
    const bytes = new TextEncoder().encode("hello arabix");
    const cid = CID.createV1(0x55, await sha256.digest(bytes)).toString();
    assert.equal(await checkContent(cid, bytes), "verified");
  });

  it("detects bytes that do not hash to the CID", async () => {
    const bytes = new TextEncoder().encode("hello arabix");
    const cid = CID.createV1(0x55, await sha256.digest(bytes)).toString();
    assert.equal(await checkContent(cid, new TextEncoder().encode("hello other")), "mismatch");
  });

  it("reports a dag-pb CID as unverifiable rather than claiming a match", async () => {
    const cid = CID.createV1(0x70, await sha256.digest(new TextEncoder().encode("dag"))).toString();
    assert.equal(await checkContent(cid, new TextEncoder().encode("anything")), "unverifiable");
  });
});

describe("HttpGatewayContentFetcher", () => {
  it("fetches bytes from a gateway and builds the path for a directory entry", async () => {
    const requests: string[] = [];
    const server = createServer((request, response) => {
      requests.push(request.url ?? "");
      if ((request.url ?? "").includes("index.html")) {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(indexHtml);
        return;
      }
      response.writeHead(404).end("not found");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const fetcher = new HttpGatewayContentFetcher({ gatewayBase: `http://127.0.0.1:${port}/ipfs/` });

    try {
      const body = await fetcher.fetch("bafyexamplecid", { path: "/index.html" });
      assert.equal(Buffer.from(body).toString("utf8"), indexHtml.toString("utf8"));
      assert.deepEqual(requests, ["/ipfs/bafyexamplecid/index.html"]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("turns a non-2xx response into IPFS_GATEWAY_ERROR", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(504).end("gateway timeout");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const fetcher = new HttpGatewayContentFetcher({ gatewayBase: `http://127.0.0.1:${port}` });

    try {
      await assert.rejects(fetcher.fetch("bafyexamplecid"), (error: unknown) => {
        assert.ok(error instanceof IpfsError);
        assert.equal(error.code, "IPFS_GATEWAY_ERROR");
        return true;
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("refuses a response larger than the configured limit", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200).end(Buffer.alloc(64, 0x61));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const fetcher = new HttpGatewayContentFetcher({ gatewayBase: `http://127.0.0.1:${port}`, maxBytes: 16 });

    try {
      await assert.rejects(fetcher.fetch("bafyexamplecid"), (error: unknown) => {
        assert.ok(error instanceof IpfsError);
        assert.equal(error.code, "IPFS_GATEWAY_ERROR");
        return true;
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("requires a gateway base", () => {
    assert.throws(() => new HttpGatewayContentFetcher({ gatewayBase: "  " }), IpfsError);
  });
});
