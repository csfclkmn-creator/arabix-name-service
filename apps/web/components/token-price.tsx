"use client";

import { formatToken } from "../lib/format";

/**
 * A token amount at the token's own scale, rendered left-to-right so "30 USDC" never becomes
 * "USDC 30" inside an RTL line.
 */
export function TokenPrice({
  amount,
  decimals,
  symbol,
  suffix,
}: {
  amount: bigint;
  decimals: number;
  symbol: string;
  suffix?: string;
}) {
  return (
    <span dir="ltr" style={{ unicodeBidi: "isolate", display: "inline-block" }}>
      {formatToken(amount, decimals)} {symbol}
      {suffix === undefined ? null : <span className="small muted"> / {suffix}</span>}
    </span>
  );
}
