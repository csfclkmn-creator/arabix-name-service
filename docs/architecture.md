# Arabix Name Service — Architecture

Status: design for phase 0/1. Implementation in this repository is a skeleton; the
sections marked *(not implemented)* describe the intended production shape, not working code.

## 1. Scope

Arabix Name Service (ANS) gives a wallet a human-readable name inside the proprietary
`.arabix` namespace:

- `doctor.arabix`, `shop.arabix`, `medroute.arabix`
- Each name is an ERC-721 token on Base, owned by a wallet, renewed annually.
- A name resolves to (a) a wallet address, (b) an IPFS content hash for a decentralized
  website, and (c) arbitrary text records.
- The same name is reachable from an ordinary browser through an Arabix-operated
  conventional domain and resolution gateway.

### What `.arabix` is not

`.arabix` is **not** an ICANN-recognized top-level domain. It is a namespace that exists
only inside this protocol and inside the Arabix gateway. A browser that is not pointed at
the gateway cannot resolve `doctor.arabix`; nothing here changes global DNS. Marketing,
UI copy and documentation must never imply otherwise, and no DNSSEC or root-zone claim is
made anywhere in this design.

## 2. System overview

```
                       ┌──────────────────────────── Base (L2) ────────────────────────────┐
                       │                                                                  │
  wallet ──tx──▶  ArabixRegistry (ERC-721)  ──reads──▶  IArabixPricing (FlatPricing)        │
                       │        │                                                          │
                       │        └──record.resolver──▶ Resolver contracts  (not implemented)│
                       │                                    │ addr / contenthash / text    │
                       └────────────────────────────────────┼──────────────────────────────┘
                                                            │
        events (Registered / Renewed / Reclaimed / Transfer)│
                       │                                    │
                       ▼                                    │
              Indexer (Node/TS) ──▶ PostgreSQL ──▶ API ──▶ Web2 Gateway (Node/TS)
                       │                     (Supabase or self-hosted)   │
                       │                                                  ▼
                       └──────────────▶ Next.js app (wagmi + viem)   browser at
                                                                     doctor.arabix.domains
                                                                     or /n/doctor
                                                            │
                                                            ▼
                                                     IPFS (contenthash)
```

Trust split:

| Layer | Holds | Can it move a name? |
| --- | --- | --- |
| Registry contract | ownership, expiry, resolver pointer | yes, only through owner-signed transactions |
| Resolver contracts | records (address, contenthash, text) | no, only the name owner writes |
| Indexer + Postgres | a cache of chain state | no |
| Gateway | HTTP/TLS termination, IPFS fetching | no |
| Frontend | unsigned transaction building | no |

The chain is the only source of truth for ownership and expiry. Every off-chain component
must be able to rebuild its state from chain logs alone; none of them holds a key that can
transfer or register a name.

## 3. Naming model

- A name is a single label: `[a-z0-9-]{3,63}`, no leading or trailing hyphen.
- `tokenId = uint256(keccak256(bytes(normalizedLabel)))`.
- Normalization lowercases ASCII A–Z. Everything else is rejected for now.
- Subdomains (`pay.doctor.arabix`) are **not implemented**. The token model leaves room for
  them: a subdomain registry can later key on `keccak256(parentTokenId, label)`.
- Reserved names (protocol contracts, offensive strings, trademarks) are **not
  implemented**. The production design needs a published reserved list committed before
  the first public registration, because a reserved list added after launch is a
  retroactive seizure of user property.

### Arabic and other non-ASCII labels

Arabic script is the point of the product, and it is also its largest abuse surface:
different byte sequences can render almost identically (homographs, tatweel, optional
diacritics, ZWNJ). Shipping Arabic labels without a canonicalization and confusable policy
would let an attacker register a name that looks like an existing one.

The skeleton therefore rejects non-ASCII input and the roadmap puts Arabic support behind a
dedicated design step: UTS-46 style mapping, a single-script rule per label, a confusable
skeleton check against existing names, and a display policy. See `docs/threat-model.md`
(T-02, T-03).

## 4. Registration lifecycle

```
        register()                expiry reached            expiry + grace reached
  ─────────────────▶  Active  ─────────────────▶  Grace  ──────────────────────▶  Reclaimable
        ▲                │                            │                                  │
        │                │ renew() extends expiry     │ renew() allowed                  │ register() burns
        │                └────────────────────────────┘                                  │ and reissues
        └────────────────────────────────────────────────────────────────────────────────┘
```

- Registration: label must be available; payment goes to the registry; token minted to the
  chosen owner; expiry = now + years × 365 days; `MIN_YEARS = 1`, `MAX_YEARS = 10`.
- Renewal: allowed at any time up to the end of the grace period. Renewing during grace
  restarts from `now`, not from the stale expiry, so a name cannot be kept alive for free by
  renewing one second before the grace window closes.
- Grace: 30 days, hard-coded in the skeleton. During grace the name still resolves and still
  belongs to the owner; only renewal is allowed.
- After grace: `available()` returns true and anyone may register. The registry burns the
  old token and mints a fresh one with a new expiry and a cleared resolver. Reclaiming is
  intentional: names must be able to return to the market, but it means a lapsed name can be
  taken by a bot within one block. The roadmap addresses this with a public expiry calendar
  and a notification service, not by removing reclaimability.

