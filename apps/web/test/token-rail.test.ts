import { describe, expect, it } from "vitest";

import type { TokenRail } from "../lib/hooks";
import { defaultRail, railReady } from "../lib/token-rail";

const RAIL: TokenRail = {
  token: "0x00000000000000000000000000000000000000aa",
  symbol: "USDC",
  decimals: 6,
  treasury: "0x00000000000000000000000000000000000000bb",
  priceOracle: null,
};

describe("defaultRail", () => {
  it("stays on the token rail while the rail is still loading", () => {
    // `undefined` means "no answer yet", not "no token rail": falling back to the native currency
    // here let a click send the wrong write and then lose its status when the rail resolved.
    expect(defaultRail(undefined)).toBe("token");
  });

  it("stays on the token rail when the deployment has one", () => {
    expect(defaultRail(RAIL)).toBe("token");
  });

  it("falls back only when the deployment genuinely has no token rail", () => {
    expect(defaultRail(null)).toBe("eth");
  });
});

describe("railReady", () => {
  it("refuses writes until the rail and the quote have both arrived", () => {
    expect(railReady(undefined, 5_000000n)).toBe(false);
    expect(railReady(null, 5_000000n)).toBe(false);
    expect(railReady(RAIL, null)).toBe(false);
    expect(railReady(RAIL, 5_000000n)).toBe(true);
  });
});
