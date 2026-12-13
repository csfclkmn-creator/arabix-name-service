import { describe, expect, it } from "vitest";

import { describeError } from "../lib/errors";

describe("describeError", () => {
  it("treats a wallet rejection as a cancellation, not a failure", () => {
    const described = describeError(new Error("User rejected the request."));
    expect(described.rejected).toBe(true);
    expect(described.title).toContain("المحفظة");
  });

  it("recognises a rejection by code 4001", () => {
    const error = Object.assign(new Error("whatever"), { code: 4001 });
    expect(describeError(error).rejected).toBe(true);
  });

  it("translates the contract's custom errors", () => {
    expect(describeError(new Error("reverted with custom error 'NameUnavailable(\"doctor\")'")).title).toContain(
      "محجوز",
    );
    expect(describeError(new Error("custom error 'NotAuthorizedToRenew(1)'")).title).toContain("التجديد");
    expect(describeError(new Error("custom error 'HyphenAtEdge()'")).title).toContain("شرطة");
  });

  it("explains an unfunded wallet", () => {
    expect(describeError(new Error("insufficient funds for gas * price + value")).title).toContain("الرصيد");
  });

  it("keeps the original message for support", () => {
    const described = describeError(new Error("some unexpected failure"));
    expect(described.title).toBe("فشلت العملية");
    expect(described.detail).toContain("some unexpected failure");
  });
});
