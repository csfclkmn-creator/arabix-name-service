/**
 * Name input for the UI.
 *
 * Validation is not re-implemented here: it delegates to the resolution SDK, which mirrors
 * `contracts/src/libraries/NameUtils.sol` and is tested against the same case table the Solidity
 * suite asserts. The UI adds one convenience (appending `.arabix` when the user omits it) and
 * keeps the error code so the page can show Arabic copy.
 */

import { tryParseName, type ParsedName } from "@arabix/resolution";

export interface ParsedInput {
  readonly parsed: ParsedName | null;
  /** English message from the SDK, kept for diagnostics. */
  readonly error: string | null;
  /** Stable error code (`NAME_TOO_SHORT`, `INVALID_CHARACTER`, ...). */
  readonly code: string | null;
}

export const EMPTY_INPUT: ParsedInput = { parsed: null, error: null, code: null };

/** Parse what a person typed: `doctor`, `Doctor.arabix` and `doctor.arabix.` are all accepted. */
export function parseInput(input: string): ParsedInput {
  const trimmed = input.trim();
  if (trimmed.length === 0) return EMPTY_INPUT;

  const withoutRoot = trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
  const withSuffix = withoutRoot.includes(".") ? withoutRoot : `${withoutRoot}.arabix`;
  const result = tryParseName(withSuffix);

  if (result.ok) return { parsed: result.value, error: null, code: null };
  return { parsed: null, error: result.error.message, code: result.error.code };
}
