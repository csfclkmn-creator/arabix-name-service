# Roadmap

Each phase ends with exit criteria. A phase is not done because code exists; it is done when
its checks run and pass. Mainnet is gated: see the last section.

## Phase 0: initialization (this commit series)

Deliverables:

- Architecture, repository structure, data model, threat model, roadmap, dependency inventory.
- Contract interfaces, normalization library, pricing policy, registry skeleton.
- Next.js, indexer and gateway skeletons; PostgreSQL schema; CI.
- Tests for everything the skeleton actually implements.

Exit criteria:

- `forge build` succeeds.
- `forge fmt --check` passes.
- `forge test` passes (33 tests at this commit).
- TypeScript typecheck passes for all workspaces.
- No secret in the tree; no deployment performed.

## Phase 1: complete the registry

- Reserved-label list committed before public registration.
- Commit-reveal or a private order flow for premium registrations (T-01).
- Events carry enough data for the indexer without extra reads. *(done: same registry
  signatures, plus treasury, oracle and resolver events)*
- Property tests for expiry, grace and reclaim over long time ranges. *(partly done: a
  handler-driven invariant suite covers register, renew, transfer, record writes and time
  travel; branch coverage and long-range fuzzing are still open)*
- Gas report published; `forge snapshot` committed. *(not done)*

Exit criteria: full branch coverage on `ArabixRegistry`, gas report reviewed, no `TODO` left
in `contracts/src`.

## Phase 2: resolvers

- `ArabixResolver` implementing `addr`, `contenthash`, `text` and `metadata`. *(done)*
- Ownership re-check on every write (T-07). *(done: every write asks the registry, and every
  read is gated on the name being active)*
- Per-name resolver migration that the owner initiates and can reverse. *(partly done: the
  owner can repoint `record.resolver` and the canonical resolver's records are cleared when
  they do; a migration UI is open)*
- Tests: transfer revokes the seller's write access; records survive a transfer. *(done)*
- Read-side SDK: viem client that resolves name to address, IPFS content hash and URL, gated on
  `isActive`, with content hash decoding and IPFS retrieval. *(done: `packages/resolution`, see
  `docs/resolution-sdk.md`; 71 unit and 19 integration tests against a local anvil chain)*
- Resolution examples for the three targets, produced from real seeded contract state rather
  than hardcoded values. *(done)*

Exit criteria: resolver tests green *(done)*, threat T-07 closed *(done)*, a client can resolve
all three targets from chain state alone *(done for a local chain; a deployed-network check stays
open because nothing is deployed)*.

## Phase 3: frontend

- Search, availability, registration, renewal, record editing, transfer. *(done: `apps/web`, 11 routes)*
- Direct contract reads for availability; the indexer is used for history only. *(done: history is
  read from contract logs, no indexer in the path yet)*
- Wallet connection on Base Sepolia, explicit chain switch, no mainnet chain in the config. *(done:
  EIP-1193 connectors, chain switch prompt, mainnet absent from the config)*
- Arabic-first UI copy with a Latin fallback, RTL layout, accessibility pass. *(partly done: Arabic
  first and RTL throughout, focus-visible styles, labelled inputs and `sr-only` text; no formal
  screen-reader audit yet)*
- End-to-end test against a Sepolia deployment. *(not done: nothing is deployed. The app is
  exercised end to end against a local anvil chain with the real contracts)*

Exit criteria: E2E green on Sepolia *(open: needs a deployment)*, accessibility pass *(open)*,
no key in the bundle *(done: no secret, no WalletConnect project id, no private key)*.

## Phase 4: Web2 gateway

- Wildcard routing, label rules, contenthash verification, IPFS fetch and expiry-aware cache.
  *(done: `services/gateway`, 114 unit tests and 10 integration tests against a real local chain)*
- Strict CSP, per-name host isolation, no cookies, HSTS, `nosniff`. *(done: site CSP on a name
  subdomain, sandboxed opaque origin on the `/n/` path, no cookie is ever set)*
- Chain-authoritative reads, `410` for expired names, renewal notice page. *(done: the registry's
  `isActive` gates every read and the cache cannot outlive the name)*
- Rate limiting and a per-label circuit breaker. *(rate limiting done; the circuit breaker is not
  implemented)*
- Wildcard DNS and TLS, deployment on a real domain. *(not done: no domain is owned, nothing is
  published; [`gateway-dns.md`](gateway-dns.md) is the guide)*
- Load test at target QPS; runbook for DNS and TLS incidents. *(not done)*

Exit criteria: security review of the CSP and host isolation *(open: the controls are documented
in [`gateway-security.md`](gateway-security.md) and tested, but no external review has happened)*,
load test recorded *(open)*, runbook published *(open)*.

## Phase 5: operations and policy

- Abuse reporting and takedown process with published response times.
- Opt-in expiry reminders, with no address harvesting.
- Monitoring dashboards for the detection signals in `docs/threat-model.md` section 6.
- Published reserved-name policy and dispute process.

Exit criteria: policy pages live, monitoring wired to alerts.

## Phase 6: marketplace

- `ArabixMarketplace` implementing `IArabixMarketplace`: listings over approved tokens, no
  escrow, expiry-aware listings so a listing cannot outlive the name.
- Fee model decided and published before code.
- Tests: listing after expiry, sale racing a reclaim, approval revocation.

Exit criteria: marketplace tests green, fee model published.

## Mainnet gate

Mainnet deployment requires, in order:

1. External audit closed, with findings fixed or accepted in writing.
2. All phases above at their exit criteria.
3. A recorded authorization decision in this repository naming the deployer, the treasury
   and the owner multisig.
4. A dry run on Base Sepolia with the exact same bytecode and constructor arguments.

Until then: Base Sepolia only, no real funds, no mainnet RPC in any configuration file.
