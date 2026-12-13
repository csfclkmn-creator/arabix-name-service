# Web3 resolution SDK

`@arabix/resolution` turns a name such as `doctor.arabix` into the things it points at: a wallet
address, an IPFS website, and a conventional URL. It reads the registry and the resolver
directly, with viem, and it refuses to report records for a name that is not live.

Nothing here deploys, signs, publishes or pays. Resolution is read-only.

- Package: [`packages/resolution`](../packages/resolution)
- Design, semantics, limits: this document
- Package API and quick start: [`packages/resolution/README.md`](../packages/resolution/README.md)

## 1. Where the truth comes from

Resolution has exactly two on-chain sources, and the SDK reads nothing else:

```
name string
   │  parseName()            local: lowercase, validate, keccak256  (mirror of NameUtils.sol)
   ▼
tokenId (= labelhash)
   │  ArabixRegistry        exists · record(tokenId).expiry · isActive · gracePeriod
   │  ArabixNFT             ownerOf(tokenId)
   ▼
resolver address            record(tokenId).resolver, else the configured canonical resolver
   │  ArabixResolver        addr · contenthash · text(key) · metadata(key)
   ▼
targets                     wallet address · ipfs://CID · url text record
```

The SDK does not read the indexer, the database, a cache, or the gateway. Those exist for
history and for browsers, and they can lag; a name that was just registered resolves
immediately here and might not resolve through a cache yet.

Two properties follow from reading the contracts directly:

- **Expiry is enforced twice.** The resolver itself returns `address(0)` and `""` once
  `registry.isActive` is false, and the SDK also refuses to ask for records in that state, so an
  expired name cannot produce targets even if a record is still sitting in storage.
- **Ownership is current.** `ownerOf` is read on every call. A name that changed hands a block
  ago resolves to the new owner.

## 2. Name handling

`parseName` accepts a full name (`doctor.arabix`, `Doctor.ARABIX`, `doctor.arabix.`) and rejects
everything the registry would reject, before any RPC call:

| Input | Result |
| --- | --- |
| `doctor.arabix` | label `doctor`, tokenId = `keccak256("doctor")` |
| `Doctor.ARABIX` | normalized to `doctor.arabix` |
| `doctor.eth`, `doctor` | `WRONG_NAMESPACE` |
| `a.doctor.arabix` | `INVALID_NAME`, subdomains are not supported in this protocol version |
| `ab.arabix` | `NAME_TOO_SHORT` |
| `doc_tor.arabix` | `INVALID_CHARACTER` |
| `طبيب.arabix` | `INVALID_CHARACTER`, Arabic-script labels are out of scope until a UTS-46 plus confusable policy exists |

The rules mirror `contracts/src/libraries/NameUtils.sol` exactly: ASCII `a-z`, `0-9` and internal
hyphens, 3 to 63 bytes, no leading or trailing hyphen, upper case folded down. The registry
rejects a non-canonical label with `NonCanonicalLabel`, so a client that normalized differently
would quote names the chain refuses. `test/fixtures/name-cases.json` holds the same cases the
Solidity suite asserts, and the SDK test suite runs that table.

One caveat: the protocol floor is 3 characters, but a deployment can raise `minLabelLength`. The
SDK uses the floor, so a 3-character name may parse locally and still be rejected at
registration by that deployment. Resolution of an existing 3-character name is unaffected.

## 3. Resolution states

`resolve()` returns a discriminated union. The three states below are results, not exceptions:

| Chain state | `status` | What the SDK returns |
| --- | --- | --- |
| never registered, or reclaimed and re-registered by someone else | `unregistered` | name, label, labelhash, tokenId |
| `block.timestamp <= expiry` | `resolved` | owner, expiry, graceEndsAt, resolver, records, targets |
| `expiry < block.timestamp` | `expired` | owner, expiry, graceEndsAt, `inGrace`; **no records, no targets** |

Grace is a renewal window, not a resolution window. While a name is in grace the owner can still
renew it, but `isActive` is false and the resolver serves nothing, so the SDK reports `expired`
with `inGrace: true`. Past grace, `inGrace` is false and the name is reclaimable by anyone.

