/**
 * On-chain activity, built from logs.
 *
 * There is no indexer behind this app, so history is read straight from the chain: the registry,
 * registrar, resolver and NFT events for the names the connected wallet controls. That is the
 * honest source — it shows what the contracts actually emitted, not a cached summary — and it
 * means an empty list means "no matching events in the scanned block range", which the UI says
 * explicitly.
 */

import { keccak256, toBytes, type Address, type Hex } from "viem";

export type ActivityKind =
  | "registered"
  | "renewed"
  | "reclaimed"
  | "resolver-changed"
  | "payment"
  | "record-updated"
  | "records-cleared"
  | "transferred"
  | "approval"
  | "token-payment"
  | "listed"
  | "delisted"
  | "sold"
  | "listing-updated"
  | "listing-pruned";

export interface ActivityItem {
  readonly id: string;
  readonly kind: ActivityKind;
  /** Domain the event belongs to, when it can be resolved from the event itself. */
  readonly name: string | null;
  readonly tokenId: bigint | null;
  readonly title: string;
  readonly detail: string | null;
  readonly txHash: Hex;
  readonly blockNumber: bigint;
  /** Seconds since epoch, filled in once the block is read. */
  readonly timestamp: bigint | null;
}

export const ACTIVITY_LABELS: Readonly<Record<ActivityKind, string>> = {
  registered: "تسجيل",
  renewed: "تجديد",
  reclaimed: "إعادة تسجيل بعد الانتهاء",
  "resolver-changed": "تغيير الـ resolver",
  payment: "دفعة",
  "record-updated": "تحديث سجل",
  "records-cleared": "مسح السجلات",
  transferred: "نقل ملكية",
  approval: "تفويض",
  "token-payment": "دفعة USDC",
  listed: "عرض للبيع",
  delisted: "إلغاء العرض",
  sold: "بيع في السوق",
  "listing-updated": "تحديث العرض",
  "listing-pruned": "إزالة عرض منتهٍ",
};

export const ACTIVITY_TONES: Readonly<Record<ActivityKind, "success" | "info" | "warning" | "neutral">> = {
  registered: "success",
  renewed: "success",
  reclaimed: "warning",
  "resolver-changed": "info",
  payment: "info",
  "record-updated": "info",
  "records-cleared": "warning",
  transferred: "info",
  approval: "neutral",
  "token-payment": "success",
  listed: "info",
  delisted: "neutral",
  sold: "success",
  "listing-updated": "info",
  "listing-pruned": "warning",
};

/** Raw shape this module needs from a decoded log, kept narrow so tests can build one. */
export interface DecodedLog {
  readonly eventName: string;
  readonly args: Record<string, unknown>;
  readonly address: Address;
  readonly transactionHash: Hex;
  readonly blockNumber: bigint;
  readonly logIndex: number;
}

/**
 * `string indexed key` stores the hash of the key, not the key, so a decoded log only carries a
 * 32-byte digest. The standard keys are short and known, so their digests can be matched back to
 * a readable name instead of showing an opaque hash.
 */
const KNOWN_TEXT_KEYS = ["url", "email", "avatar", "description", "name", "twitter", "github"] as const;
const TEXT_KEY_DIGESTS = new Map<string, string>(
  KNOWN_TEXT_KEYS.map((key) => [keccak256(toBytes(key)).toLowerCase(), key]),
);

function textKeyName(value: unknown): string | null {
  const raw = asString(value);
  if (raw === null) return null;
  return TEXT_KEY_DIGESTS.get(raw.toLowerCase()) ?? null;
}

