import { describe, expect, it } from "vitest";

import { keccak256, toBytes } from "viem";

import { describeLog, sortActivity, type ActivityItem } from "../lib/activity";

const ADDRESS = "0x00000000000000000000000000000000000000aa" as const;
const TX = `0x${"11".repeat(32)}` as const;

function log(eventName: string, args: Record<string, unknown>, blockNumber = 10n, logIndex = 0) {
  return { eventName, args, address: ADDRESS, transactionHash: TX, blockNumber, logIndex };
}

describe("describeLog", () => {
  it("describes a registration with its name and token id", () => {
    const item = describeLog(log("Registered", { tokenId: 7n, label: "doctor", owner: ADDRESS, expiry: 1n, paid: 1n }));
    expect(item?.kind).toBe("registered");
    expect(item?.name).toBe("doctor.arabix");
    expect(item?.tokenId).toBe(7n);
  });

  it("skips the mint transfer that every registration also emits", () => {
    const mint = describeLog(log("Transfer", { from: "0x0000000000000000000000000000000000000000", to: ADDRESS, tokenId: 7n }));
    expect(mint).toBeNull();
  });

  it("skips the burn that a reclaim also emits", () => {
    const burn = describeLog(log("Transfer", { from: ADDRESS, to: "0x0000000000000000000000000000000000000000", tokenId: 7n }));
    expect(burn).toBeNull();
  });

  it("describes a real transfer with the recipient", () => {
    const item = describeLog(log("Transfer", { from: ADDRESS, to: "0x00000000000000000000000000000000000000bb", tokenId: 7n }));
    expect(item?.kind).toBe("transferred");
    expect(item?.detail).toBe("0x00000000000000000000000000000000000000bb");
  });

  it("maps resolver record writes onto the token id space", () => {
    const item = describeLog(log("TextChanged", { labelhash: 7n, key: "url", value: "https://example.com" }));
    expect(item?.kind).toBe("record-updated");
    expect(item?.tokenId).toBe(7n);
  });

  it("recovers a standard text key from its indexed digest", () => {
    // `string indexed key` puts keccak256(key) in the topic, so the log carries the digest.
    const item = describeLog(
      log("TextChanged", { labelhash: 7n, key: keccak256(toBytes("url")), value: "https://example.com" }),
    );
    expect(item?.detail).toBe("url");
  });

  it("does not invent a name for an unknown key digest", () => {
    const item = describeLog(
      log("TextChanged", { labelhash: 7n, key: keccak256(toBytes("clinic-id")), value: "cairo-01" }),
    );
    expect(item?.detail).toBeNull();
  });

  it("ignores events the app does not display", () => {
    expect(describeLog(log("ApprovalForAll", { owner: ADDRESS, operator: ADDRESS, approved: true }))).toBeNull();
  });
});

describe("sortActivity", () => {
  it("puts the newest block first", () => {
    const items: ActivityItem[] = [
      { id: "a", kind: "registered", name: null, tokenId: 1n, title: "", detail: null, txHash: TX, blockNumber: 5n, timestamp: null },
      { id: "b", kind: "renewed", name: null, tokenId: 1n, title: "", detail: null, txHash: TX, blockNumber: 9n, timestamp: null },
    ];
    expect(sortActivity(items).map((item) => item.id)).toEqual(["b", "a"]);
  });
});

describe("marketplace and token payment events", () => {
  it("describes a USDC payment with the token that was paid", () => {
    const item = describeLog(
      log("TokenPaymentCollected", {
        tokenId: 7n,
        payer: ADDRESS,
        token: "0x00000000000000000000000000000000000000cc",
        fee: 30_000000n,
      }),
    );
    expect(item?.kind).toBe("token-payment");
    expect(item?.detail).toBe("0x00000000000000000000000000000000000000cc");
  });

  it("describes the listing lifecycle", () => {
    expect(
      describeLog(log("Listed", { tokenId: 7n, seller: ADDRESS, token: ADDRESS, price: 1n, expiresAt: 2n }))?.kind,
    ).toBe("listed");
    expect(describeLog(log("ListingUpdated", { tokenId: 7n, price: 1n, expiresAt: 2n }))?.kind).toBe("listing-updated");
    expect(describeLog(log("Delisted", { tokenId: 7n, seller: ADDRESS }))?.kind).toBe("delisted");
    expect(describeLog(log("ListingPruned", { tokenId: 7n, seller: ADDRESS, reason: 3 }))?.kind).toBe("listing-pruned");
  });

  it("describes a sale with the buyer", () => {
    const item = describeLog(
      log("Sold", {
        tokenId: 7n,
        seller: ADDRESS,
        buyer: "0x00000000000000000000000000000000000000dd",
        token: ADDRESS,
        price: 100_000000n,
        fee: 2_500_000n,
        sellerProceeds: 97_500_000n,
      }),
    );
    expect(item?.kind).toBe("sold");
    expect(item?.detail).toBe("0x00000000000000000000000000000000000000dd");
  });
});
