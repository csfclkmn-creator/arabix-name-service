# Arabix registrar web app

The registrar front end for the `.arabix` namespace: search, registration, renewal, records,
ownership and history, reading the deployed contracts directly.

Base Sepolia only. Nothing is deployed from this repository, no key is bundled, and no
transaction is simulated: every value on screen is a contract read, and every button that
changes state sends a real transaction to the chain the app is configured for.

## Pages

| Route | What it does |
| --- | --- |
| `/` | Landing page: live prices, grace period and minimum label length read from the contracts |
| `/search?name=` | Name search and availability result |
| `/register?name=&years=` | Registration: quote, payment, receipt, ownership confirmation |
| `/connect` | Wallet connection, account, balance and chain |
| `/dashboard` | The connected wallet's names, confirmed with `ownerOf` |
| `/domain?name=` | Domain details: owner, token id, expiry, records, resolution targets, transfer, history |
| `/domain/resolver?name=` | Resolver records: `addr`, `contenthash`, text, metadata |
| `/domain/renew?name=` | Renewal with the projected expiry |
| `/marketplace` | The real marketplace state (interface only, no contract, no listings) |
| `/activity` | Transaction history built from contract events |

## What is read, and from where

- **Lifecycle**: `ArabixRegistry.available`, `record`, `labelOf`, `isActive`, `expired`,
  `gracePeriod`, `minLabelLength`, `isNameOperator`, `isAuthorizedForName`.
- **Ownership**: `ArabixNFT.ownerOf` — the dashboard and the details page never trust a cached
  owner, and a name transferred away disappears from the list because the NFT says so.
- **Price**: `ArabixRegistrar.priceOf(label, years)`. No price is written into the UI.
- **Records**: `ArabixResolver.addr`, `contenthash`, `text`, `metadata`, `isResolvable`.
- **History**: `Registered`, `Renewed`, `Reclaimed`, `ResolverChanged`, `PaymentCollected`,
  `Transfer` and `TextChanged` logs, with block timestamps resolved from the chain.

`block.timestamp` from the latest block is the clock for every expiry comparison, because that is
what the contracts compare against. The browser clock is never used for a lifecycle decision.

## Writes

Registration (`register`), renewal (`renew`), resolver writes (`setAddr`, `setContenthash`,
`setText`, `setMetadata`), resolver pointer changes (`setResolver`) and transfers
(`safeTransferFrom`). Each one shows four states: waiting for the wallet, sent, confirmed from
the receipt, or failed with the revert reason translated. Registration additionally re-reads
`ownerOf` after the receipt and only reports success when the NFT is actually owned by the
connected wallet.

## Configuration

Copy `.env.example` to `.env.local` and set at least:

```
NEXT_PUBLIC_RPC_URL=
NEXT_PUBLIC_REGISTRY_ADDRESS=
NEXT_PUBLIC_REGISTRAR_ADDRESS=
NEXT_PUBLIC_DEPLOY_BLOCK=0
NEXT_PUBLIC_EXPLORER_URL=      # optional; transaction links are hidden when unset
```

The NFT, treasury and price-oracle addresses are not configuration: they are read from
`registry.nft()`, `registrar.treasury()`, `registrar.priceOracle()` and
`registry.resolverContract()`. Without a registry address the app renders an explicit
"no contracts configured" state and disables every write.

## Local development

```bash
# 1. contracts build (the deploy script uses these artifacts)
cd contracts && forge build

# 2. a throwaway chain with the real contracts and seeded names
cd ../apps/web && node scripts/dev-chain.mjs --write-env

# 3. the app
npm run dev          # or: npm run build && npx next start
```

`scripts/dev-chain.mjs` starts anvil on Base Sepolia's chain id, deploys the six contracts with
explicit nonces (so the addresses are identical on every run), registers `doctor.arabix` and
`shop.arabix` through the real registrar, writes their records, and prints a `.env.local`. The
keys it uses are anvil's public development keys; they are worthless and must never be funded.

`scripts/screenshots.mjs` drives the built app in Chrome against that chain with an injected
EIP-1193 test wallet, and captures the states used for visual review. It is a local tool, not
part of the app bundle and not run in CI.

## Checks

```bash
npm run lint         # oxlint, warnings are errors
npm run typecheck    # tsc --noEmit
npm test             # vitest: 45 unit tests
npm run build        # next build (webpack, see next.config.mjs)
```

## Known limits

- **Marketplace**: `IArabixMarketplace` exists as an interface. No contract implements it, none
  is deployed, and the marketplace page says so instead of showing listings. Names can be
  transferred with ERC-721 `safeTransferFrom`, which is the only real mechanism today.
- **History** is read from logs, not an indexer, so it is bounded by `NEXT_PUBLIC_DEPLOY_BLOCK`
  and the RPC's `eth_getLogs` range limit.
- **Name rules** are ASCII only (`a-z`, `0-9`, internal hyphen, 3–63 bytes), matching the
  contracts. Arabic-script labels are rejected, not approximated.
- **Wallets**: browser EIP-1193 wallets only. WalletConnect needs a project id that is not part
  of this repository, and none is shipped.
- **IPFS**: the app shows the recorded CID and its `ipfs://` URI. It does not fetch or pin
  content, so it makes no claim that the content is still hosted.
