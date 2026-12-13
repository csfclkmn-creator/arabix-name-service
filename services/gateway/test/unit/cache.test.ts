import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SingleFlight, TtlCache } from "../../src/cache.js";

describe("TtlCache", () => {
  it("returns a value until its deadline and then forgets it", () => {
    let now = 1_000;
    const cache = new TtlCache<string, number>(10, () => now);
    cache.set("a", 1, now + 500);

    assert.equal(cache.get("a"), 1);
    now += 499;
    assert.equal(cache.get("a"), 1);
    now += 1;
    assert.equal(cache.get("a"), undefined);
  });

  it("refuses to store an already-expired entry", () => {
    const cache = new TtlCache<string, number>(10, () => 1_000);
    cache.set("a", 1, 999);
    assert.equal(cache.get("a"), undefined);
    assert.equal(cache.size, 0);
  });

  it("evicts the least recently used entry at the ceiling", () => {
    let now = 0;
    const cache = new TtlCache<string, number>(2, () => now);
    cache.set("a", 1, now + 10_000);
    cache.set("b", 2, now + 10_000);
    assert.equal(cache.get("a"), 1);
    cache.set("c", 3, now + 10_000);

    assert.equal(cache.size, 2);
    assert.equal(cache.get("b"), undefined);
    assert.equal(cache.get("a"), 1);
    assert.equal(cache.get("c"), 3);
  });

  it("never grows past its ceiling under churn", () => {
    let now = 0;
    const cache = new TtlCache<number, number>(5, () => now);
    for (let i = 0; i < 500; i++) {
      cache.set(i, i, now + 10_000);
      now += 1;
    }
    assert.equal(cache.size, 5);
  });
});

describe("SingleFlight", () => {
  it("runs one promise for concurrent callers with the same key", async () => {
    const flight = new SingleFlight<string, string>();
    let calls = 0;
    const work = async (): Promise<string> => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return "value";
    };

    const [a, b, c] = await Promise.all([flight.run("k", work), flight.run("k", work), flight.run("k", work)]);
    assert.deepEqual([a, b, c], ["value", "value", "value"]);
    assert.equal(calls, 1);
    assert.equal(flight.size, 0);
  });

  it("does not cache failures", async () => {
    const flight = new SingleFlight<string, string>();
    let calls = 0;
    const failing = async (): Promise<string> => {
      calls += 1;
      throw new Error("boom");
    };

    await assert.rejects(() => flight.run("k", failing));
    await assert.rejects(() => flight.run("k", failing));
    assert.equal(calls, 2);
  });
});
