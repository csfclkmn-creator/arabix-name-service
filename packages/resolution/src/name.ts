/**
 * Name normalization, validation and hashing.
 *
 * This is a deliberate mirror of `contracts/src/libraries/NameUtils.sol`. The registry only
 * accepts a label that is already canonical (`NonCanonicalLabel` otherwise), so the SDK must
 * apply exactly the same rules locally or it would quote a name the chain rejects. The two
 * implementations are kept in sync by the tests in `test/unit/name.test.ts`, which assert the
 * same table of cases the Solidity suite covers.
 *
 * Scope, matching the contracts: ASCII `a-z`, `0-9` and internal hyphens, 3 to 63 bytes.
 * Arabic-script and other IDN labels are rejected rather than approximated, because accepting
 * them without a UTS-46 plus mixed-script policy would create homograph impersonation risk.
 */

import { keccak256, toBytes } from "viem";

import { InvalidNameError } from "./errors.js";

export const ARABIX_TLD = "arabix";
export const ARABIX_SUFFIX = ".arabix";
export const MIN_LABEL_LENGTH = 3;
export const MAX_LABEL_LENGTH = 63;

export type Labelhash = `0x${string}`;

export interface ParsedName {
  /** Canonical full name, for example `doctor.arabix`. */
  readonly name: string;
  /** Canonical label, for example `doctor`. */
  readonly label: string;
  /** `keccak256(bytes(label))`, the value the resolver keys records by. */
  readonly labelhash: Labelhash;
  /** The same value as the ERC-721 token id. */
  readonly tokenId: bigint;
}

/**
 * Normalizes one label the way `NameUtils.normalize` does: upper case ASCII is folded to lower
 * case, every other byte must be `a-z`, `0-9` or `-`, the label may not start or end with `-`,
 * and the length must be 3..63 bytes.
 */
export function normalizeLabel(input: string): string {
  if (input.length === 0) {
    throw new InvalidNameError("EMPTY_NAME", "label is empty");
  }

  const bytes = toBytes(input);
  const out = new Uint8Array(bytes.length);

  for (let i = 0; i < bytes.length; i++) {
    const raw = bytes[i];
    if (raw === undefined) {
      throw new InvalidNameError("INVALID_NAME", "label byte could not be read");
    }
    let value = raw;
    if (value >= 0x41 && value <= 0x5a) {
      value += 0x20;
    }
    const isLowerAlpha = value >= 0x61 && value <= 0x7a;
    const isDigit = value >= 0x30 && value <= 0x39;
    const isHyphen = value === 0x2d;
    if (!isLowerAlpha && !isDigit && !isHyphen) {
      throw new InvalidNameError(
        "INVALID_CHARACTER",
        `label contains a character outside a-z, 0-9 and "-" (byte 0x${raw.toString(16).padStart(2, "0")} at index ${i})`,
        { details: { index: i, byte: raw } },
      );
    }
    out[i] = value;
  }

  const length = out.length;
  if (length < MIN_LABEL_LENGTH || length > MAX_LABEL_LENGTH) {
    throw new InvalidNameError(
      length < MIN_LABEL_LENGTH ? "NAME_TOO_SHORT" : "NAME_TOO_LONG",
      `label must be ${MIN_LABEL_LENGTH}..${MAX_LABEL_LENGTH} bytes, got ${length}`,
      { details: { length } },
    );
  }

  if (out[0] === 0x2d || out[length - 1] === 0x2d) {
    throw new InvalidNameError("HYPHEN_AT_EDGE", "label may not start or end with a hyphen");
  }

  return new TextDecoder().decode(out);
}

/** `keccak256(bytes(label))`. The label must already be canonical. */
export function labelhashOf(label: string): Labelhash {
  return keccak256(toBytes(label));
}

/** The ERC-721 token id for a canonical label: the labelhash read as a `uint256`. */
export function tokenIdOf(label: string): bigint {
  return BigInt(labelhashOf(label));
}

/**
 * Splits a full `.arabix` name into label and namespace and validates both.
 *
 * Rejects: empty input, a missing or different suffix, subdomains (`a.b.arabix`, not supported
 * by this protocol version), and any label the registry would refuse.
 */
export function parseName(input: string): ParsedName {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new InvalidNameError("EMPTY_NAME", "name is empty");
  }

  const withoutRoot = trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
  const lastDot = withoutRoot.lastIndexOf(".");

  if (lastDot === -1) {
    throw new InvalidNameError(
      "WRONG_NAMESPACE",
      `expected a name ending in ${ARABIX_SUFFIX}, got "${trimmed}"`,
      { details: { input: trimmed } },
    );
  }

  const suffix = withoutRoot.slice(lastDot + 1).toLowerCase();
  if (suffix !== ARABIX_TLD) {
    throw new InvalidNameError(
      "WRONG_NAMESPACE",
      `"${trimmed}" is not in the .${ARABIX_TLD} namespace`,
      { details: { input: trimmed, suffix } },
    );
  }

  const labelPart = withoutRoot.slice(0, lastDot);
  if (labelPart.includes(".")) {
    throw new InvalidNameError(
      "INVALID_NAME",
      `subdomains are not supported in this protocol version: "${trimmed}"`,
      { details: { input: trimmed } },
    );
  }

  const label = normalizeLabel(labelPart);
  const labelhash = labelhashOf(label);

  return {
    name: `${label}${ARABIX_SUFFIX}`,
    label,
    labelhash,
    tokenId: BigInt(labelhash),
  };
}

/** Non-throwing variant of {@link parseName}, for form validation and UI hints. */
export function tryParseName(
  input: string,
): { ok: true; value: ParsedName } | { ok: false; error: InvalidNameError } {
  try {
    return { ok: true, value: parseName(input) };
  } catch (error) {
    if (error instanceof InvalidNameError) {
      return { ok: false, error };
    }
    throw error;
  }
}

/** True when `input` is a name this protocol can resolve. */
export function isArabixName(input: string): boolean {
  return tryParseName(input).ok;
}