`inGrace` is computed against the latest block's timestamp, not the caller's wall clock, because
the registry compares against `block.timestamp` and a local clock can drift. If the block cannot
be read, the local clock is used and `isActive` remains the authoritative gate.

A name can expire between the record reads and the end of the call. The SDK re-reads `isActive`
after reading records and downgrades the result to `expired` if it changed, so a race cannot
produce targets for a name that is no longer live.

## 4. Records

| Record | Contract call | Notes |
| --- | --- | --- |
| wallet address | `resolver.addr(labelhash)` | zero address is reported as `null`, never as `0x000…0` |
| content hash | `resolver.contenthash(labelhash)` | raw bytes, plus a decoded `ipfs://` target |
| text | `resolver.text(labelhash, key)` | default keys `url`, `email`, `avatar`, `description`; empty values are omitted |
| metadata | `resolver.metadata(labelhash, key)` | no default keys, callers opt in with `metadataKeys` |

Empty text and metadata values are omitted from the returned objects rather than returned as
empty strings, so `records.text["email"]` is `undefined` when the name has no email record.

A content hash that cannot be decoded does not fail the resolution. It comes back as
`records.content: null` with `records.contentIssue: { code, message }`, and the address and text
records still resolve. That keeps one bad record from hiding the rest of a name.

### What the SDK cannot verify

Write authorization is enforced on chain and only on chain: the resolver asks the registry
whether the caller is the owner or an approved operator at the moment of the write. A read has no
caller, so the SDK cannot tell you *who* wrote a record or whether that writer was authorized at
the time. What it can and does verify is that the name is live, that the records are served by
the resolver the registry points at, and that the owner is the current NFT owner. Record
provenance needs event history (the indexer), not a read.

## 5. Content hashes

Records are EIP-1577 style: `<multicodec varint><multihash>`. IPFS is `ipfs-ns` (`0xe3`, so the
bytes start `e3 01`) followed by the CID. `encodeIpfsContenthash` produces that encoding and
`decodeContenthash` recognises IPFS, IPNS, Swarm and unknown codecs, reporting the last two as
`codec: "ipns" | "swarm" | "unknown"` with `uri: null` instead of inventing a target.

```
CID  bafybeihzj7wg23dvaupmhnpnqrbwt5jlpoahcxb2yj6bklaci6xufqvvba
hex  0xe30101701220f94fec6d6c75051ec3b5ed844369f52b7b80715c3ac27c152c0247af42c2b508
     ^^^^^^ ipfs-ns as varint   ^^^^ CIDv1, dag-pb, sha2-256
```

Only IPFS content hashes can be fetched by this SDK. IPNS needs a resolver step that this
protocol does not implement yet, and Swarm needs a Bee gateway; both are reported as
unsupported rather than silently ignored.

## 6. IPFS retrieval, and what a CID does not promise

Two fetchers ship with the package:

- `HeliaContentFetcher` reads from a Helia node the caller controls. The UnixFS exporter verifies
  every block it reads against its hash, so the bytes are content-addressed by construction.
- `HttpGatewayContentFetcher` reads from any HTTP gateway the caller names. No gateway is
  assumed and none is configured by default.

**A CID is an address, not a hosting promise.** A content hash on chain proves what the content
*is*, never that anyone still stores it. Retrieval works only while at least one reachable peer
pins the blocks. For a production site this means:

- Pin the content with a pinning service, or run a node that keeps it, and pin *before* writing
  the content hash on chain. A CID written before the content is pinned resolves to nothing.
- Monitor retrievability. The honest failure mode is `IPFS_CONTENT_NOT_FOUND` from a gateway that
  returns `504`, which is exactly what a caller sees for an unpinned CID.
- Pinning is per-CID and content is immutable. Updating a site means a new CID, a new
  `setContenthash` call by the owner, and a new pin. Old pins can be released, and old CIDs stop
  resolving the moment nobody holds them.
- Do not rely on public gateways for production traffic: they rate limit, they block, and they
  disappear.

Verification is reported honestly rather than optimistically:

