# Arabix Name Service — Architecture

Status: design for phase 0/1. The contract layer is implemented and tested; the indexer,
and marketplace are described as skeletons where they still are. Sections marked
*(not implemented)* describe the intended production shape, not working code.

## 1. Scope

Arabix Name Service (ANS) gives a wallet a human-readable name inside the proprietary
`.arabix` namespace:

- `doctor.arabix`, `shop.arabix`, `medroute.arabix`
- Each name is an ERC-721 token on Base, owned by a wallet, renewed annually.
- A name resolves to (a) a wallet address, (b) an IPFS content hash for a decentralized
  website, and (c) arbitrary text and metadata records.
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
                       ┌──────────────────────────── Base (L2) ─────────────────────────────┐
                       │                                                                    │
  wallet ──tx──▶  ArabixRegistrar ──price──▶ ArabixPriceOracle                                │
                       │      │                                                             │
                       │      ├──fee──▶ ArabixTreasury ──withdraw──▶ treasury address       │
                       │      │                                                             │
                       │      └──create/extend──▶ ArabixRegistry ──mint/burn──▶ ArabixNFT     │
                       │                              │                                     │
                       │                              └──record.resolver──▶ ArabixResolver   │
                       │                                     │  addr / contenthash / text   │
                       └─────────────────────────────────────┼──────────────────────────────┘
                                                             │
        events (Registered / Renewed / Reclaimed / ResolverChanged / ERC-721 Transfer)
                       │                                     │
                       ▼                                     │
              Indexer (Node/TS) ──▶ PostgreSQL ──▶ API ──▶ (app reads, history)
                       │                     (Supabase or self-hosted)   │
                       └──────────────────────────────────────────▶ Web2 Gateway ──▶ chain reads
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
| `ArabixNFT` | ERC-721 ownership | yes, only through owner-signed transfers |
| `ArabixRegistry` | expiry, grace, resolver pointer, authorization answers | no: it mints and burns only on registrar instruction |
| `ArabixRegistrar` | pricing lookup, payment, refund | no: it cannot choose an owner other than the one the caller names |
| `ArabixPriceOracle` | per-year price schedule | no: it never touches funds or state |
| `ArabixTreasury` | accrued fees | no, and it cannot touch names |
| `ArabixTokenTreasury` | accrued ERC-20 fees, per-token accounting | no, and it cannot touch names |
| `ArabixRoles` | which addresses hold the operator and treasurer roles | no: it answers two questions and holds nothing |
| `TimelockController` (owner) | every owner-gated power, behind a delay | no: it can change who may mint, never which name belongs to whom |
| `ArabixResolver` | records (address, contenthash, text, metadata) | no, only the name's operator writes |
| Indexer + Postgres | a cache of chain state | no |
| Gateway | HTTP/TLS termination, chain reads, IPFS fetching | no |
| Frontend | unsigned transaction building | no |

Administration is split in three tiers — a timelock owned by a multisig for sensitive changes,
an operator role for policy, a treasurer role for withdrawals — and documented in
[`docs/admin.md`](admin.md), including the powers that deliberately do not exist.

The chain is the only source of truth for ownership and expiry. Every off-chain component
must be able to rebuild its state from chain logs alone; none of them holds a key that can
transfer or register a name.

## 3. Naming model

- A name is a single label: `[a-z0-9-]{3,63}`, no leading or trailing hyphen.
- `tokenId = uint256(keccak256(bytes(normalizedLabel)))`.
- Normalization lowercases ASCII A–Z. Everything else is rejected for now.
- The registry stores the canonical label and rejects any write whose input is not already
  canonical, so a caller cannot register a label that normalizes to something else.
- The registry's minimum label length is configurable by the owner within 3–63. It can only
  raise the normalization floor, never lower it.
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

The contracts therefore reject non-ASCII input and the roadmap puts Arabic support behind a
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

- Registration: label must be available; the registrar quotes the price, forwards the fee to
  the treasury, refunds any excess, and the registry mints the token to the chosen owner.
  `expiry = now + years × 365 days`, `MIN_TERM_YEARS = 1`, `MAX_TERM_YEARS = 10`.
- Renewal: allowed while active or in grace, by the owner or an ERC-721 approved operator
  only. Renewing while active extends the stored expiry; renewing during grace restarts from
  `block.timestamp`, so a name cannot be kept alive for free by renewing at the last second of
  the window. Third-party gift renewal is not supported in this version.
