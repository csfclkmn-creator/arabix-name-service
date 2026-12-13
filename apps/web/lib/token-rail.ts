import type { TokenRail } from "./hooks";

/**
 * Which payment rail a page starts on.
 *
 * The distinction between "no answer yet" and "no rail" is load-bearing: a build that is still
 * reading the rail must not fall back to the native currency, because a click in that window
 * would send the wrong write and the page would then switch rails and lose the transaction's
 * status. Only a deployment that genuinely has no token rail falls back.
 */
export type Rail = "token" | "eth";

export function defaultRail(rail: TokenRail | null | undefined): Rail {
  return rail === null ? "eth" : "token";
}

/** Writes are only offered once the rail's own data has arrived. */
export function railReady(rail: TokenRail | null | undefined, amount: bigint | null): boolean {
  if (rail === null || rail === undefined) return false;
  return amount !== null;
}
