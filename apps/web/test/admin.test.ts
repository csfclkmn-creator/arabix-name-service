import { describe, expect, it } from "vitest";

import {
  ADMIN_LIMITS,
  ADMIN_POWERS,
  canOpenPanel,
  canReadDiagnostics,
  classifyAdminIdentity,
  classifyLifecycle,
  classifyOperation,
  collapseNames,
  reconcile,
  summarizeMarketplace,
  summarizeNames,
  summarizeRenewals,
  summarizeRevenue,
  type LifecycleEvent,
  type MarketplaceEvent,
  type PaymentEvent,
} from "../lib/admin";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const DAY = 86_400n;

function lifecycle(overrides: Partial<LifecycleEvent> = {}): LifecycleEvent {
  return {
    kind: "registered",
    tokenId: 1n,
    label: "doctor",
    expiry: 1_000n,
    blockNumber: 10n,
    txHash: "0xaa",
    ...overrides,
  };
}

describe("collapseNames", () => {
  it("keeps one row per name and takes the latest lifecycle event", () => {
    const rows = collapseNames([
      lifecycle({ blockNumber: 10n, expiry: 100n }),
      lifecycle({ kind: "renewed", blockNumber: 20n, expiry: 200n }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.expiry).toBe(200n);
    expect(rows[0]?.lastKind).toBe("renewed");
  });

  it("does not let a reclaim erase the registration written in the same transaction", () => {
    // A reclaim burns the old token and registers the name again: Reclaimed then Registered.
    const rows = collapseNames([
      lifecycle({ kind: "reclaimed", blockNumber: 30n, expiry: 0n }),
      lifecycle({ kind: "registered", blockNumber: 30n, expiry: 900n }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.expiry).toBe(900n);
    expect(rows[0]?.lastKind).toBe("registered");
  });

  it("keeps separate names separate", () => {
    const rows = collapseNames([
      lifecycle({ tokenId: 1n, label: "doctor" }),
      lifecycle({ tokenId: 2n, label: "shop" }),
    ]);
    const labels = rows.map((row) => row.label);
    labels.sort();
    expect(labels).toEqual(["doctor", "shop"]);
  });
});

describe("classifyLifecycle", () => {
  it("is active before expiry, in grace inside the window, reclaimable after it", () => {
    expect(classifyLifecycle(1_000n, 900n, 100n)).toBe("active");
    expect(classifyLifecycle(1_000n, 1_000n, 100n)).toBe("active");
    expect(classifyLifecycle(1_000n, 1_001n, 100n)).toBe("grace");
    expect(classifyLifecycle(1_000n, 1_100n, 100n)).toBe("grace");
    expect(classifyLifecycle(1_000n, 1_101n, 100n)).toBe("reclaimable");
  });
});

describe("summarizeNames", () => {
  const names = [
    { tokenId: 1n, label: "a", expiry: 2_000n, lastKind: "registered" as const, lastBlock: 1n },
    { tokenId: 2n, label: "b", expiry: 1_050n, lastKind: "registered" as const, lastBlock: 1n },
    { tokenId: 3n, label: "c", expiry: 900n, lastKind: "registered" as const, lastBlock: 1n },
    { tokenId: 4n, label: "d", expiry: 2_000n, lastKind: "registered" as const, lastBlock: 1n },
  ];

  it("splits by state and counts names expiring soon", () => {
    const summary = summarizeNames(names, 1_000n, 100n, 30);
    expect(summary.total).toBe(4);
    expect(summary.active).toBe(3);
    expect(summary.grace).toBe(1);
    expect(summary.reclaimable).toBe(0);
    // All three active names expire inside the 30-day window; the grace name is not active.
    expect(summary.expiringSoon).toBe(3);
  });

  it("reports an expired total that is grace plus reclaimable", () => {
    const withExpired = [
      { tokenId: 1n, label: "live", expiry: 2_000n, lastKind: "registered" as const, lastBlock: 1n },
      { tokenId: 2n, label: "grace", expiry: 950n, lastKind: "registered" as const, lastBlock: 1n },
      { tokenId: 3n, label: "gone", expiry: 100n, lastKind: "registered" as const, lastBlock: 1n },
    ];
    const summary = summarizeNames(withExpired, 1_000n, 100n, 30);
    expect(summary.expired).toBe(2);
    expect(summary.expired).toBe(summary.grace + summary.reclaimable);
    expect(summary.active + summary.expired).toBe(summary.total);
  });

  it("treats a zero-length grace period as no grace at all", () => {
    const summary = summarizeNames(names, 1_000n, 0n, 30);
    expect(summary.grace).toBe(0);
    expect(summary.reclaimable).toBe(1);
  });
});

describe("summarizeRenewals", () => {
  it("counts renewals, unique names and the recent window in chain time", () => {
    const events = [
      lifecycle({ kind: "registered", blockNumber: 1n }),
      lifecycle({ kind: "renewed", blockNumber: 10n }),
      lifecycle({ kind: "renewed", blockNumber: 11n }),
      lifecycle({ kind: "renewed", tokenId: 2n, blockNumber: 12n }),
    ];
    const blockTimes = new Map([
      ["10", 1_000n - 5n * DAY],
      ["11", 1_000n - 100n * DAY],
      ["12", 1_000n - 1n * DAY],
    ]);

    const summary = summarizeRenewals(events, blockTimes, 1_000n, 30);
    expect(summary.total).toBe(3);
    expect(summary.uniqueNames).toBe(2);
    // Two renewals inside the 30-day window: the one five days ago and the one yesterday.
    expect(summary.recent).toBe(2);
  });

  it("does not count a renewal whose block time is unknown as recent", () => {
    const summary = summarizeRenewals([lifecycle({ kind: "renewed", blockNumber: 99n })], new Map(), 1_000n, 30);
    expect(summary.total).toBe(1);
    expect(summary.recent).toBe(0);
  });
});

describe("summarizeRevenue", () => {
  const registrations: LifecycleEvent[] = [
    lifecycle({ kind: "registered", tokenId: 1n, txHash: "0x01" }),
    lifecycle({ kind: "registered", tokenId: 2n, txHash: "0x02" }),
  ];
  const renewals: LifecycleEvent[] = [lifecycle({ kind: "renewed", tokenId: 1n, txHash: "0x03" })];

  const payments: PaymentEvent[] = [
    { tokenId: 1n, amount: 1_000n, rail: "native", blockNumber: 1n, txHash: "0x01" },
    { tokenId: 2n, amount: 30_000_000n, rail: "token", blockNumber: 2n, txHash: "0x02" },
    { tokenId: 1n, amount: 500n, rail: "native", blockNumber: 3n, txHash: "0x03" },
  ];

  it("separates the two rails instead of adding wei to token units", () => {
    const summary = summarizeRevenue([...registrations, ...renewals], payments);
    expect(summary.native).toBe(1_500n);
    expect(summary.token).toBe(30_000_000n);
    expect(summary.nativePayments).toBe(2);
    expect(summary.tokenPayments).toBe(1);
  });

  it("attributes a payment to a registration or a renewal by its transaction", () => {
    const summary = summarizeRevenue([...registrations, ...renewals], payments);
    expect(summary.registrations.native).toBe(1_000n);
    expect(summary.registrations.token).toBe(30_000_000n);
    expect(summary.renewals.native).toBe(500n);
    expect(summary.renewals.token).toBe(0n);
  });

  it("keeps a payment with no lifecycle event in the totals only", () => {
    const summary = summarizeRevenue(
      [registrations[0]!],
      [
        { tokenId: 1n, amount: 1_000n, rail: "native", blockNumber: 1n, txHash: "0x01" },
        { tokenId: 9n, amount: 42n, rail: "native", blockNumber: 4n, txHash: "0x04" },
      ],
    );
    expect(summary.native).toBe(1_042n);
    expect(summary.registrations.native).toBe(1_000n);
  });

  it("attributes a reclaim-and-register transaction to the registration", () => {
    const summary = summarizeRevenue(
      [
        lifecycle({ kind: "reclaimed", tokenId: 5n, txHash: "0x05" }),
        lifecycle({ kind: "registered", tokenId: 5n, txHash: "0x05" }),
      ],
      [{ tokenId: 5n, amount: 7n, rail: "native", blockNumber: 5n, txHash: "0x05" }],
    );
    expect(summary.registrations.native).toBe(7n);
    expect(summary.renewals.native).toBe(0n);
  });
});

describe("summarizeMarketplace", () => {
  it("counts listings, sales, volume and fees", () => {
    const events: MarketplaceEvent[] = [
      { kind: "listed", tokenId: 1n, price: 100n, fee: 0n, blockNumber: 1n, txHash: "0x1" },
      { kind: "listed", tokenId: 2n, price: 200n, fee: 0n, blockNumber: 2n, txHash: "0x2" },
      { kind: "sold", tokenId: 1n, price: 100n, fee: 2n, blockNumber: 3n, txHash: "0x3" },
      { kind: "delisted", tokenId: 2n, price: 0n, fee: 0n, blockNumber: 4n, txHash: "0x4" },
      { kind: "pruned", tokenId: 3n, price: 0n, fee: 0n, blockNumber: 5n, txHash: "0x5" },
    ];
    const summary = summarizeMarketplace(events);
    expect(summary.listings).toBe(2);
    expect(summary.sales).toBe(1);
    expect(summary.delistings).toBe(1);
    expect(summary.pruned).toBe(1);
    expect(summary.volume).toBe(100n);
    expect(summary.fees).toBe(2n);
  });
});

describe("reconcile", () => {
  const indexed = [
    { tokenId: 1n, label: "doctor", expiry: 100n },
    { tokenId: 2n, label: "shop", expiry: 200n },
  ];

  it("passes when the chain agrees with the logs", () => {
    const result = reconcile(indexed, [
      { tokenId: 1n, label: "doctor", expiry: 100n, exists: true },
      { tokenId: 2n, label: "shop", expiry: 200n, exists: true },
    ]);
    expect(result.ok).toBe(true);
    expect(result.checked).toBe(2);
  });

  it("reports a missing name, a different label and a different expiry", () => {
    const result = reconcile(indexed, [
      { tokenId: 1n, label: "doctor", expiry: 100n, exists: false },
      { tokenId: 2n, label: "shop", expiry: 201n, exists: true },
    ]);
    expect(result.ok).toBe(false);
    expect(result.mismatches.map((row) => row.reason)).toEqual(["missing", "expiry"]);
  });

  it("ignores a confirmed row it was not asked about", () => {
    const result = reconcile([indexed[0]!], [
      { tokenId: 1n, label: "doctor", expiry: 100n, exists: true },
      { tokenId: 9n, label: "other", expiry: 1n, exists: true },
    ]);
    expect(result.checked).toBe(1);
    expect(result.ok).toBe(true);
  });
});

describe("admin identity", () => {
  it("classifies a wallet by what it holds", () => {
    expect(classifyAdminIdentity({ treasurer: true, multisigOwner: false })).toBe("treasurer");
    expect(classifyAdminIdentity({ treasurer: false, multisigOwner: true })).toBe("governance");
    expect(classifyAdminIdentity({ treasurer: false, multisigOwner: false })).toBe("none");
  });

  it("lets every administrative identity open the panel and read diagnostics, and nobody else", () => {
    for (const identity of ["treasurer", "governance"] as const) {
      expect(canOpenPanel(identity)).toBe(true);
      expect(canReadDiagnostics(identity)).toBe(true);
    }
    expect(canOpenPanel("none")).toBe(false);
    expect(canReadDiagnostics("none")).toBe(false);
  });
});

describe("classifyOperation", () => {
  const operation = { id: "0x1", target: "0xabc", data: "0x", scheduledAt: 100n, readyAt: 200n };

  it("is pending before the timelock's own timestamp and ready at it", () => {
    expect(classifyOperation(operation, 199n, new Set(), new Set())).toBe("pending");
    expect(classifyOperation(operation, 200n, new Set(), new Set())).toBe("ready");
  });

  it("reports executed and cancelled operations as such", () => {
    expect(classifyOperation(operation, 300n, new Set(["0x1"]), new Set())).toBe("executed");
    expect(classifyOperation(operation, 300n, new Set(), new Set(["0x1"]))).toBe("cancelled");
  });

  it("expires an operation that sat unexecuted for two weeks", () => {
    expect(classifyOperation(operation, 200n + 15n * DAY, new Set(), new Set())).toBe("expired");
  });
});

describe("the documented powers table", () => {
  it("gives every power a holder and a bound", () => {
    for (const power of ADMIN_POWERS) {
      expect(["owner", "treasurer"]).toContain(power.holder);
      expect(power.bound.length).toBeGreaterThan(0);
      expect(power.effect.length).toBeGreaterThan(0);
    }
  });

  it("keeps every policy setter behind the owner, so the timelock delays it", () => {
    const policy = [
      "setGracePeriod",
      "setMinLabelLength",
      "setTierPrices / setLengthPrice",
      "setFeeBps",
    ];
    for (const fn of policy) {
      for (const power of ADMIN_POWERS.filter((entry) => entry.fn === fn)) {
        expect(power.holder).toBe("owner");
        expect(power.bound).toContain("timelock");
      }
    }
  });

  it("lists no operator role, because the protocol has none", () => {
    for (const power of ADMIN_POWERS) {
      expect(power.fn.toLowerCase()).not.toContain("operator");
      expect(power.holder).not.toBe("operator");
    }
  });

  it("grants no delegated role the power to change policy", () => {
    const delegated = ADMIN_POWERS.filter((power) => power.holder !== "owner");
    for (const power of delegated) {
      expect(power.holder).toBe("treasurer");
      expect(power.fn.toLowerCase()).toMatch(/withdraw|sweep/);
    }
  });

  it("contains no power that moves a name", () => {
    for (const power of ADMIN_POWERS) {
      expect(power.fn.toLowerCase()).not.toMatch(/transfer|seize|confiscate/);
      // `mint`/`burn` appear only as a description of who may mint, never as an admin function.
      expect(power.fn.toLowerCase()).not.toMatch(/^mint|^burn/);
    }
  });

  it("states the limits explicitly, including the absence of a seizure path", () => {
    expect(ADMIN_LIMITS.length).toBeGreaterThan(3);
    expect(ADMIN_LIMITS.join(" ")).toContain("تنقل اسمًا خارج محفظة مالكه");
  });
});

/**
 * The powers table is prose the panel renders, and prose drifts. This guard reads the Solidity
 * sources in this repository and fails when a row names a function that no longer exists on that
 * contract, which is how a stale `setRoles` row survived the change that removed it.
 */
const SOURCE_BY_CONTRACT: Readonly<Record<string, string>> = {
  ArabixRegistry: "contracts/src/ArabixRegistry.sol",
  ArabixRegistrar: "contracts/src/ArabixRegistrar.sol",
  ArabixNFT: "contracts/src/ArabixNFT.sol",
  ArabixTreasury: "contracts/src/ArabixTreasury.sol",
  ArabixTokenTreasury: "contracts/src/ArabixTokenTreasury.sol",
  ArabixPriceOracle: "contracts/src/ArabixPriceOracle.sol",
  ArabixUSDPriceOracle: "contracts/src/ArabixUSDPriceOracle.sol",
  ArabixMarketplace: "contracts/src/ArabixMarketplace.sol",
  ArabixRoles: "contracts/src/ArabixRoles.sol",
};

function contractSource(contract: string): string {
  const relative = SOURCE_BY_CONTRACT[contract];
  expect(relative, `no source is mapped for ${contract}`).toBeDefined();
  return readFileSync(resolve(process.cwd(), "../..", relative ?? ""), "utf8");
}

describe("the powers table matches the contracts it documents", () => {
  it("names only functions that exist in that contract's source", () => {
    for (const power of ADMIN_POWERS) {
      const source = contractSource(power.contract);
      for (const fn of power.fn.split(" / ")) {
        expect(source.includes(`function ${fn}(`), `${power.contract}.${fn} is documented but absent from the source`).toBe(
          true,
        );
      }
    }
  });
});
