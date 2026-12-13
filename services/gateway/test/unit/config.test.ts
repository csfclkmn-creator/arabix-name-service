import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { loadConfig, parseBaseDomain, parseIpfsGateway } from "../../src/config.js";

const base = {
  ARABIX_RPC_URL: "https://sepolia.base.org",
  ARABIX_REGISTRY: "0x00000000000000000000000000000000000000aa",
  GATEWAY_BASE_DOMAIN: "arabix.com",
  IPFS_GATEWAY_URL: "https://ipfs.io/ipfs/",
};

describe("parseBaseDomain", () => {
  it("normalizes a bare domain", () => {
    assert.equal(parseBaseDomain("Arabix.COM."), "arabix.com");
  });

  it("refuses a wildcard, a scheme, a path and an IP", () => {
    for (const value of ["*.arabix.com", "https://arabix.com", "arabix.com/gateway", "127.0.0.1", "localhost", "arabix", "arabix..com", "arabix.com:8080"]) {
      assert.throws(() => parseBaseDomain(value), Error, value);
    }
  });

  it("refuses a private or single-label host", () => {
    assert.throws(() => parseBaseDomain("internal.local"));
  });
});

describe("parseIpfsGateway", () => {
  it("keeps a public gateway and trims trailing slashes", () => {
    assert.equal(parseIpfsGateway("https://ipfs.io/ipfs/", { allowPrivate: false, baseDomain: "arabix.com" }), "https://ipfs.io/ipfs");
  });

  it("refuses a private gateway when private upstreams are off", () => {
    assert.throws(() => parseIpfsGateway("http://127.0.0.1:8080/ipfs", { allowPrivate: false, baseDomain: "arabix.com" }));
    assert.throws(() => parseIpfsGateway("http://169.254.169.254/latest", { allowPrivate: false, baseDomain: "arabix.com" }));
  });

  it("allows a loopback gateway when the operator says so explicitly", () => {
    assert.equal(
      parseIpfsGateway("http://127.0.0.1:8080/ipfs", { allowPrivate: true, baseDomain: "arabix.com" }),
      "http://127.0.0.1:8080/ipfs",
    );
  });

  it("refuses a gateway that points back at the gateway's own domain", () => {
    assert.throws(() => parseIpfsGateway("https://ipfs.arabix.com", { allowPrivate: true, baseDomain: "arabix.com" }));
  });

  it("refuses credentials and query strings", () => {
    assert.throws(() => parseIpfsGateway("https://user:pass@ipfs.io/ipfs", { allowPrivate: false, baseDomain: "arabix.com" }));
    assert.throws(() => parseIpfsGateway("https://ipfs.io/ipfs?x=1", { allowPrivate: false, baseDomain: "arabix.com" }));
    assert.throws(() => parseIpfsGateway("ftp://ipfs.io/ipfs", { allowPrivate: false, baseDomain: "arabix.com" }));
  });
});

describe("loadConfig", () => {
  it("loads a complete configuration", () => {
    const config = loadConfig(base);
    assert.equal(config.baseDomain, "arabix.com");
    assert.deepEqual(config.ipfsGateways, ["https://ipfs.io/ipfs"]);
    assert.equal(config.allowPrivateUpstreams, false);
    assert.equal(config.chain.chainId, 84532);
    assert.ok(config.reservedLabels.includes("www"));
  });

  it("parses boolean flags strictly, so \"false\" is false", () => {
    const config = loadConfig({ ...base, GATEWAY_ALLOW_PRIVATE_UPSTREAMS: "false" });
    assert.equal(config.allowPrivateUpstreams, false);
    const enabled = loadConfig({ ...base, GATEWAY_ALLOW_PRIVATE_UPSTREAMS: "true" });
    assert.equal(enabled.allowPrivateUpstreams, true);
  });

  it("accepts several IPFS gateways for failover", () => {
    const config = loadConfig({ ...base, IPFS_GATEWAY_URL: "https://ipfs.io/ipfs, https://dweb.link/ipfs" });
    assert.deepEqual(config.ipfsGateways, ["https://ipfs.io/ipfs", "https://dweb.link/ipfs"]);
  });

  it("starts without an IPFS gateway, because resolution and forwarding still work", () => {
    const config = loadConfig({ ...base, IPFS_GATEWAY_URL: "" });
    assert.deepEqual(config.ipfsGateways, []);
  });

  it("refuses an incomplete or invalid configuration", () => {
    assert.throws(() => loadConfig({ ...base, ARABIX_REGISTRY: "" }));
    assert.throws(() => loadConfig({ ...base, ARABIX_RPC_URL: "not-a-url" }));
    assert.throws(() => loadConfig({ ...base, GATEWAY_BASE_DOMAIN: "*.arabix.com" }));
    assert.throws(() => loadConfig({ ...base, IPFS_GATEWAY_URL: "http://127.0.0.1:1/ipfs" }));
  });

  it("requires TLS cert and key together", () => {
    assert.throws(() => loadConfig({ ...base, GATEWAY_TLS_CERT_PATH: "/tmp/cert.pem" }));
    const config = loadConfig({ ...base, GATEWAY_TLS_CERT_PATH: "/tmp/cert.pem", GATEWAY_TLS_KEY_PATH: "/tmp/key.pem" });
    assert.deepEqual(config.tls, { certPath: "/tmp/cert.pem", keyPath: "/tmp/key.pem" });
  });
});