- Grace: 30 days by default, owner-configurable up to one year. The name still belongs to the
  owner and only renewal is allowed.
- Resolution: **stops at expiry**, not at the end of grace. An expired name resolves to
  nothing and accepts no record writes even though its owner can still renew it. This is the
  same rule DNS applies to lapsed registrations, and it keeps a stale target from being served
  for a month after the name stopped being paid for.
- After grace: `available()` returns true and anyone may register. The registry burns the old
  token, clears the resolver records, and mints a fresh token with a new expiry. Reclaiming is
  intentional: names must be able to return to the market, but it means a lapsed name can be
  taken by a bot within one block. The roadmap addresses this with a public expiry calendar
  and a notification service, not by removing reclaimability.

Transfers are plain ERC-721 transfers. Records (resolver pointer, expiry) stay attached to the
tokenId, so a transfer moves the name and its records together, and the previous owner loses
record write access immediately because the resolver asks the registry at write time.

### Stale state on re-registration

A reclaimed name must not inherit anything from its previous holder. Three things are cleared
or made inert:

1. **Per-token approvals.** OpenZeppelin's `_burn` deletes the token approval, so a
   re-registered name carries no approval from the previous owner.
2. **Operator approvals.** `setApprovalForAll` is scoped to an account, not a token, so a
   previous owner's operators hold no rights over the new owner's token.
3. **Resolver records.** The registry calls `ArabixResolver.clear` on reclaim, and also when a
   name is repointed away from the canonical resolver, so no orphaned record set can keep
   answering queries.

## 5. Contracts

| Contract | Responsibility | Upgradeable |
| --- | --- | --- |
| `ArabixNFT` | ERC-721 ownership, registry-gated mint and burn, metadata base URI | no |
| `ArabixRegistry` | expiry, grace, resolver pointer, availability, authorization answers | no |
| `ArabixRegistrar` | quote, payment, refund, calls into the registry | no |
| `ArabixPriceOracle` | per-year price by label length, with per-length overrides | no (replaceable by pointing the registrar at a new oracle) |
| `ArabixTreasury` | fee custody and owner-gated withdrawal | no |
| `ArabixResolver` | address, contenthash, text and metadata records | no |
| `FlatPricing` | alternative static pricing policy (unchanged from the skeleton) | no |
| `IArabixMarketplace` | listings, escrow-less sale of an approved token | *(interface only)* |

Why six contracts instead of one:

- **One job each.** Ownership, lifecycle, payment, pricing, custody and records have
  different failure modes and different keys. A single contract holding all six means one
  bug or one key reaches every part of the product.
- **Blast radius.** A pricing bug can mis-price registrations but cannot move names or funds.
  A treasury key can move the accrued balance but cannot mint or transfer a name.
- **Reviewable surface.** The lifecycle rules live in one contract small enough to audit, and
  the money path lives in another.

Deliberate decisions:

- **Immutable v1.** An upgradeable proxy in front of ownership logic means one key can
  rewrite who owns every name. A small team should not hold that power. If the ownership
  logic ever must change, the migration path is a new registry plus a resolver-level
  redirect, published in advance, not a silent upgrade.
- **No admin mint.** The registry owner can set the registrar, the canonical resolver, the
  grace period and the minimum label length. It cannot mint, burn or transfer a user's name:
  `create` and `extend` are registrar-only and the registrar has no owner-selecting path.
- **Push fees, pull withdrawals.** The registrar forwards each fee to the treasury in the same
  transaction and refunds the excess, so it never holds a balance. The treasury pays out only
  through owner-gated, reentrancy-guarded withdrawals.
- **Ownable2Step** on the NFT, registry, registrar, oracle, treasury and resolver. Ownership
  transfer needs the new owner to accept, which prevents handing control to a mistyped address.
- **No `receive` on the registry or the registrar**, so stray ETH cannot be stranded in a
  contract with no withdrawal path.

## 6. Resolver

One resolver contract holds every record type, referenced by `record.resolver`:

- `addr(bytes32 labelhash) → address` for payments and identity.
- `contenthash(bytes32 labelhash) → bytes` for IPFS/IPNS websites (multihash, so the gateway
  can verify content integrity).
- `text(bytes32 labelhash, string key) → string` for `url`, `email`, `avatar`, and future keys.
- `metadata(bytes32 labelhash, string key) → string` for custom records outside the standard
  text keys.

