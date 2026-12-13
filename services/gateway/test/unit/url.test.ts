import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { describeTargetProblem, validateExternalTarget } from "../../src/url.js";

const options = { baseDomain: "arabix.com" };

describe("validateExternalTarget", () => {
  it("accepts a public https URL unchanged", () => {
    const result = validateExternalTarget("https://medroute.example/doctor?x=1#top", options);
    assert.equal(result.ok, true);
    assert.equal(result.ok && result.url, "https://medroute.example/doctor?x=1#top");
  });

  it("refuses plain http", () => {
    assert.deepEqual(validateExternalTarget("http://example.com", options), { ok: false, problem: "insecure-scheme" });
  });

  it("refuses every non-web scheme, including script and data URLs", () => {
    for (const value of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "ftp://example.com", "file:///etc/passwd", "ipfs://bafy"]) {
      const result = validateExternalTarget(value, options);
      assert.equal(result.ok, false, value);
    }
  });

  it("refuses credentials in the authority", () => {
    assert.deepEqual(validateExternalTarget("https://trusted.example@evil.example/", options), {
      ok: false,
      problem: "credentials",
    });
    assert.deepEqual(validateExternalTarget("https://user:pass@evil.example/", options), {
      ok: false,
      problem: "credentials",
    });
  });

  it("refuses IP literals, private hosts and single-label hosts", () => {
    assert.deepEqual(validateExternalTarget("https://93.184.216.34/", options), { ok: false, problem: "ip-literal" });
    assert.deepEqual(validateExternalTarget("https://[2606:4700::1111]/", options), { ok: false, problem: "ip-literal" });
    assert.deepEqual(validateExternalTarget("https://localhost/", options), { ok: false, problem: "private-host" });
    assert.deepEqual(validateExternalTarget("https://metadata.google.internal/", options), {
      ok: false,
      problem: "private-host",
    });
    assert.deepEqual(validateExternalTarget("https://intranet/", options), { ok: false, problem: "single-label" });
  });

  it("refuses targets that would loop back through a gateway", () => {
    assert.deepEqual(validateExternalTarget("https://arabix.com/", options), { ok: false, problem: "gateway-domain" });
    assert.deepEqual(validateExternalTarget("https://doctor.arabix.com/", options), {
      ok: false,
      problem: "gateway-domain",
    });
    assert.deepEqual(validateExternalTarget("https://doctor.arabix/", options), { ok: false, problem: "arabix-domain" });
  });

  it("refuses control characters and over-long values", () => {
    assert.deepEqual(validateExternalTarget("https://example.com/\nX: y", options), {
      ok: false,
      problem: "control-characters",
    });
    assert.deepEqual(validateExternalTarget(`https://example.com/${"a".repeat(2100)}`, options), {
      ok: false,
      problem: "too-long",
    });
  });

  it("treats empty and unparseable values as problems, not crashes", () => {
    assert.deepEqual(validateExternalTarget("   ", options), { ok: false, problem: "empty" });
    assert.deepEqual(validateExternalTarget("https://", options), { ok: false, problem: "not-a-url" });
  });

  it("has an explanation for every problem", () => {
    for (const problem of [
      "empty",
      "too-long",
      "control-characters",
      "not-a-url",
      "insecure-scheme",
      "credentials",
      "ip-literal",
      "private-host",
      "single-label",
      "gateway-domain",
      "arabix-domain",
    ] as const) {
      assert.ok(describeTargetProblem(problem).length > 0);
    }
  });
});
