/**
 * Authentication for the protected diagnostics endpoint.
 *
 * The server holds no key and issues no session secret of its own: a caller proves who they are
 * by signing one short message with the wallet that holds an administrative role, and the server
 * checks the signature and then asks the chain whether that address holds a role. That means the
 * authority for reading diagnostics is the same authority the contracts enforce, not a copy of it
 * that could drift.
 *
 * What this deliberately does not do: it does not authenticate *actions*. The panel performs no
 * administrative action at all; every change is a transaction the multisig signs against the
 * timelock, which the panel only displays.
 *
 * Replay protection is a timestamp window plus a single-use nonce held in memory by the server
 * process. That is enough for one instance and is stated plainly in docs/admin.md: a multi-instance
 * deployment needs the nonce set moved to shared storage, and the window shrinks accordingly.
 */

import { isAddress, verifyMessage, type Address, type Hex } from "viem";

/** How long a signed diagnostics request stays valid. */
export const DIAGNOSTICS_MAX_AGE_SECONDS = 300;

/** The exact message a caller signs. Line breaks and order are part of the contract. */
export function diagnosticsMessage(address: Address, issuedAt: number, nonce: string): string {
  return ["Arabix admin diagnostics", `address: ${address.toLowerCase()}`, `issued: ${issuedAt}`, `nonce: ${nonce}`].join(
    "\n",
  );
}

export interface DiagnosticsRequest {
  readonly address: Address;
  readonly issuedAt: number;
  readonly nonce: string;
  readonly signature: Hex;
}

const NONCE = /^[0-9a-f]{16,64}$/i;
const SIGNATURE = /^0x[0-9a-f]{130}$/i;

/** Validate an untrusted request body. Returns `null` for anything malformed. */
export function parseDiagnosticsRequest(body: unknown): DiagnosticsRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;

  const address = record.address;
  const issuedAt = record.issuedAt;
  const nonce = record.nonce;
  const signature = record.signature;

  if (typeof address !== "string" || !isAddress(address, { strict: false })) return null;
  if (typeof issuedAt !== "number" || !Number.isInteger(issuedAt) || issuedAt <= 0) return null;
  if (typeof nonce !== "string" || !NONCE.test(nonce)) return null;
  if (typeof signature !== "string" || !SIGNATURE.test(signature)) return null;

  return { address: address as Address, issuedAt, nonce: nonce.toLowerCase(), signature: signature as Hex };
}

/** Why a request cannot be used yet, or `null` when the timestamp and nonce are acceptable. */
export function diagnosticsRejection(
  request: DiagnosticsRequest,
  nowSeconds: number,
  usedNonces: ReadonlySet<string>,
): "expired" | "replayed" | null {
  const age = nowSeconds - request.issuedAt;
  // A small allowance for clock skew in the future direction, no allowance backwards beyond the
  // window: an old signature must not stay usable.
  if (age > DIAGNOSTICS_MAX_AGE_SECONDS || age < -60) return "expired";
  if (usedNonces.has(request.nonce)) return "replayed";
  return null;
}

/** Check that the signature really came from the address it claims. */
export async function verifyDiagnosticsSignature(request: DiagnosticsRequest): Promise<boolean> {
  try {
    return await verifyMessage({
      address: request.address,
      message: diagnosticsMessage(request.address, request.issuedAt, request.nonce),
      signature: request.signature,
    });
  } catch {
    return false;
  }
}
