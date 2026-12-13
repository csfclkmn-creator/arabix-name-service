/** Display formatting. Pure functions, unit-tested in `test/format.test.ts`. */

import { formatEther, formatUnits } from "viem";

const AR_LOCALE = "ar-EG";

/**
 * Trim a wei amount to a short ETH string: 0.002, 0.0025, 1.25.
 *
 * A non-zero amount smaller than the precision is never printed as "0": it becomes "<0.000001",
 * because a price that reads as free is worse than an imprecise one.
 */
export function formatEth(wei: bigint, maxFractionDigits = 6): string {
  const raw = formatEther(wei);
  if (!raw.includes(".")) return raw;
  const [whole, fraction = ""] = raw.split(".");
  const trimmed = fraction.slice(0, maxFractionDigits).replace(/0+$/, "");
  if (trimmed.length > 0) return `${whole}.${trimmed}`;
  if (wei > 0n) return `<0.${"0".repeat(Math.max(0, maxFractionDigits - 1))}1`;
  return whole ?? "0";
}

export function formatEthWithUnit(wei: bigint): string {
  return `${formatEth(wei)} ETH`;
}

/**
 * A token amount at the token's own scale: 30_000000 with 6 decimals reads "30", never
 * "30000000". A non-zero amount below the printed precision is shown as "<0.01", so a price
 * never reads as free.
 */
export function formatToken(amount: bigint, decimals: number, maxFractionDigits = 2): string {
  const raw = formatUnits(amount, decimals);
  if (!raw.includes(".")) return raw;
  const [whole, fraction = ""] = raw.split(".");
  const trimmed = fraction.slice(0, maxFractionDigits).replace(/0+$/, "");
  if (trimmed.length > 0) return `${whole}.${trimmed}`;
  if (amount > 0n) return `<0.${"0".repeat(Math.max(0, maxFractionDigits - 1))}1`;
  return whole ?? "0";
}

export function formatTokenWithUnit(amount: bigint, decimals: number, symbol: string): string {
  return `${formatToken(amount, decimals)} ${symbol}`;
}

/** Basis points as a percentage: 250 → "2.5%", 1000 → "10%", 125 → "1.25%". */
export function formatBps(bps: number): string {
  const percent = (bps / 100).toFixed(2).replace(/\.?0+$/, "");
  return `${percent}%`;
}

/** Chain timestamps are seconds; `Date` and `Intl` want milliseconds. */
export function toDate(seconds: bigint | number): Date {
  const value = typeof seconds === "bigint" ? Number(seconds) : seconds;
  return new Date(value * 1000);
}

/** Gregorian calendar and Latin digits, so a date is unambiguous next to Latin domain names. */
export function formatDate(seconds: bigint | number): string {
  return new Intl.DateTimeFormat(AR_LOCALE, {
    dateStyle: "medium",
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: "UTC",
  }).format(toDate(seconds));
}

export function formatDateTime(seconds: bigint | number): string {
  return new Intl.DateTimeFormat(AR_LOCALE, {
    dateStyle: "medium",
    timeStyle: "short",
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: "UTC",
  }).format(toDate(seconds));
}

export function shortAddress(value: string, size = 4): string {
  if (value.length <= 2 + size * 2) return value;
  return `${value.slice(0, 2 + size)}…${value.slice(-size)}`;
}

/** Long uint256 token ids are label hashes: keep the ends readable. */
export function shortTokenId(tokenId: bigint): string {
  const text = tokenId.toString(10);
  if (text.length <= 12) return text;
  return `${text.slice(0, 6)}…${text.slice(-4)}`;
}

const ARABIC_PLURALS: ReadonlyArray<readonly [number, string, string, string]> = [
  [1, "ثانية", "ثانيتان", "ثوانٍ"],
  [60, "دقيقة", "دقيقتان", "دقائق"],
  [3600, "ساعة", "ساعتان", "ساعات"],
  [86400, "يوم", "يومان", "أيام"],
  [2592000, "شهر", "شهران", "أشهر"],
  [31536000, "سنة", "سنتان", "سنوات"],
];

/** "in 29 days" / "3 days ago" in Arabic, for expiry and history rows. */
export function formatRelative(secondsDelta: number): string {
  const past = secondsDelta < 0;
  let remaining = Math.abs(secondsDelta);
  let unit = ARABIC_PLURALS[0]!;
  for (const candidate of ARABIC_PLURALS) {
    if (remaining >= candidate[0]) unit = candidate;
  }
  let count = Math.max(1, Math.floor(remaining / unit[0]));
  // Twelve months reads as "سنة", and a span a few seconds short of a year is still a year.
  if (unit[0] === 2_592_000 && count >= 12) unit = ARABIC_PLURALS[ARABIC_PLURALS.length - 1]!;
  count = Math.max(1, Math.floor(remaining / unit[0]));
  const [, singular, dual, plural] = unit;
  const word = count === 1 ? singular : count === 2 ? dual : plural;
  const amount = count === 1 || count === 2 ? "" : `${count} `;
  return past ? `منذ ${amount}${word}`.trim() : `خلال ${amount}${word}`.trim();
}

/** Expiry as a duration from a reference timestamp. */
export function formatUntil(expiry: bigint, now: bigint): string {
  return formatRelative(Number(expiry - now));
}

export function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}
