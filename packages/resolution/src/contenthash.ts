/**
 * EIP-1577 content hash encoding and decoding.
 *
 * A content hash is `<multicodec><multihash>` where the multicodec is written as a varint.
 * For IPFS the codec is `ipfs-ns` (0xe3, varint `e3 01`) followed by the CID bytes; for IPNS it
 * is `ipns-ns` (0xe5, varint `e5 01`) followed by either DNS wire-format labels or a raw
 * libp2p key hash. Swarm uses 0xfa/0xfb.
 *
 * The SDK encodes IPFS only, because that is the only codec `ArabixResolver.setContenthash`
 * records are documented to carry today; decoding recognises the others so an unknown record
 * is reported as unsupported instead of being mistaken for empty.
 */

import { CID } from "multiformats/cid";
import { toHex } from "viem";

import { ContenthashError } from "./errors.js";
import type { DecodedContent, Hex } from "./types.js";

export const CODEC_IPFS_NS = 0xe3;
export const CODEC_IPNS_NS = 0xe5;
export const CODEC_SWARM_MANIFEST = 0xfa;
export const CODEC_SWARM_FEED = 0xfb;

function encodeVarint(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0) {
    throw new ContenthashError("MALFORMED_CONTENTHASH", `cannot encode ${value} as a varint`);
  }
  const out: number[] = [];
  let remaining = value;
  while (remaining >= 0x80) {
    out.push((remaining & 0x7f) | 0x80);
    remaining = Math.floor(remaining / 128);
  }
  out.push(remaining);
  return Uint8Array.from(out);
}

function decodeVarint(bytes: Uint8Array, offset = 0): { value: number; length: number } {
  let value = 0;
  let shift = 0;
  let length = 0;

  for (let i = offset; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte === undefined) break;
    value += (byte & 0x7f) * 2 ** shift;
    length += 1;
    if ((byte & 0x80) === 0) {
      return { value, length };
    }
    shift += 7;
    if (shift > 49) {
      throw new ContenthashError("MALFORMED_CONTENTHASH", "varint longer than 8 bytes");
    }
  }

  throw new ContenthashError("MALFORMED_CONTENTHASH", "truncated varint");
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function stripUriScheme(value: string): string {
  for (const scheme of ["ipfs://", "ipfs/"] as const) {
    if (value.toLowerCase().startsWith(scheme)) {
      return value.slice(scheme.length);
    }
  }
  return value;
}

/** Encodes an IPFS CID (v0 or v1, optionally prefixed with `ipfs://`) as a content hash. */
export function encodeIpfsContenthash(cidOrUri: string): Hex {
  const bare = stripUriScheme(cidOrUri.trim());
  if (bare.length === 0) {
    throw new ContenthashError("MALFORMED_CONTENTHASH", "empty CID");
  }

  let cid: CID;
  try {
    cid = CID.parse(bare);
  } catch (cause) {
    throw new ContenthashError("MALFORMED_CONTENTHASH", `"${cidOrUri}" is not a CID`, { cause });
  }

  const bytes = concat([encodeVarint(CODEC_IPFS_NS), cid.bytes]);
  return toHex(bytes);
}

/**
 * Decodes a stored content hash. Returns `null` for the empty value (`0x`), which is what the
 * resolver returns for a name with no content hash set.
 */
export function decodeContenthash(value: Hex): DecodedContent | null {
  if (value === "0x" || value.length <= 2) {
    return null;
  }

  const bytes = hexToBytes(value);
  const { value: codecCode, length } = decodeVarint(bytes, 0);
  const payload = bytes.slice(length);

  switch (codecCode) {
    case CODEC_IPFS_NS: {
      let cid: CID;
      try {
        cid = CID.decode(payload);
      } catch (cause) {
        throw new ContenthashError("MALFORMED_CONTENTHASH", "content hash does not contain a decodable CID", {
          cause,
          details: { value },
        });
      }
      return { codec: "ipfs", codecCode, cid: cid.toString(), uri: `ipfs://${cid.toString()}`, raw: value };
    }
    case CODEC_IPNS_NS: {
      const dns = parseDnsWireFormat(payload);
      return {
        codec: "ipns",
        codecCode,
        cid: null,
        uri: dns === null ? null : `ipns://${dns}`,
        raw: value,
      };
    }
    case CODEC_SWARM_MANIFEST:
    case CODEC_SWARM_FEED:
      return { codec: "swarm", codecCode, cid: null, uri: null, raw: value };
    default:
      return { codec: "unknown", codecCode, cid: null, uri: null, raw: value };
  }
}

/** True when the value is a content hash the SDK can turn into an `ipfs://` target. */
export function isIpfsContenthash(value: Hex): boolean {
  try {
    return decodeContenthash(value)?.codec === "ipfs";
  } catch {
    return false;
  }
}

function hexToBytes(value: Hex): Uint8Array {
  const body = value.startsWith("0x") ? value.slice(2) : value;
  if (body.length % 2 !== 0) {
    throw new ContenthashError("MALFORMED_CONTENTHASH", "content hash has an odd number of hex digits");
  }
  const out = new Uint8Array(body.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(body.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) {
      throw new ContenthashError("MALFORMED_CONTENTHASH", "content hash is not valid hex");
    }
    out[i] = byte;
  }
  return out;
}

/**
 * DNS wire format used by ENS for `ipns-ns` records: length-prefixed labels terminated by a
 * zero byte. Returns null when the payload is not that shape, for example a raw key hash.
 */
function parseDnsWireFormat(payload: Uint8Array): string | null {
  if (payload.length === 0) return null;
  const labels: string[] = [];
  let index = 0;

  while (index < payload.length) {
    const length = payload[index];
    if (length === undefined) return null;
    if (length === 0) {
      index += 1;
      break;
    }
    const start = index + 1;
    const end = start + length;
    if (end > payload.length) return null;
    const label = new TextDecoder().decode(payload.slice(start, end));
    if (!/^[A-Za-z0-9-]+$/.test(label)) return null;
    labels.push(label);
    index = end;
  }

  if (labels.length === 0 || index !== payload.length) return null;
  return labels.join(".");
}
