/**
 * Label parsing for a request.
 *
 * The rules are not re-implemented here: `normalizeLabel` from the resolution SDK is the same
 * function the app uses to quote a name, and it mirrors `NameUtils.normalize` in the contracts.
 * A label the gateway accepts is therefore exactly a label the registry would accept, which is
 * what keeps the address bar and the chain in agreement.
 *
 * One addition on top of the contract rules: `xn--` labels are refused. The protocol has no
 * IDN policy yet (docs/threat-model.md, T-02), so a punycode label is a homograph waiting to
 * happen rather than a name this gateway should serve.
 */

import { InvalidNameError, normalizeLabel } from "@arabix/resolution";

export type LabelProblem =
  | "empty"
  | "too-short"
  | "too-long"
  | "invalid-character"
  | "edge-hyphen"
  | "punycode";

export type LabelResult = { readonly ok: true; readonly label: string } | { readonly ok: false; readonly problem: LabelProblem };

/**
 * Infrastructure hostnames that must never be answered with user content.
 *
 * `www`, `app`, `api` and friends are how a deployment addresses its own services. If the
 * wildcard record sent them to the gateway, a registered name could shadow them. The registry
 * has no reserved list yet (docs/roadmap.md phase 5), so the gateway refuses these labels
 * outright and says so; the durable fix is an on-chain reserved list.
 */
export const RESERVED_LABELS: readonly string[] = [
  "arabix",
  "admin",
  "api",
  "app",
  "assets",
  "auth",
  "cdn",
  "dashboard",
  "dev",
  "dns",
  "docs",
  "gateway",
  "graphql",
  "health",
  "imap",
  "ipfs",
  "login",
  "mail",
  "ns1",
  "ns2",
  "ns3",
  "rpc",
  "smtp",
  "staging",
  "static",
  "status",
  "test",
  "www",
];

const PROBLEM_BY_CODE: Readonly<Record<string, LabelProblem>> = {
  EMPTY_NAME: "empty",
  NAME_TOO_SHORT: "too-short",
  NAME_TOO_LONG: "too-long",
  INVALID_CHARACTER: "invalid-character",
  HYPHEN_AT_EDGE: "edge-hyphen",
  INVALID_NAME: "invalid-character",
};

export function parseLabel(raw: string): LabelResult {
  if (raw.trim().length === 0) {
    return { ok: false, problem: "empty" };
  }

  let label: string;
  try {
    label = normalizeLabel(raw);
  } catch (error) {
    if (error instanceof InvalidNameError) {
      return { ok: false, problem: PROBLEM_BY_CODE[error.code] ?? "invalid-character" };
    }
    throw error;
  }

  if (label.startsWith("xn--")) {
    return { ok: false, problem: "punycode" };
  }

  return { ok: true, label };
}

export function isReservedLabel(label: string, reserved: readonly string[] = RESERVED_LABELS): boolean {
  return reserved.includes(label);
}

/** Human-readable English explanation for a rejected label, used by the error page. */
export function describeProblem(problem: LabelProblem): string {
  switch (problem) {
    case "empty":
      return "The request did not contain a name.";
    case "too-short":
      return "A name must be at least 3 characters.";
    case "too-long":
      return "A name must be at most 63 characters.";
    case "invalid-character":
      return "A name may only use the letters a-z, the digits 0-9 and internal hyphens.";
    case "edge-hyphen":
      return "A name may not start or end with a hyphen.";
    case "punycode":
      return "Internationalized (punycode) names are not supported by this protocol version.";
  }
}
