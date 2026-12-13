# Arabix Name Service (ANS)

Decentralized naming for the proprietary `.arabix` namespace on Base. A name such as
`doctor.arabix` is an ERC-721 token owned by a wallet, renewed annually, and resolvable to a
wallet address, an IPFS content hash, and text records.

> `.arabix` is **not** an ICANN-recognized top-level domain. It is a namespace that exists
> inside the Arabix protocol and inside the Arabix resolution gateway. No browser resolves
> `doctor.arabix` without that gateway, and nothing in this repository changes global DNS.

## Status

**No deployment.** This repository contains the architecture, the tested contract set, and a
tested read-side resolution SDK. Nothing is deployed, on Base Sepolia or anywhere else. No real
funds are used, no mainnet RPC is configured, and no key material exists in the tree.

| Area | State |
| --- | --- |
| Architecture, data model, threat model, roadmap | written (`docs/`) |
| NFT, registry, registrar, price oracle, treasury, resolver | implemented and tested |
| Annual USD pricing + USDC payment rail (`ArabixUSDPriceOracle`, `ArabixTokenTreasury`, registrar token entry points) | implemented and tested |
| Marketplace (`ArabixMarketplace`) | implemented and tested |
| Resolution SDK (`packages/resolution`) | implemented and tested against a local chain |
| Reserved names, subdomains, Arabic labels | design only |
| Frontend (`apps/web`) | implemented: 11 routes, direct contract reads, real wallet flows; tested against a local chain, no deployment |
| Web2 gateway (`services/gateway`) | implemented: wildcard routing, chain-authoritative resolution, IPFS serving, forwarding, safe pages; tested against a local chain, no deployment |
| Indexer | skeleton, no deployment |
| Database schema | written, not applied |
| Base Sepolia deployment | scripts, env template, verification, database and monitoring runbooks prepared and rehearsed on a local chain; **not broadcast** (`docs/deployment-base-sepolia.md`) |

## Stack

Base (OP Stack L2) · Solidity 0.8.24 · Foundry · OpenZeppelin Contracts v5.7.0 · Next.js 16 ·
TypeScript · wagmi + viem · Fastify · PostgreSQL · IPFS.

Exact versions, pins and licences: [`docs/dependencies.md`](docs/dependencies.md).

## Repository layout

```
apps/web/          Next.js frontend (Base Sepolia only)
contracts/         Foundry project: registry, pricing, normalization, interfaces, tests
packages/resolution/  Web3 resolution SDK: name -> address, IPFS site, URL
db/schema.sql      PostgreSQL cache for the indexer and gateway
docs/              architecture, structure, data model, threat model, resolution, roadmap
services/indexer/  Base logs -> PostgreSQL
services/gateway/  Web2 resolution gateway for browsers (wildcard domain -> .arabix name)
```

Pricing and payments: [`docs/pricing-and-payments.md`](docs/pricing-and-payments.md). Marketplace:
[`docs/marketplace.md`](docs/marketplace.md). Revenue model: [`docs/revenue.md`](docs/revenue.md).
Administration, roles, timelock and the admin panel: [`docs/admin.md`](docs/admin.md).

Details: [`docs/repository-structure.md`](docs/repository-structure.md).

## Quick start

```bash
# contracts
cd contracts
forge build
forge test

# TypeScript workspaces
npm install
npm run typecheck
```

The contracts use two git submodules (`forge-std`, `openzeppelin-contracts`), pinned to
commits:

```bash
git submodule update --init --recursive
```

## Verified checks (2026-12-13, this commit)

