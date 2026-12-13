import { describe, expect, it } from "vitest";

import { describeError } from "../lib/errors";

/**
 * Failure states a person actually meets in the browser: a wallet that is not installed, a
 * wallet on the wrong chain, an RPC that rate-limits or drops the connection, a transaction that
 * reverts without a known custom error. Each one has to produce an Arabic sentence and keep the
 * original text, so a support conversation can start from something.
 */
describe("wallet and RPC failure states", () => {
  it("recognises a wallet that is not installed", () => {
    const described = describeError(new Error("window.ethereum is undefined"));
    expect(described.title).toBeTruthy();
    expect(described.rejected).toBe(false);
    expect(described.detail).toContain("window.ethereum");
  });

  it("recognises a connection that never opened", () => {
    const described = describeError(new Error("Provider not found: no injected provider"));
    expect(described.rejected).toBe(false);
    expect(described.detail).toContain("Provider not found");
  });

  it("treats a dropped RPC connection as an RPC problem, not a failed payment", () => {
    const described = describeError(new Error("TypeError: Failed to fetch"));
    expect(described.title).toContain("RPC");
    expect(described.rejected).toBe(false);
  });

  it("treats a rate-limited RPC as an RPC problem", () => {
    const described = describeError(new Error("HTTP request failed. Status: 429 Too Many Requests"));
    expect(described.title).toContain("RPC");
  });

  it("recognises a timeout", () => {
    const described = describeError(new Error("request timeout after 30000ms"));
    expect(described.title).toContain("RPC");
  });

  it("recognises a wallet on the wrong chain", () => {
    const described = describeError(new Error("Chain mismatch: wallet is on 1, app expects 84532"));
    expect(described.title).toContain("شبكة");
  });

  it("recognises a wallet that refused the switch", () => {
    const described = describeError(new Error("User rejected the request."));
    expect(described.rejected).toBe(true);
  });

  it("keeps an unknown revert visible instead of pretending it was a cancellation", () => {
    const described = describeError(new Error("execution reverted: some unmapped reason"));
    expect(described.rejected).toBe(false);
    expect(described.title).toBe("فشلت العملية");
    expect(described.detail).toContain("some unmapped reason");
  });

  it("prefers a contract error over the generic fallback, even when wrapped", () => {
    const wrapped = new Error(
      "ContractFunctionExecutionError: reverted with custom error 'NameUnavailable(\"doctor\")'",
    );
    expect(describeError(wrapped).title).toContain("محجوز");
  });

  it("always returns a non-empty title and the original message", () => {
    for (const input of ["", "weird", new Error(""), null, undefined, 42]) {
      const described = describeError(input);
      expect(described.title.length).toBeGreaterThan(0);
      expect(typeof described.detail).toBe("string");
    }
  });
});
