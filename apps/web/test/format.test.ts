import { describe, expect, it } from "vitest";

import {
  formatBps,
  formatDate,
  formatEth,
  formatRelative,
  formatToken,
  formatTokenWithUnit,
  formatUntil,
  shortAddress,
  shortTokenId,
} from "../lib/format";

describe("formatEth", () => {
  it("prints exact wei amounts without trailing zeros", () => {
    expect(formatEth(2_000_000_000_000_000n)).toBe("0.002");
    expect(formatEth(1_000_000_000_000_000_000n)).toBe("1");
    expect(formatEth(2_500_000_000_000_000n)).toBe("0.0025");
  });

  it("never prints a non-zero price as zero", () => {
    expect(formatEth(1n)).toBe("<0.000001");
    expect(formatEth(999_999_999_999n)).toBe("<0.000001");
    expect(formatEth(1_234_567_890_000_000_000n, 4)).toBe("1.2345");
    expect(formatEth(0n)).toBe("0");
  });
});

describe("shortAddress and shortTokenId", () => {
  it("keeps the ends of an address readable", () => {
    expect(shortAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8")).toBe("0x7099…79C8");
  });

  it("keeps a short token id whole and truncates a label hash", () => {
    expect(shortTokenId(42n)).toBe("42");
    expect(shortTokenId(123456789012345678901234567890n)).toBe("123456…7890");
  });
});

describe("dates", () => {
  it("formats a chain timestamp as a Gregorian date", () => {
    // 2026-12-13T00:00:00Z
    expect(formatDate(1_797_120_000n)).toContain("2026");
  });
});

describe("formatRelative", () => {
  it("uses Arabic dual and plural forms", () => {
    expect(formatRelative(86400)).toBe("خلال يوم");
    expect(formatRelative(2 * 86400)).toBe("خلال يومان");
    expect(formatRelative(5 * 86400)).toBe("خلال 5 أيام");
    expect(formatRelative(-86400)).toBe("منذ يوم");
  });

  it("reads a year as a year, not as twelve months", () => {
    expect(formatRelative(365 * 86400)).toBe("خلال سنة");
    expect(formatRelative(365 * 86400 - 10)).toBe("خلال سنة");
    expect(formatRelative(2 * 365 * 86400)).toBe("خلال سنتان");
  });

  it("rounds down to the largest whole unit", () => {
    expect(formatRelative(90 * 86400)).toBe("خلال 3 أشهر");
    expect(formatRelative(3600 * 5)).toBe("خلال 5 ساعات");
  });

  it("computes from an expiry timestamp", () => {
    expect(formatUntil(1_000n + 86400n, 1_000n)).toBe("خلال يوم");
    expect(formatUntil(1_000n, 1_000n + 2n * 86400n)).toBe("منذ يومان");
  });
});

describe("formatToken", () => {
  it("reads a 6-decimal amount as dollars, not base units", () => {
    expect(formatToken(30_000000n, 6)).toBe("30");
    expect(formatToken(15_000000n, 6)).toBe("15");
    expect(formatToken(97_500_000n, 6)).toBe("97.5");
    expect(formatToken(2_500_000n, 6)).toBe("2.5");
  });

  it("keeps a fraction of a cent visible", () => {
    expect(formatToken(1_234_567n, 6)).toBe("1.23");
    expect(formatToken(1n, 6)).toBe("<0.01");
    expect(formatToken(0n, 6)).toBe("0");
  });

  it("honours the token's own scale", () => {
    expect(formatToken(30_000000000000000000n, 18)).toBe("30");
    expect(formatTokenWithUnit(30_000000n, 6, "USDC")).toBe("30 USDC");
  });
});

describe("formatBps", () => {
  it("prints a fee in basis points as a percentage", () => {
    expect(formatBps(250)).toBe("2.5%");
    expect(formatBps(1000)).toBe("10%");
    expect(formatBps(0)).toBe("0%");
    expect(formatBps(125)).toBe("1.25%");
  });
});
