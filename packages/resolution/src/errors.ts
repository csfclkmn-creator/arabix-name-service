/**
 * Typed errors for the Arabix resolution SDK.
 *
 * Every failure the SDK can raise is an `ArabixError` with a stable `code`, so callers can
 * branch on the code instead of matching message text. Expected states (unregistered name,
 * expired name, missing record) are *results*, not errors: `resolve()` returns them as a
 * discriminated union. Errors are reserved for input the caller can fix and for
 * infrastructure that failed.
 */

export type ArabixErrorCode =
  | "INVALID_CONFIG"
  | "EMPTY_NAME"
  | "INVALID_NAME"
  | "WRONG_NAMESPACE"
  | "NAME_TOO_SHORT"
  | "NAME_TOO_LONG"
  | "INVALID_CHARACTER"
  | "HYPHEN_AT_EDGE"
  | "MALFORMED_CONTENTHASH"
  | "UNSUPPORTED_CONTENTHASH"
  | "RPC_ERROR"
  | "IPFS_CONTENT_NOT_FOUND"
  | "IPFS_HASH_MISMATCH"
  | "IPFS_GATEWAY_ERROR"
  | "IPFS_UNAVAILABLE"
  | "NAME_EXPIRED"
  | "NAME_NOT_FOUND"
  | "NO_RESOLVER"
  | "MISSING_RECORD";

export interface ArabixErrorOptions {
  readonly details?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

/** Base class for every error this package throws. */
export class ArabixError extends Error {
  readonly code: ArabixErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: ArabixErrorCode, message: string, options: ArabixErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ArabixError";
    this.code = code;
    this.details = options.details ?? {};
  }
}

/** Name input that does not normalize to a registrable `.arabix` label. */
export class InvalidNameError extends ArabixError {
  constructor(
    code: Extract<
      ArabixErrorCode,
      | "EMPTY_NAME"
      | "INVALID_NAME"
      | "WRONG_NAMESPACE"
      | "NAME_TOO_SHORT"
      | "NAME_TOO_LONG"
      | "INVALID_CHARACTER"
      | "HYPHEN_AT_EDGE"
    >,
    message: string,
    options: ArabixErrorOptions = {},
  ) {
    super(code, message, options);
    this.name = "InvalidNameError";
  }
}

/** A content hash that could not be decoded, or whose codec the SDK does not render. */
export class ContenthashError extends ArabixError {
  constructor(
    code: Extract<ArabixErrorCode, "MALFORMED_CONTENTHASH" | "UNSUPPORTED_CONTENTHASH">,
    message: string,
    options: ArabixErrorOptions = {},
  ) {
    super(code, message, options);
    this.name = "ContenthashError";
  }
}

/** An RPC read that failed after the configured retries. */
export class RpcError extends ArabixError {
  /** How many attempts were made, including the first one. */
  readonly attempts: number;

  constructor(message: string, attempts: number, options: ArabixErrorOptions = {}) {
    super("RPC_ERROR", message, options);
    this.name = "RpcError";
    this.attempts = attempts;
  }
}

/** IPFS retrieval that failed: no provider had the block, the gateway errored, or the bytes
 * did not hash to the requested CID. */
export class IpfsError extends ArabixError {
  constructor(
    code: Extract<
      ArabixErrorCode,
      "IPFS_CONTENT_NOT_FOUND" | "IPFS_HASH_MISMATCH" | "IPFS_GATEWAY_ERROR" | "IPFS_UNAVAILABLE"
    >,
    message: string,
    options: ArabixErrorOptions = {},
  ) {
    super(code, message, options);
    this.name = "IpfsError";
  }
}

/** Configuration the client cannot work with, for example a missing registry address. */
export class ConfigError extends ArabixError {
  constructor(message: string, options: ArabixErrorOptions = {}) {
    super("INVALID_CONFIG", message, options);
    this.name = "ConfigError";
  }
}

/** Raised when a caller asks for something the resolved state does not support, such as
 * fetching website content for a name that has no content hash. */
export class ResolutionError extends ArabixError {
  constructor(
    code: Extract<ArabixErrorCode, "NAME_EXPIRED" | "NAME_NOT_FOUND" | "NO_RESOLVER" | "MISSING_RECORD">,
    message: string,
    options: ArabixErrorOptions = {},
  ) {
    super(code, message, options);
    this.name = "ResolutionError";
  }
}

export function isArabixError(error: unknown): error is ArabixError {
  return error instanceof ArabixError;
}

/** A short, log-safe description of any thrown value. */
export function describeError(error: unknown): { name: string; code: string | null; message: string } {
  if (error instanceof ArabixError) {
    return { name: error.name, code: error.code, message: error.message };
  }
  if (error instanceof Error) {
    return { name: error.name, code: null, message: error.message };
  }
  return { name: "UnknownError", code: null, message: String(error) };
}