Transfers are plain ERC-721 transfers. Records (resolver, expiry) stay attached to the
tokenId, so a transfer moves the name and its records together.

## 5. Contracts

| Contract | Responsibility | Upgradeable |
| --- | --- | --- |
| `ArabixRegistry` | ERC-721 ownership, expiry, grace, resolver pointer, treasury sweep | no |
| `FlatPricing` | annual price by label length | no (replace by pointing `pricing` at a new contract) |
| Resolver contracts | address / contenthash / text records | no *(not implemented)* |
| `IArabixMarketplace` | listings, escrow-less sale of an approved token | *(interface only)* |

Deliberate decisions:

- **Immutable v1.** An upgradeable proxy in front of ownership logic means one key can
  rewrite who owns every name. A small team should not hold that power. If the ownership
  logic ever must change, the migration path is a new registry plus a resolver-level
  redirect, published in advance, not a silent upgrade.
- **No admin mint.** The owner can change pricing, treasury and the metadata base URI. It
  cannot mint, burn or transfer a user's name. This is enforced by not writing such a
  function, and it is checked by tests that assert admin setters are the only owner-gated
  writes.
- **Pull-based treasury.** Fees accumulate in the registry and `withdraw()` sweeps to the
  treasury address. Nothing pays out per registration, so a compromised treasury address
  costs at most the unwithdrawn balance and is fixed by `setTreasury`.
- **Ownable2Step.** Ownership transfer needs the new owner to accept, which prevents
  handing control to a mistyped address.

## 6. Resolver design *(not implemented)*

One resolver contract per record type, referenced by `record.resolver`:

- `addr(bytes32 labelhash) → address` for payments and identity.
- `contenthash(bytes32 labelhash) → bytes` for IPFS/IPNS websites (multihash, so the
  gateway can verify content integrity).
- `text(bytes32 labelhash, string key) → string` for `url`, `email`, `avatar`, and future
  keys.

Only the name owner (or an approved operator) may write records; this is enforced by the
resolver checking `registry.ownerOf(tokenId)` at write time, so a transfer immediately
removes the seller's write access.

## 7. Web2 gateway *(not implemented)*

Goal: `https://doctor.arabix.domains` and `https://arabix.domains/n/doctor` serve the
content hash stored on chain, from a browser that knows nothing about Base.

Request path:

1. TLS terminates at the gateway with a wildcard certificate for `*.arabix.domains`.
2. The gateway extracts the label, looks it up in Postgres (indexer cache), and if the row
   is missing or stale, falls back to a direct contract read.
3. If the name is expired beyond grace, respond `410 Gone` with a renewal notice page.
4. Otherwise read `contenthash`, verify the multihash, fetch from the configured IPFS
   gateway, and stream the response with a strict CSP, `X-Content-Type-Options: nosniff`,
   HSTS, and no cookies.
5. Cache by `(label, contenthash, ttl)`. A contenthash change invalidates immediately
   because the key changes.

Constraints and risks this design accepts:

- Wildcard TLS needs DNS-01 issuance; public ACME rate limits cap how many certificates can
  be minted per week, so one wildcard is used rather than per-name certificates.
- A gateway is a central point of failure and censorship. It is optional by design: anyone
  can run a compatible gateway, and the on-chain records remain the source of truth.
- Because the gateway renders user content on a shared domain, cookie scoping and CSP are
  security requirements, not polish. User content must never be served from the apex domain
  that also serves the app.

## 8. Indexer and API *(not implemented)*

- Polls `eth_getLogs` for registry events from `REGISTRY_DEPLOY_BLOCK`, tracks a cursor,
  and only indexes blocks with `INDEXER_CONFIRMATIONS` (12) confirmations.
- Every row is keyed by `(tx_hash, log_index)` so replays are idempotent.
- Reorg handling: store `block_hash` per row; on a reorg, delete rows above the fork point
  and replay. The gateway must never serve a name from a reorged block.
- The API is read-only in phase 1: availability, record lookup, owner history. It cannot
  sign, register or renew.

## 9. Frontend *(skeleton)*

Next.js App Router, `wagmi` + `viem`, Base Sepolia by default. The app builds transactions
locally and asks the wallet to sign; it holds no key and no server-side secret. Availability
checks read the registry directly rather than trusting the API, so a desynced indexer
cannot make a taken name look free.

## 10. Decision log

| # | Decision | Why | Revisit when |
| --- | --- | --- | --- |
| D1 | Immutable registry, no proxy | no key can rewrite ownership | a migration is unavoidable |
| D2 | ASCII-only labels in v0 | Arabic needs a confusable policy first | Arabic design is approved |
| D3 | 30-day grace, reclaim by anyone | keeps names in circulation | sniping becomes a real problem |
| D4 | Fees in ETH, not a stablecoin | one asset, no oracle in the critical path | pricing volatility hurts users |
| D5 | Own domain + gateway for Web2 | browsers cannot resolve `.arabix` | never (this is inherent) |
| D6 | Postgres cache, chain is truth | fast reads without trusting the cache | traffic needs a CDN layer |
