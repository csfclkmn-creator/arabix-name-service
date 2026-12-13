# Dependency inventory

Verified on 2026-12-13. Versions are what the package registries resolve today; the committed
lockfile and the pinned submodule commits are the authoritative record.

Method: licences read from the npm registry `license` field and the GitHub REST API
`license.spdx_id`, plus the repository licence file where GitHub reports `NOASSERTION`.

## Contracts

| Dependency | Version / pin | Licence | Source | Notes |
| --- | --- | --- | --- | --- |
| Solidity compiler | 0.8.24 | GPL-3.0 (compiler) | https://github.com/ethereum/solidity | compiler licence does not extend to compiled bytecode; pragma is `0.8.24` |
| OpenZeppelin Contracts | v5.7.0, commit `cab19933c` | MIT | https://github.com/OpenZeppelin/openzeppelin-contracts | ERC-721, Ownable2Step, ReentrancyGuard, Strings |
| forge-std | v1.18.0, commit `429be6e` | MIT (Apache-2.0 file also present) | https://github.com/foundry-rs/forge-std | test and script helpers |
| Foundry (forge) | 1.10.1 | MIT OR Apache-2.0 | https://github.com/foundry-rs/foundry | local toolchain, not vendored |

## Base

| Dependency | Version | Licence | Source | Notes |
| --- | --- | --- | --- | --- |
| OP Stack (Base) | chain, not a package | MIT | https://github.com/ethereum-optimism/optimism | Base is an OP Stack L2; no package dependency |
| Base Sepolia RPC | public endpoint | n/a | https://sepolia.base.org | development network only |

## Frontend (`apps/web`)

| Dependency | Version | Licence | Source |
| --- | --- | --- | --- |
| next | 16.5.1 | MIT | https://github.com/vercel/next.js |
| react | 19.3.1 | MIT | https://github.com/facebook/react |
| react-dom | 19.3.1 | MIT | https://github.com/facebook/react |
| wagmi | 3.7.12 | MIT | https://github.com/wevm/wagmi |
| viem | 2.58.13 | MIT | https://github.com/wevm/viem |
| @tanstack/react-query | 5.108.7 | MIT | https://github.com/TanStack/query |

## Services (`services/indexer`, `services/gateway`)

| Dependency | Version | Licence | Source | Used by |
| --- | --- | --- | --- | --- |
| fastify | 5.12.9 | MIT | https://github.com/fastify/fastify | gateway |
| zod | 4.6.7 | MIT | https://github.com/colinhacks/zod | gateway, indexer |
| pino | 10.4.0 | MIT | https://github.com/pinojs/pino | gateway, indexer |
| dotenv | 18.0.10 | BSD-2-Clause | https://github.com/motdotla/dotenv | gateway, indexer |
| multiformats | 14.0.8 | Apache-2.0 OR MIT | https://github.com/multiformats/js-multiformats | gateway (CID parsing), resolution |
| @arabix/resolution | 0.1.0, workspace | MIT | this repository | gateway (chain reads) |
| pg | 8.23.1 | MIT | https://github.com/brianc/node-postgres | indexer only; the gateway reads the chain, not the cache |
| tsx | 4.23.16 | MIT | https://github.com/privatenumber/tsx | gateway, indexer |

## Resolution SDK (`packages/resolution`)

Licences read from the npm registry `license` field on 2026-12-13.

| Dependency | Version | Licence | Source | Notes |
| --- | --- | --- | --- | --- |
| viem | 2.58.13 | MIT | https://github.com/wevm/viem | RPC client; same version as `apps/web` |
| multiformats | 14.0.8 | Apache-2.0 OR MIT | https://github.com/multiformats/js-multiformats | CID parsing and sha2-256 |
| helia | 7.2.1 | Apache-2.0 OR MIT | https://github.com/ipfs/helia | optional: in-memory node for retrieval and tests |
| @helia/unixfs | 8.0.9 | Apache-2.0 OR MIT | https://github.com/ipfs/helia | optional: UnixFS import, `cat`, `stat` |
| blockstore-core | 7.0.1 | Apache-2.0 OR MIT | https://github.com/ipfs/js-stores | optional: in-memory blockstore |
| datastore-core | 12.0.1 | Apache-2.0 OR MIT | https://github.com/ipfs/js-stores | optional: in-memory datastore |

The four Helia-related packages are `optionalDependencies`: the SDK resolves names, decodes
content hashes and fetches through an HTTP gateway without them, and only
`createInMemoryIpfs()` and `HeliaContentFetcher` need them.

## Tooling

| Dependency | Version | Licence | Source |
| --- | --- | --- | --- |
| typescript | 7.0.2 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| @types/node | 26.6.12 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| oxlint | ^1.97.0 | MIT | https://github.com/oxc-project/oxc |

## Review notes

- No runtime dependency uses a copyleft licence. `pg`, `fastify`, `zod`, `pino`, `next`,
  `react`, `wagmi`, `viem` and OpenZeppelin are permissive (MIT, BSD-2-Clause, Apache-2.0),
  which is compatible with this repository's MIT licence.
- `dotenv` is BSD-2-Clause: attribution required, compatible with MIT distribution.
- GitHub reports `NOASSERTION` for `viem`; the npm registry entry and the licence file under
  `src/LICENSE` both indicate MIT. Re-verify before redistributing a bundled build.
- TypeScript 7 is a major release and a devDependency only; it does not ship.
- The IPFS stack (helia, @helia/unixfs, blockstore-core, datastore-core) is dual
  Apache-2.0 OR MIT and pulls in the libp2p family transitively. Helia's default entry point
  loads libp2p and bitswap; this SDK imports `helia/light` instead, which loads neither, so the
  optional dependency tree is smaller than a full node's and no networking is started.
- Submodules are pinned to commits, not branches. `forge install` follows a branch tip, so
  the pins must be re-checked whenever a dependency is updated.
- None of the repositories above is archived as of the verification date.