Rules:

- A write requires `registry.isAuthorizedForName(tokenId, msg.sender)`, which is true only
  when the name is live and the caller is the owner or an approved operator. A transfer or an
  expiry removes write access on the next block.
- A read requires the name to be active, so an expired name returns zero and empty values
  before any cleanup runs.
- `clear` is registry-only and deletes the address, the content hash and every tracked text
  and metadata key. The number of keys per name is capped so cleanup stays bounded.

## 7. Web2 gateway

Goal: `https://doctor.arabix.domains` and `https://arabix.domains/n/doctor` serve the
content hash stored on chain, from a browser that knows nothing about Base. Implemented in
`services/gateway`; the full description is [`gateway.md`](gateway.md), the DNS shape is
[`gateway-dns.md`](gateway-dns.md) and the controls are [`gateway-security.md`](gateway-security.md).

Request path:

1. TLS terminates at the proxy with one wildcard certificate for `*.arabix.domains`, or in the
   process when it is configured to terminate TLS itself.
2. The `Host` header selects the name. Only `*.arabix.domains` and the apex are answered;
   anything else is a misdirected request (`421`). `X-Forwarded-Host` is ignored, and
   `trustProxy` is off, so a client-set header cannot choose which name is served.
3. The label is validated with the same rules the registry applies. `xn--` labels are refused
   because this protocol version has no IDN policy.
4. Resolution reads the registry and resolver directly. The chain answers "is this live"; the
   in-process cache only remembers the answer, and its deadline is capped at the name's expiry.
   An expired name is `410 Gone` with a renewal notice. Grace is a renewal window, not a
   serving window.
5. With a content hash, the CID is validated, the content is fetched from an allowlisted IPFS
   gateway, capped, type-filtered, re-hashed where the CID allows it, and served with a strict
   CSP, `X-Content-Type-Options: nosniff`, HSTS and no cookies.
6. With only a `url` text record, the browser is forwarded (`302`) to that URL after validation.
   The gateway does not proxy the page, so user content stays on the user's own origin.
7. Caching: content responses are `max-age=min(content ttl, time left on the name)` and carry an
   `ETag`; a contenthash change changes the key, so it invalidates immediately.

Constraints and risks this design accepts:

- Wildcard TLS needs DNS-01 issuance; public ACME rate limits cap how many certificates can be
  minted per week, so one wildcard is used rather than per-name certificates.
- A gateway is a central point of failure and censorship. It is optional by design: anyone
  can run a compatible gateway, and the on-chain records remain the source of truth.
- Because the gateway renders user content on a shared domain, cookie scoping and CSP are
  security requirements, not polish. User content must never be served from the apex domain
  that also serves the app; the `/n/` path exists for deployments without wildcard DNS and is
  served into a sandboxed opaque origin for that reason.
- The indexer and its PostgreSQL cache are not in the serving path. They cannot answer whether a
  name is live *now*, which is the only question that matters for serving.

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
cannot make a taken name look free. Writes are sent to the registrar, reads to the registry.

## 10. Decision log

| # | Decision | Why | Revisit when |
| --- | --- | --- | --- |
| D1 | Immutable registry, no proxy | no key can rewrite ownership | a migration is unavoidable |
| D2 | ASCII-only labels in v0 | Arabic needs a confusable policy first | Arabic design is approved |
| D3 | 30-day grace, reclaim by anyone | keeps names in circulation | sniping becomes a real problem |
| D4 | Fees in ETH, not a stablecoin | one asset, no oracle in the critical path | pricing volatility hurts users |
| D5 | Own domain + gateway for Web2 | browsers cannot resolve `.arabix` | never (this is inherent) |
| D6 | Postgres cache, chain is truth; the gateway reads the chain directly | fast reads without trusting the cache, and serving needs liveness now, not last-indexed | traffic needs a CDN layer |
| D7 | Resolution stops at expiry, grace only renews | an unpaid name must not keep serving a target | abuse reports say otherwise |
| D8 | Six contracts, one job each | a pricing or custody bug must not reach ownership | one contract can be proven safe |
| D9 | Fees go straight to a separate treasury | the registry and the registrar never custody value | treasury needs streaming payouts |
| D10 | Renewal is owner or approved operator only | an unsolicited renewal is a social-engineering vector | gift renewal is requested and designed |