| Situation | `verified` | Why |
| --- | --- | --- |
| `raw` block CID fetched from any fetcher | `true` | the bytes are re-hashed and compared to the CID |
| directory (`dag-pb`) CID through a gateway | `false` | the gateway returns the directory's index file, whose bytes are not the block the CID addresses |
| directory CID through Helia | `false` | same reason at the CID level; the exporter still verifies each block it reads |
| bytes that do not hash to a raw CID | throws `IPFS_HASH_MISMATCH` | the fetcher is lying and the content is refused |

Nothing in this package publishes or pins content. Importing a fixture into an in-memory node, as
the tests do, is local only.

## 7. Errors

| Code | Raised by | Meaning |
| --- | --- | --- |
| `WRONG_NAMESPACE`, `INVALID_NAME`, `NAME_TOO_SHORT`, `NAME_TOO_LONG`, `INVALID_CHARACTER`, `HYPHEN_AT_EDGE`, `EMPTY_NAME` | `parseName`, `normalizeLabel` | bad input, raised before any RPC call |
| `INVALID_CONFIG` | `defineChainConfig`, `configFromEnv`, client constructor | missing or malformed address, chain id or RPC URL |
| `RPC_ERROR` | every chain read | the read failed after the configured retries; `error.attempts` says how many were tried, `error.details.operation` says which read |
| `IPFS_CONTENT_NOT_FOUND` | fetchers | no provider had the block, or the path does not exist in the directory |
| `IPFS_GATEWAY_ERROR` | gateway fetcher | non-2xx, timeout, or a response larger than `maxBytes` |
| `IPFS_HASH_MISMATCH` | `fetchWebsite` | returned bytes do not hash to the CID; refused |
| `IPFS_UNAVAILABLE` | `fetchWebsite`, `createInMemoryIpfs` | no fetcher configured, or the optional Helia packages are missing |
| `MALFORMED_CONTENTHASH`, `UNSUPPORTED_CONTENTHASH` | `decodeContenthash`, `fetchWebsite` | the record is not a content hash this SDK can turn into a target |
| `NAME_NOT_FOUND`, `NAME_EXPIRED`, `NO_RESOLVER`, `MISSING_RECORD` | `getRecords`, `fetchWebsite` | the caller asked for something the resolved state does not have |

Transient RPC failures (network errors, timeouts, `5xx`) are retried, twice by default. A revert
is not retried, because repeating it cannot help. Both end as `RpcError` with the attempt count.

## 8. Configuration

There is no Arabix deployment on any network, so there are no default addresses. A config names
its chain and contracts explicitly:

```ts
import { ArabixClient, defineChainConfig, HttpGatewayContentFetcher } from "@arabix/resolution";

const client = new ArabixClient({
  chain: defineChainConfig({
    chainId: 84532,                     // Base Sepolia
    rpcUrl: process.env.ARABIX_RPC_URL ?? "https://sepolia.base.org",
    registry: process.env.ARABIX_REGISTRY!,
    resolver: process.env.ARABIX_RESOLVER,   // fallback when a record has no resolver pointer
  }),
  content: new HttpGatewayContentFetcher({ gatewayBase: process.env.ARABIX_IPFS_GATEWAY! }),
});
```

`configFromEnv()` reads `ARABIX_RPC_URL`, `ARABIX_CHAIN_ID`, `ARABIX_REGISTRY`,
`ARABIX_RESOLVER` and `ARABIX_NFT` (names only in [`.env.example`](../.env.example)). Base
Sepolia is the development network; `baseSepoliaConfig()` fills in the public RPC endpoint. Base
mainnet is deliberately not a preset: a mainnet config would imply a deployment that does not
exist and that `docs/roadmap.md` gates behind an explicit authorization decision.

## 9. Demonstrated resolution

The integration suite starts `anvil`, deploys the six contracts from the Foundry artifacts,
registers `doctor.arabix` through the real registrar, writes the records through the real
resolver, and imports the fixture site into an in-memory IPFS node. Every value below was read
back from that chain by `examples/resolve-doctor.ts`:

