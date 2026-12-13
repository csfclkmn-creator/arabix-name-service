import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { keccak256, toBytes } from "viem";

import {
  ARABIX_SUFFIX,
  InvalidNameError,
  isArabixName,
  labelhashOf,
  normalizeLabel,
  parseName,
  tokenIdOf,
  tryParseName,
} from "../../src/index.js";

function catchCode(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    if (error instanceof InvalidNameError) return error.code;
    throw error;
  }
}

describe("normalizeLabel", () => {
  it("folds upper case ASCII to lower case", () => {
    assert.equal(normalizeLabel("DOCTOR"), "doctor");
    assert.equal(normalizeLabel("Doctor"), "doctor");
  });

  it("keeps digits and internal hyphens", () => {
    assert.equal(normalizeLabel("a1b"), "a1b");
    assert.equal(normalizeLabel("x-y-z"), "x-y-z");
    assert.equal(normalizeLabel("clinic-01"), "clinic-01");
  });

  it("accepts the shortest and longest allowed labels", () => {
    assert.equal(normalizeLabel("abc"), "abc");
    const longest = "a".repeat(63);
    assert.equal(normalizeLabel(longest), longest);
  });

  it("rejects an empty label", () => {
    assert.equal(catchCode(() => normalizeLabel("")), "EMPTY_NAME");
  });

  it("rejects labels shorter than three bytes and longer than sixty-three", () => {
    assert.equal(catchCode(() => normalizeLabel("ab")), "NAME_TOO_SHORT");
    assert.equal(catchCode(() => normalizeLabel("a".repeat(64))), "NAME_TOO_LONG");
  });

  it("rejects characters outside a-z, 0-9 and hyphen", () => {
    for (const input of ["do_ct", "do ctor", "do.ctor", "döctor", "do+ctor", "do/ctor"]) {
      assert.equal(catchCode(() => normalizeLabel(input)), "INVALID_CHARACTER", input);
    }
  });

  it("rejects a leading or trailing hyphen", () => {
    assert.equal(catchCode(() => normalizeLabel("-doctor")), "HYPHEN_AT_EDGE");
    assert.equal(catchCode(() => normalizeLabel("doctor-")), "HYPHEN_AT_EDGE");
  });

  it("is idempotent, like the Solidity fuzz test", () => {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789-";
    let seed = 12345;
    for (let round = 0; round < 200; round++) {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      const length = 3 + (seed % 20);
      let raw = "";
      for (let i = 0; i < length; i++) {
        seed = (seed * 1103515245 + 12345) % 2 ** 31;
        raw += alphabet[seed % alphabet.length];
      }
      if (raw.startsWith("-")) raw = `a${raw.slice(1)}`;
      if (raw.endsWith("-")) raw = `${raw.slice(0, -1)}a`;
      const once = normalizeLabel(raw);
      assert.equal(normalizeLabel(once), once);
    }
  });
});

describe("parseName", () => {
  it("parses a canonical name into label, labelhash and token id", () => {
    const parsed = parseName("doctor.arabix");
    assert.equal(parsed.name, "doctor.arabix");
    assert.equal(parsed.label, "doctor");
    assert.equal(parsed.labelhash, keccak256(toBytes("doctor")));
    assert.equal(parsed.tokenId, BigInt(keccak256(toBytes("doctor"))));
  });

  it("normalizes the label and the suffix", () => {
    const parsed = parseName("  Doctor.ARABIX  ");
    assert.equal(parsed.name, `doctor${ARABIX_SUFFIX}`);
    assert.equal(parsed.label, "doctor");
  });

  it("accepts a trailing root dot", () => {
    assert.equal(parseName("doctor.arabix.").name, "doctor.arabix");
  });

  it("rejects a name in another namespace", () => {
    assert.equal(catchCode(() => parseName("doctor.eth")), "WRONG_NAMESPACE");
    assert.equal(catchCode(() => parseName("doctor")), "WRONG_NAMESPACE");
  });

  it("rejects subdomains, which this protocol version does not support", () => {
    assert.equal(catchCode(() => parseName("a.doctor.arabix")), "INVALID_NAME");
  });

  it("rejects an invalid label inside a valid namespace", () => {
    assert.equal(catchCode(() => parseName("ab.arabix")), "NAME_TOO_SHORT");
    assert.equal(catchCode(() => parseName("doc_tor.arabix")), "INVALID_CHARACTER");
  });
});

describe("tryParseName and isArabixName", () => {
  it("returns a result instead of throwing", () => {
    const ok = tryParseName("shop.arabix");
    assert.equal(ok.ok, true);
    const bad = tryParseName("shop.eth");
    assert.equal(bad.ok, false);
    if (!bad.ok) {
      assert.equal(bad.error.code, "WRONG_NAMESPACE");
    }
    assert.equal(isArabixName("shop.arabix"), true);
    assert.equal(isArabixName("shop.eth"), false);
  });
});

describe("hashing helpers", () => {
  it("labelhashOf and tokenIdOf agree", () => {
    const labelhash = labelhashOf("medroute");
    assert.ok(labelhash.startsWith("0x"));
    assert.equal(labelhash.length, 66);
    assert.equal(tokenIdOf("medroute"), BigInt(labelhash));
  });

  it("keeps distinct labels distinct", () => {
    assert.notEqual(labelhashOf("doctor"), labelhashOf("docto"));
  });
});

interface SharedCase {
  input: string;
  expected: string;
  source: string;
}

const sharedCases = JSON.parse(
  readFileSync(new URL("../fixtures/name-cases.json", import.meta.url), "utf8"),
) as SharedCase[];

describe("case table shared with the Solidity NameUtils suite", () => {
  for (const testCase of sharedCases) {
    it(`${JSON.stringify(testCase.input)} -> ${testCase.expected} (${testCase.source})`, () => {
      const result = tryParseName(`${testCase.input}.arabix`);
      const actual = result.ok ? result.value.label : result.error.code;
      assert.equal(actual, testCase.expected);
    });
  }
});
