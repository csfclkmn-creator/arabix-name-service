import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { routeHost } from "../../src/host.js";

const BASE = "arabix.com";

describe("routeHost", () => {
  it("routes the apex domain", () => {
    assert.deepEqual(routeHost("arabix.com", BASE), { kind: "apex", host: "arabix.com" });
    assert.deepEqual(routeHost("ARABIX.COM", BASE), { kind: "apex", host: "arabix.com" });
    assert.deepEqual(routeHost("arabix.com:8443", BASE), { kind: "apex", host: "arabix.com" });
    assert.deepEqual(routeHost("arabix.com.", BASE), { kind: "apex", host: "arabix.com" });
  });

  it("routes one label under the base domain", () => {
    assert.deepEqual(routeHost("doctor.arabix.com", BASE), {
      kind: "label",
      host: "doctor.arabix.com",
      label: "doctor",
    });
    assert.deepEqual(routeHost("Doctor.Arabix.Com:443", BASE), {
      kind: "label",
      host: "doctor.arabix.com",
      label: "doctor",
    });
  });

  it("rejects a deeper subdomain instead of folding it into the parent", () => {
    assert.equal(routeHost("a.b.arabix.com", BASE).kind, "subdomain");
    assert.equal(routeHost("pay.doctor.arabix.com", BASE).kind, "subdomain");
  });

  it("refuses any host that is not under the base domain", () => {
    assert.equal(routeHost("evil.example", BASE).kind, "foreign");
    assert.equal(routeHost("arabix.com.evil.example", BASE).kind, "foreign");
    assert.equal(routeHost("notarabix.com", BASE).kind, "foreign");
    assert.equal(routeHost("doctor.arabix.com.evil.example", BASE).kind, "foreign");
  });

  it("refuses malformed hosts", () => {
    assert.deepEqual(routeHost(undefined, BASE), { kind: "invalid", reason: "missing" });
    assert.deepEqual(routeHost("", BASE), { kind: "invalid", reason: "missing" });
    assert.deepEqual(routeHost("arabix.com/path", BASE), { kind: "invalid", reason: "malformed" });
    assert.deepEqual(routeHost("arabix.com@evil.example", BASE), { kind: "invalid", reason: "malformed" });
    assert.deepEqual(routeHost("arabix com", BASE), { kind: "invalid", reason: "malformed" });
    assert.deepEqual(routeHost("[::1]:8080", BASE), { kind: "invalid", reason: "malformed" });
    assert.deepEqual(routeHost("arabix.com:notaport", BASE), { kind: "invalid", reason: "port" });
    assert.deepEqual(routeHost("arabix.com:99999", BASE), { kind: "invalid", reason: "port" });
    assert.deepEqual(routeHost("arabix.com:80:80", BASE), { kind: "invalid", reason: "port" });
    assert.deepEqual(routeHost("127.0.0.1", BASE), { kind: "invalid", reason: "ip-literal" });
  });

  it("does not treat a hostname that merely ends in the base domain as inside it", () => {
    assert.equal(routeHost("xarabix.com", BASE).kind, "foreign");
  });
});
