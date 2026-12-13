# Repository structure

```
arabix-name-service/
├── .github/workflows/ci.yml     CI: forge fmt/build/test + TypeScript typecheck
├── apps/web/                    Next.js frontend (no deployment): names, marketplace, admin panel
├── contracts/                   Foundry project (Solidity 0.8.24, Base)
│   ├── src/
│   │   ├── ArabixNFT.sol        ERC-721 ownership; registry-gated mint and burn
│   │   ├── ArabixRegistry.sol   expiry, grace, resolver pointer, authorization answers
│   │   ├── ArabixRegistrar.sol  quote, payment, refund; drives the registry
│   │   ├── ArabixPriceOracle.sol per-year price by length, with per-length overrides
│   │   ├── ArabixTreasury.sol   fee custody and owner-gated withdrawal
│   │   ├── ArabixResolver.sol   address, contenthash, text and metadata records
│   │   ├── FlatPricing.sol      alternative static pricing policy (unchanged)
│   │   ├── interfaces/          IArabixNFT, IArabixRegistry, IArabixRegistrar,
│   │   │                        IArabixResolver, IArabixPricing, IArabixTreasury,
│   │   │                        IArabixMarketplace (interface only)
│   │   │                        IArabixRoles (delegated operator/treasurer roles)
│   │   └── libraries/
│   │       └── NameUtils.sol    label normalization and hashing
│   ├── test/                    forge-std tests, shared base, invariants, harnesses
│   ├── script/Deploy.s.sol      Base Sepolia deployment script (never run here)
│   ├── lib/                     git submodules: forge-std, openzeppelin-contracts
│   ├── foundry.toml             solc 0.8.24, cancun, optimizer on
│   └── remappings.txt
├── packages/
│   └── resolution/              Web3 resolution SDK (@arabix/resolution)
│       ├── src/                 client, name parsing, content hashes, IPFS, errors, ABIs
│       ├── examples/            resolve-doctor.ts (reads everything at run time)
│       ├── test/unit/           fake-RPC unit tests, no chain
│       └── test/integration/    anvil + real contracts + in-memory IPFS
├── db/schema.sql                PostgreSQL schema for the indexer
├── docs/
│   ├── architecture.md          system design, lifecycle, decisions
│   ├── repository-structure.md  this file
│   ├── data-model.md            on-chain structs, events, SQL tables
│   ├── threat-model.md          defensive threat model
│   ├── resolution-sdk.md        resolution semantics, IPFS pinning, limits
│   ├── gateway.md               Web2 gateway: routing, resolution, caching, limits
│   ├── gateway-dns.md           DNS and TLS guide for a real deployment
│   ├── gateway-security.md      gateway threat table and residual risk
│   ├── roadmap.md               phases with exit criteria
│   └── dependencies.md          dependency inventory with licences
├── services/
│   ├── indexer/                 Base logs -> Postgres (skeleton)
│   └── gateway/                 Web2 resolution gateway (chain reads, IPFS, routing, pages)
├── package.json                 npm workspaces + shared scripts
├── tsconfig.base.json           strict TS defaults shared by workspaces
├── .env.example                 variable names only, no values
├── SECURITY.md                  disclosure policy and scope
└── LICENSE                      MIT
```

## Conventions

- Solidity: 0.8.24, custom errors, NatSpec on every public function, `forge fmt`.
- TypeScript: `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, ESM only.
- Tests: `node --test` with `tsx`, so no test framework dependency. Unit tests never touch a
  network or a chain; integration tests start their own `anvil` and stop it.
- Commits: one concern per commit, imperative subject (`feat(contracts): ...`).
- No secret ever enters the tree. `.env` is ignored; `.env.example` holds names only.
- Contracts are named `Arabix*` to keep the protocol namespace explicit.
