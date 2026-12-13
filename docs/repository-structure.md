# Repository structure

```
arabix-name-service/
├── .github/workflows/ci.yml     CI: forge fmt/build/test + TypeScript typecheck
├── apps/web/                    Next.js frontend (skeleton, no deployment)
├── contracts/                   Foundry project (Solidity 0.8.24, Base)
│   ├── src/
│   │   ├── ArabixRegistry.sol   ERC-721 registry: registration, renewal, grace, records
│   │   ├── FlatPricing.sol      length-tiered annual pricing policy
│   │   ├── interfaces/          IArabixRegistry, IArabixResolver, IArabixPricing,
│   │   │                        IArabixMarketplace (interface only)
│   │   └── libraries/
│   │       └── NameUtils.sol    label normalization and hashing
│   ├── test/                    forge-std tests + harness for library reverts
│   ├── script/Deploy.s.sol      Base Sepolia deployment script (never run here)
│   ├── lib/                     git submodules: forge-std, openzeppelin-contracts
│   ├── foundry.toml             solc 0.8.24, cancun, optimizer on
│   └── remappings.txt
├── db/schema.sql                PostgreSQL schema for the indexer
├── docs/
│   ├── architecture.md          system design, lifecycle, decisions
│   ├── repository-structure.md  this file
│   ├── data-model.md            on-chain structs, events, SQL tables
│   ├── threat-model.md          defensive threat model
│   ├── roadmap.md               phases with exit criteria
│   └── dependencies.md          dependency inventory with licences
├── services/
│   ├── indexer/                 Base logs -> Postgres (skeleton)
│   └── gateway/                 Web2 resolution gateway (skeleton)
├── package.json                 npm workspaces + shared scripts
├── tsconfig.base.json           strict TS defaults shared by workspaces
├── .env.example                 variable names only, no values
├── SECURITY.md                  disclosure policy and scope
└── LICENSE                      MIT
```

## Conventions

- Solidity: 0.8.24, custom errors, NatSpec on every public function, `forge fmt`.
- TypeScript: `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, ESM only.
- Commits: one concern per commit, imperative subject (`feat(contracts): ...`).
- No secret ever enters the tree. `.env` is ignored; `.env.example` holds names only.
- Contracts are named `Arabix*` to keep the protocol namespace explicit.