```json
{
  "name": "doctor.arabix",
  "status": "resolved",
  "label": "doctor",
  "labelhash": "0xec03945fa2196716a09674e2cd6a57153479ecb05ea91e189e2688f793ab5381",
  "tokenId": "106752156843570502502286490634488990716757184676485162595250369553336776741761",
  "targets": {
    "address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    "websiteUrl": "https://medroute.example/doctor",
    "contentUri": "ipfs://bafybeihzj7wg23dvaupmhnpnqrbwt5jlpoahcxb2yj6bklaci6xufqvvba",
    "contentCid": "bafybeihzj7wg23dvaupmhnpnqrbwt5jlpoahcxb2yj6bklaci6xufqvvba"
  },
  "owner": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "expiry": "2027-12-13T01:47:58.000Z",
  "graceEndsAt": "2028-01-12T01:47:58.000Z",
  "resolver": "0x5FC8d32690cc91D4c39d9d3abcBD16989F875707",
  "text": { "url": "https://medroute.example/doctor", "email": "doctor@medroute.example" },
  "metadata": { "clinic-id": "cairo-01" },
  "contenthash": "0xe30101701220f94fec6d6c75051ec3b5ed844369f52b7b80715c3ac27c152c0247af42c2b508",
  "website": {
    "fetched": true,
    "source": "http-gateway:http://127.0.0.1:39691/ipfs",
    "bytes": 440,
    "verified": false,
    "title": "Doctor on Arabix"
  }
}
```

Three targets from one name: a wallet address, an IPFS site (fetched, 440 bytes, title read from
the retrieved HTML), and a conventional URL. The addresses are Anvil's development addresses and
the RPC and gateway are local; nothing left the machine. `verified: false` is the correct report
for a directory CID served over HTTP, as section 6 explains.

To reproduce:

```bash
cd packages/resolution
npm run test:integration          # 19 integration tests, real anvil + real contracts
npm run example:resolve doctor.arabix   # needs ARABIX_* env vars pointing at a chain
```

## 10. Tests

| Suite | Count | What it covers |
| --- | --- | --- |
| `test/unit/name.test.ts` | 26 | normalization and parsing, including the table shared with the Solidity suite and an idempotency check |
| `test/unit/contenthash.test.ts` | 13 | EIP-1577 encoding and decoding for ipfs, ipns, swarm, unknown, malformed |
| `test/unit/client.test.ts` | 22 | resolution states, record handling, race downgrade, retry and non-retry paths, `fetchWebsite` failures |
| `test/unit/ipfs.test.ts` | 10 | in-memory Helia import and retrieval, missing CID, gateway success, 504, size cap, verification matrix |
| `test/integration/resolution.test.ts` | 13 | the seeded local chain: owner, expiry, address, IPFS content, URL, metadata, unregistered, dead RPC, reverting registry, and the example script end to end |
| `test/integration/lifecycle.test.ts` | 6 | expiry stops resolution, grace keeps renewal, reclaim clears records, renewal arithmetic both ways |

Total: 71 unit tests and 19 integration tests. `npm test` runs the unit suite; the integration
suite needs Foundry's `anvil` and `forge` on `PATH` (or `ANVIL_BIN` / `FORGE_BIN`), and runs
`forge build` first if the artifacts are missing.

The unit suite drives a fake JSON-RPC transport that answers `eth_call` from a state object, so
the SDK still builds calldata and decodes ABI responses through viem; only the chain is
simulated. That is how it covers states a chain cannot reach quickly: a name expiring between
two reads, a transport failing twice and then succeeding, a resolver returning a malformed
content hash.

## 11. Not implemented, and not claimed

- No writes. Registration, renewal, record edits and transfers are contract calls the SDK does
  not send.
- No IPNS or Swarm retrieval.
- No subdomains, no Arabic-script or other IDN labels, no ENSIP-15 normalization.
- No multicall batching: each record is its own `eth_call`. A caller resolving hundreds of names
  should batch at the transport level or use the indexer.
- No caching or reorg handling. A read is a snapshot at the latest block.
- No gateway, no UI, no deployment. `services/gateway` is a separate skeleton, and its semantics
  were aligned with the contracts in this change (resolution ends at expiry, not at the end of
  grace).
- Not verified: behaviour against a live Base Sepolia deployment, because none exists. Every
  integration result above comes from a local `anvil` chain.
