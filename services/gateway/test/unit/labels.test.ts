import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { describeProblem, isReservedLabel, parseLabel } from "../../src/labels.js";

describe("parseLabel", () => {
  it("accepts canonical labels", () => {
    for (const label of ["doctor", "shop", "medroute", "abc", "a1b2c3", "a-b-c", "123"]) {
      assert.deepEqual(parseLabel(label), { ok: true, label });
    }
  });

  it("folds ASCII case the way the registry does", () => {
    assert.deepEqual(parseLabel("Doctor"), { ok: true, label: "doctor" });
  });

  it("rejects labels the registry would reject", () => {
    assert.deepEqual(parseLabel("ab"), { ok: false, problem: "too-short" });
    assert.deepEqual(parseLabel("a".repeat(64)), { ok: false, problem: "too-long" });
    assert.deepEqual(parseLabel("-abc"), { ok: false, problem: "edge-hyphen" });
    assert.deepEqual(parseLabel("abc-"), { ok: false, problem: "edge-hyphen" });
    assert.deepEqual(parseLabel("do ctor"), { ok: false, problem: "invalid-character" });
    assert.deepEqual(parseLabel("doctor_1"), { ok: false, problem: "invalid-character" });
    assert.deepEqual(parseLabel("ドクター"), { ok: false, problem: "invalid-character" });
    assert.deepEqual(parseLabel(""), { ok: false, problem: "empty" });
  });

  it("refuses punycode labels, because this protocol has no IDN policy", () => {
    assert.deepEqual(parseLabel("xn--mgbh0fb"), { ok: false, problem: "punycode" });
  });

  it("has an English explanation for every problem", () => {
    for (const problem of ["empty", "too-short", "too-long", "invalid-character", "edge-hyphen", "punycode"] as const) {
      assert.ok(describeProblem(problem).length > 0);
    }
  });
});

describe("isReservedLabel", () => {
  it("reserves infrastructure hosts", () => {
    assert.equal(isReservedLabel("www"), true);
    assert.equal(isReservedLabel("api"), true);
    assert.equal(isReservedLabel("doctor"), false);
  });
});
