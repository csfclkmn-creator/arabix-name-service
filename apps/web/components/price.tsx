"use client";

import { formatEth } from "../lib/format";

/**
 * A price, rendered left-to-right so "0.002 ETH" never becomes "ETH 0.002" inside an RTL line.
 */
export function Price({ wei, suffix }: { wei: bigint; suffix?: string }) {
  return (
    <span dir="ltr" style={{ unicodeBidi: "isolate", display: "inline-block" }}>
      {formatEth(wei)} ETH
      {suffix === undefined ? null : <span className="small muted"> / {suffix}</span>}
    </span>
  );
}
