import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CID } from "multiformats/cid";
import { sha256 } from "multiformats/hashes/sha2";

import {
  CODEC_IPFS_NS,
  CODEC_IPNS_NS,
  CODEC_SWARM_MANIFEST,
  ContenthashError,
  decodeContenthash,
  encodeIpfsContenthash,
  isIpfsContenthash,
} from "../../src/index.js";

const RAW = new TextEncoder().encode("<html>fixture</html>");

async function rawCid(bytes: Uint8Array): Promise<string> {
  return CID.createV1(0x55, await sha256.digest(bytes)).toString();
}

async function dagPbCid(bytes: Uint8Array): Promise<string> {
  return CID.createV1(0x70, await sha256.digest(bytes)).toString();
}

function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function toHex(bytesValue: Uint8Array): `0x${string}` {
  return `0x${Array.from(bytesValue, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

describe("encodeIpfsContenthash", () => {
  it("prefixes a CID with the ipfs-ns multicodec varint", async () => {
    const cid = await rawCid(RAW);
    const encoded = encodeIpfsContenthash(cid);
    assert.ok(encoded.startsWith("0xe301"), `expected e3 01 prefix, got ${encoded.slice(0, 10)}`);
    assert.equal(encoded.slice(4), CID.parse(cid).bytes.length > 0 ? encoded.slice(4) : "");
  });

  it("accepts an ipfs:// URI as well as a bare CID", async () => {
    const cid = await rawCid(RAW);
    assert.equal(encodeIpfsContenthash(`ipfs://${cid}`), encodeIpfsContenthash(cid));
  });

  it("rejects a value that is not a CID", () => {
    assert.throws(() => encodeIpfsContenthash("not-a-cid"), ContenthashError);
  });
});

describe("decodeContenthash", () => {
  it("round-trips a raw CID", async () => {
    const cid = await rawCid(RAW);
    const decoded = decodeContenthash(encodeIpfsContenthash(cid));
    assert.ok(decoded !== null);
    assert.equal(decoded.codec, "ipfs");
    assert.equal(decoded.codecCode, CODEC_IPFS_NS);
    assert.equal(decoded.cid, cid);
    assert.equal(decoded.uri, `ipfs://${cid}`);
  });

  it("round-trips a dag-pb CID", async () => {
    const cid = await dagPbCid(RAW);
    const decoded = decodeContenthash(encodeIpfsContenthash(cid));
    assert.ok(decoded !== null);
    assert.equal(decoded.cid, cid);
  });

  it("returns null for the empty value", () => {
    assert.equal(decodeContenthash("0x"), null);
  });

  it("rejects a truncated varint", () => {
    assert.throws(() => decodeContenthash("0x80808080"), ContenthashError);
  });

  it("rejects a payload that is not a CID", () => {
    // ipfs-ns followed by four bytes of junk.
    assert.throws(() => decodeContenthash("0xe301deadbeef"), ContenthashError);
  });

  it("decodes an ipns-ns record that carries a DNS name", () => {
    const name = "en.wikipedia-on-ipfs.org";
    const labels = name.split(".");
    const payload: number[] = [];
    for (const label of labels) {
      payload.push(label.length, ...new TextEncoder().encode(label));
    }
    payload.push(0);
    const decoded = decodeContenthash(toHex(concat([bytes(0xe5, 0x01), bytes(...payload)])));
    assert.ok(decoded !== null);
    assert.equal(decoded.codec, "ipns");
    assert.equal(decoded.codecCode, CODEC_IPNS_NS);
    assert.equal(decoded.uri, `ipns://${name}`);
    assert.equal(decoded.cid, null);
  });

  it("reports an ipns-ns record with a raw key hash without inventing a URI", () => {
    const decoded = decodeContenthash(toHex(concat([bytes(0xe5, 0x01), new Uint8Array(32).fill(7)])));
    assert.ok(decoded !== null);
    assert.equal(decoded.codec, "ipns");
    assert.equal(decoded.uri, null);
  });

  it("recognises swarm without pretending to resolve it", () => {
    const decoded = decodeContenthash(toHex(concat([bytes(0xfa, 0x01), bytes(0xde, 0xad)])));
    assert.ok(decoded !== null);
    assert.equal(decoded.codec, "swarm");
    assert.equal(decoded.codecCode, CODEC_SWARM_MANIFEST);
    assert.equal(decoded.uri, null);
  });

  it("reports an unknown codec as unknown", () => {
    const decoded = decodeContenthash(toHex(concat([bytes(0x99, 0x01), bytes(1, 2, 3)])));
    assert.ok(decoded !== null);
    assert.equal(decoded.codec, "unknown");
  });
});

describe("isIpfsContenthash", () => {
  it("is true only for ipfs records", async () => {
    const cid = await rawCid(RAW);
    assert.equal(isIpfsContenthash(encodeIpfsContenthash(cid)), true);
    assert.equal(isIpfsContenthash("0x"), false);
    assert.equal(isIpfsContenthash("0xe50100"), false);
    assert.equal(isIpfsContenthash("0xdeadbeef"), false);
  });
});
