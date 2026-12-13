# Security policy

## Status

This repository is an **initialization skeleton**. No contracts from this repository are
deployed on Base mainnet, no production keys exist, and no user funds are held anywhere.

## Reporting a vulnerability

Do not open a public issue for a security problem. Report it privately through GitHub's
"Report a vulnerability" (Security > Advisories) on this repository, or contact the
maintainers listed on the repository profile.

Please include: affected file or contract, the impact you believe it has, and a minimal
reproduction if you have one. We aim to acknowledge within 5 working days.

## Scope

In scope:

- `contracts/src/**` — registry, pricing, name normalization, interfaces.
- `services/**` — indexer and Web2 resolution gateway.
- `apps/web/**` — wallet-facing frontend.
- `db/schema.sql` — data model.

Out of scope for this phase:

- Anything requiring a deployed contract (there is none).
- Third-party dependencies (report those upstream, but tell us if it affects us).
- Social engineering of maintainers or key holders.

## Handling of secrets

- No private key, mnemonic, API key or RPC credential is ever committed.
- Deployment keys are supplied through the environment and used only on Base Sepolia.
- Mainnet deployment requires an explicit written authorization decision recorded in the
  repository before any transaction is signed. See `docs/roadmap.md`.
