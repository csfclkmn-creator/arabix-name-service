/**
 * The UI's name rules must be the contract's name rules. These tests replay the shared case
 * table (`packages/resolution/test/fixtures/name-cases.json`), which is the same table the
 * Solidity suite asserts, through the app's `parseInput`.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { parseInput } from "../lib/names";

interface Case {
  readonly input: string;
  readonly expected: string;
  readonly source: string;
}

const fixturePath = fileURLToPath(new URL("../../../packages/resolution/test/fixtures/name-cases.json", import.meta.url));
const cases = JSON.parse(readFileSync(fixturePath, "utf8")) as Case[];

describe("parseInput", () => {
  it("loads the shared case table", () => {
    expect(cases.length).toBeGreaterThanOrEqual(9);
  });

  for (const testCase of cases) {
    const expectedCode = /^[A-Z_]+$/.test(testCase.expected) ? testCase.expected : null;

    it(`${testCase.input === "" ? "(empty)" : testCase.input} → ${testCase.expected}`, () => {
      const result = parseInput(testCase.input);
      if (expectedCode === null) {
        expect(result.parsed?.label).toBe(testCase.expected);
        expect(result.error).toBeNull();
      } else if (testCase.input === "") {
        // An empty field is a neutral state in the UI, not an error message.
        expect(result.parsed).toBeNull();
        expect(result.error).toBeNull();
      } else {
        expect(result.parsed).toBeNull();
        expect(result.code).toBe(expectedCode);
      }
    });
  }

  it("accepts a bare label and a full name with or without a trailing dot", () => {
    for (const input of ["doctor", "doctor.arabix", "doctor.arabix.", "  Doctor.arabix  "]) {
      const result = parseInput(input);
      expect(result.parsed?.name).toBe("doctor.arabix");
      expect(result.parsed?.label).toBe("doctor");
    }
  });

  it("rejects subdomains and other namespaces", () => {
    expect(parseInput("a.doctor.arabix").code).toBe("INVALID_NAME");
    expect(parseInput("doctor.eth").code).toBe("WRONG_NAMESPACE");
  });

  it("produces the same token id for the same label regardless of case", () => {
    expect(parseInput("Doctor").parsed?.tokenId).toBe(parseInput("doctor").parsed?.tokenId);
    expect(parseInput("doctor").parsed?.labelhash).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
