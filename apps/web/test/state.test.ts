import { describe, expect, it } from "vitest";

import {
  SECONDS_PER_YEAR,
  classifyName,
  graceEndsAt,
  isRegistrable,
  isRenewable,
  isResolvable,
  projectedExpiry,
} from "../lib/state";

const GRACE = 30n * 86400n;
const EXPIRY = 1_800_000_000n;

describe("classifyName", () => {
  it("treats an unregistered name as unregistered", () => {
    expect(classifyName({ exists: false, expiry: 0n, gracePeriod: GRACE, now: EXPIRY })).toBe("unregistered");
  });

  it("is active at the exact expiry second and inactive one second later", () => {
    expect(classifyName({ exists: true, expiry: EXPIRY, gracePeriod: GRACE, now: EXPIRY })).toBe("active");
    expect(classifyName({ exists: true, expiry: EXPIRY, gracePeriod: GRACE, now: EXPIRY + 1n })).toBe("grace");
  });

  it("stays in grace at the last grace second and becomes reclaimable one second after", () => {
    const lastGraceSecond = EXPIRY + GRACE;
    expect(classifyName({ exists: true, expiry: EXPIRY, gracePeriod: GRACE, now: lastGraceSecond })).toBe("grace");
    expect(classifyName({ exists: true, expiry: EXPIRY, gracePeriod: GRACE, now: lastGraceSecond + 1n })).toBe(
      "reclaimable",
    );
  });

  it("computes the grace end from expiry plus the registry's grace period", () => {
    expect(graceEndsAt(EXPIRY, GRACE)).toBe(EXPIRY + GRACE);
  });
});

describe("state capabilities", () => {
  it("allows registration only when never registered or past grace", () => {
    expect(isRegistrable("unregistered")).toBe(true);
    expect(isRegistrable("reclaimable")).toBe(true);
    expect(isRegistrable("active")).toBe(false);
    expect(isRegistrable("grace")).toBe(false);
  });

  it("allows resolution only while active", () => {
    expect(isResolvable("active")).toBe(true);
    expect(isResolvable("grace")).toBe(false);
  });

  it("allows renewal while active or in grace", () => {
    expect(isRenewable("active")).toBe(true);
    expect(isRenewable("grace")).toBe(true);
    expect(isRenewable("reclaimable")).toBe(false);
  });
});

describe("projectedExpiry", () => {
  it("extends the stored expiry while the name is active", () => {
    const now = EXPIRY - 10n * 86400n;
    expect(projectedExpiry(EXPIRY, now, 2n)).toBe(EXPIRY + 2n * SECONDS_PER_YEAR);
  });

  it("restarts from now during the grace period", () => {
    const now = EXPIRY + 86400n;
    expect(projectedExpiry(EXPIRY, now, 1n)).toBe(now + SECONDS_PER_YEAR);
  });

  it("matches the contract's 365-day year", () => {
    expect(SECONDS_PER_YEAR).toBe(31_536_000n);
    expect(projectedExpiry(0n, 1_000n, 10n)).toBe(1_000n + 315_360_000n);
  });
});
