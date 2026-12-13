# `@arabix/resolution`

The Arabix Web3 resolution SDK. It resolves a `.arabix` name to a wallet address, an IPFS
website, and a conventional URL, reading the registry and resolver contracts directly with viem.

Read-only: this package never signs, deploys, publishes or pays.

- Semantics, limits and the full design: [`docs/resolution-sdk.md`](../../docs/resolution-sdk.md)
- Contracts it reads: [`contracts/src/interfaces`](../../contracts/src/interfaces)

## Install and build

It is a workspace package, so it needs no install of its own:

```bash
npm install            # at the repository root
npm run typecheck -w @arabix/resolution
npm test -w @arabix/resolution              # unit tests, no chain needed
npm run test:integration -w @arabix/resolution   # anvil + forge on PATH
```

## Quick start

```ts
import { ArabixClient, HttpGatewayContentFetcher, defineChainConfig } from "@arabix/resolution";

const client = new ArabixClient({
  chain: defineChainConfig({
    chainId: 84532,
    rpcUrl: "https://sepolia.base.org",
    registry: "0x…",
    resolver: "0x…",
  }),
  content: new HttpGatewayContentFetcher({ gatewayBase: "https://ipfs.example" }),
});

const result = await client.resolve("doctor.arabix");

if (result.status === "resolved") {
  const { address, websiteUrl, contentUri } = ArabixClient.targets(result);
  // address     -> wallet address record, or null
  // websiteUrl  -> `url` text record, or null
  // contentUri  -> ipfs://CID from the content hash, or null

  const website = await client.fetchWebsite(result);
  console.log(website.text);      // the site's HTML, checked against the CID where possible
} else if (result.status === "expired") {
  console.log(`expired ${result.expiry.toISOString()}, renewable: ${result.inGrace}`);
} else {
  console.log("not registered");
}
```

## API

| Export | Purpose |
| --- | --- |
| `ArabixClient` | `resolve(name)`, `getRecords(name, opts)`, `fetchWebsite(result)`, `ArabixClient.targets(result)` |
| `parseName`, `tryParseName`, `normalizeLabel`, `isArabixName`, `labelhashOf`, `tokenIdOf` | name validation and hashing, mirroring `NameUtils.sol` |
| `encodeIpfsContenthash`, `decodeContenthash`, `isIpfsContenthash` | EIP-1577 content hash encoding and decoding |
| `HeliaContentFetcher`, `HttpGatewayContentFetcher`, `checkContent`, `createInMemoryIpfs` | IPFS retrieval |
| `defineChainConfig`, `baseSepoliaConfig`, `configFromEnv` | chain configuration, no default addresses |
| `ArabixError` and subclasses, `describeError`, `isArabixError` | typed failures with stable codes |
| `REGISTRY_ABI`, `RESOLVER_ABI`, `NFT_ABI` | the read surface, for callers that want their own transport |

Resolution states are results, not exceptions: `status` is `"resolved"`, `"expired"` or
`"unregistered"`. Errors are for bad input (`InvalidNameError`), bad configuration
(`ConfigError`), failed reads (`RpcError`) and failed retrieval (`IpfsError`).

## Example

`examples/resolve-doctor.ts` resolves a name and prints what it found. It reads every value from
the chain at run time.

```bash
ARABIX_RPC_URL=http://127.0.0.1:8545 \
ARABIX_CHAIN_ID=84532 \
ARABIX_REGISTRY=0x… ARABIX_RESOLVER=0x… \
ARABIX_IPFS_GATEWAY=https://ipfs.example \
ARABIX_METADATA_KEYS=clinic-id \
node --import tsx examples/resolve-doctor.ts doctor.arabix
```

Exit codes: `0` resolved, `2` unregistered or expired, `1` failure.

## Tests

71 unit tests and 19 integration tests. The integration suite starts a local `anvil` chain,
deploys the six contracts from the Foundry artifacts, registers and seeds `doctor.arabix`, and
resolves it for real. Nothing is deployed to a public network and no funds are involved.

## Limits

- No writes: registration, renewal and record edits are not sent by this package.
- IPFS only: IPNS and Swarm content hashes are decoded but not fetched.
- ASCII labels only, no subdomains, no IDN normalization.
- A CID is an address, not a hosting promise: content resolves only while someone pins it.
