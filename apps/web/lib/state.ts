/**
 * Name lifecycle state, derived the same way the contracts derive it.
 *
 * `ArabixRegistry` compares against `block.timestamp`, so every caller here takes the chain's
 * timestamp rather than the browser clock. The boundary rules mirror the contract exactly:
 * active while `now <= expiry`, grace while `expiry < now <= expiry + gracePeriod`, and
 * reclaimable after that. One second of difference matters and is unit-tested.
 */

export type NameState = "unregistered" | "active" | "grace" | "reclaimable";

export const SECONDS_PER_YEAR = 365n * 24n * 60n * 60n;

export interface StateInput {
  readonly exists: boolean;
  /** Stored expiry in seconds. Zero when the name was never registered. */
  readonly expiry: bigint;
  readonly gracePeriod: bigint;
  /** Chain time in seconds (`block.timestamp`). */
  readonly now: bigint;
}

export function classifyName(input: StateInput): NameState {
  if (!input.exists || input.expiry === 0n) return "unregistered";
  if (input.now <= input.expiry) return "active";
  if (input.now <= input.expiry + input.gracePeriod) return "grace";
  return "reclaimable";
}

/** True while the registry accepts a new registration: never registered, or past grace. */
export function isRegistrable(state: NameState): boolean {
  return state === "unregistered" || state === "reclaimable";
}

/** True while the resolver serves records: only while active. */
export function isResolvable(state: NameState): boolean {
  return state === "active";
}

/** Renewal is allowed while active or in grace, and only by the owner or an operator. */
export function isRenewable(state: NameState): boolean {
  return state === "active" || state === "grace";
}

/**
 * The expiry a renewal would produce, mirroring `ArabixRegistry.extend`:
 * extend from the stored expiry while it is still in the future, otherwise from `now`.
 */
export function projectedExpiry(expiry: bigint, now: bigint, termYears: bigint): bigint {
  const base = expiry > now ? expiry : now;
  return base + termYears * SECONDS_PER_YEAR;
}

export function graceEndsAt(expiry: bigint, gracePeriod: bigint): bigint {
  return expiry + gracePeriod;
}

export const STATE_LABELS: Readonly<Record<NameState, string>> = {
  unregistered: "متاح للتسجيل",
  active: "نشط",
  grace: "في فترة السماح",
  reclaimable: "منتهي وقابل لإعادة التسجيل",
};

export const STATE_TONES: Readonly<Record<NameState, "success" | "warning" | "danger" | "neutral">> = {
  unregistered: "success",
  active: "success",
  grace: "warning",
  reclaimable: "danger",
};
