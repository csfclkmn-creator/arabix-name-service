import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";

import {
  DIAGNOSTICS_MAX_AGE_SECONDS,
  diagnosticsMessage,
  diagnosticsRejection,
  parseDiagnosticsRequest,
  verifyDiagnosticsSignature,
} from "../lib/admin-auth";

/** A throwaway key for the test only: no chain, no funds, never used anywhere else. */
const SIGNER = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const OTHER = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");

const NOW = 1_800_000_000;
const NONCE = "0123456789abcdef0123456789abcdef";

async function signed(issuedAt = NOW, nonce = NONCE) {
  const message = diagnosticsMessage(SIGNER.address, issuedAt, nonce);
  const signature = await SIGNER.signMessage({ message });
  return { address: SIGNER.address, issuedAt, nonce, signature };
}

describe("diagnosticsMessage", () => {
  it("binds the address, the timestamp and the nonce into one exact message", () => {
    const message = diagnosticsMessage(SIGNER.address, NOW, NONCE);
    expect(message.split("\n")).toEqual([
      "Arabix admin diagnostics",
      `address: ${SIGNER.address.toLowerCase()}`,
      `issued: ${NOW}`,
      `nonce: ${NONCE}`,
    ]);
  });
});

describe("parseDiagnosticsRequest", () => {
  it("accepts a well formed request", async () => {
    const request = parseDiagnosticsRequest(await signed());
    expect(request).not.toBeNull();
    expect(request?.address).toBe(SIGNER.address);
  });

  it("rejects anything malformed", () => {
    expect(parseDiagnosticsRequest(null)).toBeNull();
    expect(parseDiagnosticsRequest("nope")).toBeNull();
    expect(parseDiagnosticsRequest({})).toBeNull();
    expect(parseDiagnosticsRequest({ address: "0xnothex", issuedAt: NOW, nonce: NONCE, signature: "0x00" })).toBeNull();
    expect(parseDiagnosticsRequest({ address: SIGNER.address, issuedAt: "now", nonce: NONCE, signature: "0x00" })).toBeNull();
    expect(parseDiagnosticsRequest({ address: SIGNER.address, issuedAt: NOW, nonce: "zz", signature: "0x00" })).toBeNull();
    // 64 bytes is not a signature, whatever else is right about the request.
    expect(
      parseDiagnosticsRequest({ address: SIGNER.address, issuedAt: NOW, nonce: NONCE, signature: "0x" + "11".repeat(64) }),
    ).toBeNull();
  });
});

describe("diagnosticsRejection", () => {
  it("accepts a fresh, unused request", async () => {
    const request = parseDiagnosticsRequest(await signed())!;
    expect(diagnosticsRejection(request, NOW + 5, new Set())).toBeNull();
  });

  it("expires after the window and refuses a signature dated in the future", async () => {
    const request = parseDiagnosticsRequest(await signed())!;
    expect(diagnosticsRejection(request, NOW + DIAGNOSTICS_MAX_AGE_SECONDS + 1, new Set())).toBe("expired");
    expect(diagnosticsRejection(request, NOW - 120, new Set())).toBe("expired");
  });

  it("tolerates a little clock skew forwards", async () => {
    const request = parseDiagnosticsRequest(await signed())!;
    expect(diagnosticsRejection(request, NOW - 10, new Set())).toBeNull();
  });

  it("refuses a nonce that has already been spent", async () => {
    const request = parseDiagnosticsRequest(await signed())!;
    expect(diagnosticsRejection(request, NOW + 1, new Set([NONCE]))).toBe("replayed");
  });
});

describe("verifyDiagnosticsSignature", () => {
  it("accepts the signer's own signature", async () => {
    const request = parseDiagnosticsRequest(await signed())!;
    await expect(verifyDiagnosticsSignature(request)).resolves.toBe(true);
  });

  it("rejects a signature presented under another address", async () => {
    const request = parseDiagnosticsRequest(await signed())!;
    await expect(verifyDiagnosticsSignature({ ...request, address: OTHER.address })).resolves.toBe(false);
  });

  it("rejects a message whose timestamp was edited after signing", async () => {
    const request = parseDiagnosticsRequest(await signed())!;
    await expect(verifyDiagnosticsSignature({ ...request, issuedAt: request.issuedAt + 1 })).resolves.toBe(false);
  });

  it("rejects a garbage signature instead of throwing", async () => {
    const request = parseDiagnosticsRequest(await signed())!;
    await expect(
      verifyDiagnosticsSignature({ ...request, signature: `0x${"ab".repeat(65)}` as `0x${string}` }),
    ).resolves.toBe(false);
  });
});