function asBigInt(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asAddress(value: unknown): Address | null {
  return typeof value === "string" && value.startsWith("0x") && value.length === 42 ? (value as Address) : null;
}

/** Turn one decoded log into a display row, or null for events this app does not show. */
export function describeLog(log: DecodedLog): ActivityItem | null {
  const base = {
    id: `${log.transactionHash}-${log.logIndex}`,
    txHash: log.transactionHash,
    blockNumber: log.blockNumber,
    timestamp: null,
  } as const;

  const args = log.args;

  switch (log.eventName) {
    case "Registered": {
      const label = asString(args["label"]);
      return {
        ...base,
        kind: "registered",
        name: label === null ? null : `${label}.arabix`,
        tokenId: asBigInt(args["tokenId"]),
        title: "تم تسجيل الاسم",
        detail: asString(args["expiry"]) === null ? null : null,
      };
    }
    case "Renewed": {
      const label = asString(args["label"]);
      return {
        ...base,
        kind: "renewed",
        name: label === null ? null : `${label}.arabix`,
        tokenId: asBigInt(args["tokenId"]),
        title: "تم تجديد الاسم",
        detail: null,
      };
    }
    case "Reclaimed": {
      const label = asString(args["label"]);
      return {
        ...base,
        kind: "reclaimed",
        name: label === null ? null : `${label}.arabix`,
        tokenId: asBigInt(args["tokenId"]),
        title: "أُعيد تسجيل الاسم بعد انتهاء فترة السماح",
        detail: null,
      };
    }
    case "ResolverChanged":
      return {
        ...base,
        kind: "resolver-changed",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "تم تغيير الـ resolver",
        detail: asAddress(args["resolver"]),
      };
    case "PaymentCollected":
      return {
        ...base,
        kind: "payment",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "تم تحصيل رسوم",
        detail: null,
      };
    case "AddrChanged":
      return {
        ...base,
        kind: "record-updated",
        name: null,
        tokenId: asBigInt(args["labelhash"]),
        title: "تحديث سجل عنوان المحفظة",
        detail: asAddress(args["addr"]),
      };
    case "ContenthashChanged":
      return {
        ...base,
        kind: "record-updated",
        name: null,
        tokenId: asBigInt(args["labelhash"]),
        title: "تحديث سجل محتوى IPFS",
        detail: null,
      };
    case "TextChanged":
      return {
        ...base,
        kind: "record-updated",
        name: null,
        tokenId: asBigInt(args["labelhash"]),
        title: "تحديث سجل نصي",
        detail: textKeyName(args["key"]),
      };
    case "MetadataChanged":
      return {
        ...base,
        kind: "record-updated",
        name: null,
        tokenId: asBigInt(args["labelhash"]),
        title: "تحديث metadata مخصّصة",
        detail: textKeyName(args["key"]),
      };
    case "RecordsCleared":
      return {
        ...base,
        kind: "records-cleared",
        name: null,
        tokenId: asBigInt(args["labelhash"]),
        title: "مُسحت سجلات الاسم بعد إعادة التسجيل",
        detail: null,
      };
    case "Transfer": {
      const to = asAddress(args["to"]);
      const from = asAddress(args["from"]);
      if (from === null || to === null) return null;
      if (from === "0x0000000000000000000000000000000000000000") return null; // mint, shown as Registered
      if (to === "0x0000000000000000000000000000000000000000") return null; // burn, shown as Reclaimed
      return {
        ...base,
        kind: "transferred",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "تم نقل ملكية الاسم",
        detail: to,
      };
    }
    case "TokenPaymentCollected":
      return {
        ...base,
        kind: "token-payment",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "دفعة بالـ USDC إلى الخزنة",
        detail: asAddress(args["token"]),
      };
    case "Listed":
      return {
        ...base,
        kind: "listed",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "عُرض الاسم للبيع",
        detail: null,
      };
    case "ListingUpdated":
      return {
        ...base,
        kind: "listing-updated",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "تحديث سعر العرض",
        detail: null,
      };
    case "Delisted":
      return {
        ...base,
        kind: "delisted",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "أُلغى عرض البيع",
        detail: null,
      };
    case "ListingPruned":
      return {
        ...base,
        kind: "listing-pruned",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "أُزيل عرض لم يعد قابلًا للتنفيذ",
        detail: null,
      };
    case "Sold":
      return {
        ...base,
        kind: "sold",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "بيع الاسم في السوق",
        detail: asAddress(args["buyer"]),
      };
    case "Approval":
      return {
        ...base,
        kind: "approval",
        name: null,
        tokenId: asBigInt(args["tokenId"]),
        title: "تم تفويض عنوان على الاسم",
        detail: asAddress(args["approved"]),
      };
    default:
      return null;
  }
}

/** Newest first; equal block and log index keeps the on-chain order. */
export function sortActivity(items: readonly ActivityItem[]): ActivityItem[] {
  // `sort` on a fresh copy: the input is a readonly array and must not be reordered in place.
  // oxlint-disable-next-line unicorn/no-array-sort
  return [...items].sort((a, b) => {
    if (a.blockNumber === b.blockNumber) return Number(b.id.localeCompare(a.id));
    return a.blockNumber > b.blockNumber ? -1 : 1;
  });
}