| Check | Command | Result |
| --- | --- | --- |
| Contract compile | `cd contracts && forge build` | pass (solc 0.8.24, cancun, optimizer on) |
| Format | `cd contracts && forge fmt --check` | pass |
| Contract tests | `cd contracts && forge test` | pass, 264 of 264 (20 suites, including two invariant suites) |
| Resolution SDK unit tests | `npm test -w @arabix/resolution` | pass, 71 of 71 |
| Resolution SDK integration tests | `npm run test:integration -w @arabix/resolution` | pass, 19 of 19 (local anvil, real contracts, in-memory IPFS) |
| TypeScript typecheck | `npm run typecheck` | pass for `@arabix/web`, `@arabix/indexer`, `@arabix/gateway`, `@arabix/resolution` |
| Frontend production build | `npm run build -w @arabix/web` | pass (16 routes; one warning from viem's optional `mppx/client` import, unrelated to this code) |
| Frontend lint | `npm run lint -w @arabix/web` | pass (oxlint, warnings are errors) |
| Frontend unit tests | `npm test -w @arabix/web` | pass, 117 of 117 (includes the route handler for the protected diagnostics endpoint) |
| Frontend against real contracts | `node apps/web/scripts/dev-chain.mjs` + `scripts/screenshots.mjs` | 17 states captured in Chrome with an injected test wallet, 0 console errors |
| Gateway lint | `npm run lint -w @arabix/gateway` | pass (oxlint, warnings are errors) |
| Gateway unit tests | `npm test -w @arabix/gateway` | pass, 114 of 114 (no chain, no network) |
| Gateway integration tests | `npm run test:integration -w @arabix/gateway` | pass, 10 of 10 (local anvil, real contracts, real IPFS bytes over HTTP) |
| Indexer unit tests | `npm test -w @arabix/indexer` | pass, 14 of 14 (fake pool, fake chain; no database, no network) |
| SQL schema | `psql -f db/schema.sql` | not run, no PostgreSQL instance in this environment |
| Deployment rehearsal | `anvil` + `Deploy.s.sol` + `CheckDeployment.s.sol` + `DeployGovernance.s.sol` | pass locally: deploy, wiring checks, timelock handover through schedule → delay → execute, re-verified with the timelock as owner |
| CI on GitHub Actions | [`ci` workflow](https://github.com/csfclkmn-creator/arabix-name-service/actions) | see the run for the current head |

Not run, and therefore not claimed: any deployment, any testnet transaction, resolution against
a deployed network, indexer execution against a live chain, any DNS record or TLS certificate, and
wallet flows against a real extension wallet or a public network. The gateway is exercised over
real HTTP against a local chain only; see [`docs/gateway.md`](docs/gateway.md). The app is exercised end to end only
against the local `anvil` chain that `apps/web/scripts/dev-chain.mjs` starts. The resolution SDK is proven against a local
`anvil` chain only; see [`docs/resolution-sdk.md`](docs/resolution-sdk.md).

## What the contracts actually do

Nine contracts, one job each:

- `ArabixNFT`: ERC-721 ownership. Only the registry mints or burns, so a reclaim cannot leave
  a stale approval behind.
- `ArabixRegistry`: expiry, grace, resolver pointer, and the authorization answers the
  resolver and registrar ask for.
- `ArabixRegistrar`: normalize once, quote the canonical form, take payment, forward the fee
  to the treasury, refund the excess. Renewal is limited to the owner or an approved operator.
- `ArabixPriceOracle`: per-year price by label length, with per-length overrides, in native
  currency.
- `ArabixUSDPriceOracle`: the same schedule in ERC-20 base units (USDC, 6 decimals).
- `ArabixTreasury`: native fee custody with owner-or-treasurer, reentrancy-guarded withdrawal.
- `ArabixTokenTreasury`: ERC-20 fee custody with per-token accounting, measured deposits and a
  sweep that can only move the unaccounted excess.
- `ArabixRoles`: the treasury role record. It holds no funds and cannot change policy.
- `ArabixMarketplace`: non-custodial sales. The seller keeps the NFT until the sale settles; the
  contract holds nothing between calls.
- `ArabixResolver`: address, content hash, text and metadata records. Writes need live
  ownership; reads stop at expiry; reclaim clears every record.

Label rules: ASCII `a-z0-9-`, 3 to 63 bytes, no edge hyphens, hashed into the token id.

Not implemented: Arabic-script labels, reserved names, auctions, commit-reveal registration,
subdomains, upgradeability. The reasons are in
[`docs/architecture.md`](docs/architecture.md) and [`docs/threat-model.md`](docs/threat-model.md).

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — system design, lifecycle, Web2 gateway, decisions
- [`docs/data-model.md`](docs/data-model.md) — on-chain structs, events, SQL tables
- [`docs/threat-model.md`](docs/threat-model.md) — defensive threat model, 26 threats, open risks
- [`docs/admin.md`](docs/admin.md) — roles, timelock, multisig, every administrative power, the panel, and what no key can do
- [`docs/deployment-base-sepolia.md`](docs/deployment-base-sepolia.md) — deployment runbook: scripts, verification, governance handover, smoke tests
- [`docs/database.md`](docs/database.md) — schema, migration policy, indexer bootstrap and rebuild
- [`docs/monitoring.md`](docs/monitoring.md) — signals, thresholds, and incident runbooks
- [`docs/roadmap.md`](docs/roadmap.md) — phases with exit criteria and the mainnet gate
- [`docs/dependencies.md`](docs/dependencies.md) — dependency inventory with licences

## Security

No secrets in the tree; `.env` is ignored and `.env.example` lists variable names only.
Mainnet deployment requires a recorded authorization decision (see the roadmap's mainnet
gate). To report a vulnerability, follow [`SECURITY.md`](SECURITY.md).

## Licence

MIT. See [`LICENSE`](LICENSE).
