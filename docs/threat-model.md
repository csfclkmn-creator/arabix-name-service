# Threat model (defensive)

This document is written from the defender's side: what can go wrong, what the repository
does about it today, and what remains open. It contains no exploitation instructions.

## 1. Assets

| Asset | Why it matters | Where it lives |
| --- | --- | --- |
| Name ownership | a name is the user's identity and payment address | registry contract |
| Name continuity | a lapsed name can be taken by someone else | registry expiry rules |
| Resolver records | a wrong address sends money to the wrong place | resolver contracts |
| Registration fees | user funds in flight and accrued balance | registry contract, treasury |
| Admin keys | pricing, treasury, metadata base URI | owner address (should be a multisig) |
| Frontend integrity | a tampered app drains wallets | apps/web, DNS, hosting |
| Gateway integrity | a tampered gateway serves attacker content under a trusted domain | services/gateway |

## 2. Actors

- Name owner (honest user, may be careless with approvals).
- Name squatter (registers many names, renews only valuable ones).
- Attacker (front-runs registrations, spoofs lookalike names, phishes approvals).
- Compromised admin key holder (insider or stolen key).
- Passive infrastructure attacker (DNS, TLS, hosting, CDN, IPFS gateway).
- Accidental operator (deploy script pointed at the wrong network).

## 3. Trust boundaries

1. Wallet to registry: every state change is a user-signed transaction.
2. Registry to resolver: the resolver must re-check ownership at write time.
3. Chain to indexer: the indexer is untrusted input for the API; the chain is truth.
4. Indexer to app: cached data may be stale or reorged. The gateway is not on this path; it
   reads the chain per request.
5. Gateway to user content: user content is untrusted HTML served from a shared domain.
6. Gateway to the network: the only outbound destinations are the configured RPC and the
   configured IPFS gateways, never a URL taken from a request.
6. Build to deployment: a leaked key or a wrong `--rpc-url` is an unrecoverable mistake.

## 4. Threats and mitigations

| ID | Threat | Impact | Mitigation today | Residual risk | Verified by |
| --- | --- | --- | --- | --- | --- |
| T-01 | Registration front-running: a pending `register` is copied with a higher fee | user loses the name and pays gas twice | none (no commit-reveal) | high for premium names | not implemented |
| T-02 | Homograph spoofing: lookalike characters from another script | phishing, payments to the wrong address | non-ASCII rejected; ASCII-only label set | Arabic names not supported yet | `testNormalizeRejectsNonAscii` |
| T-03 | Bidi or RTL override characters reverse a displayed name | visual impersonation | every non-ASCII byte is rejected, so control characters cannot enter a label | returns with Arabic support | `testNormalizeRejectsNonAscii` |
| T-04 | Expiry sniping: a bot registers a lapsed name in the block after grace | user loses a name they meant to keep | 30-day grace; renewal during grace restarts from now | still possible; users must renew | `testRenewDuringGraceRestartsFromNow`, `testNameBecomesAvailableAfterGrace` |
| T-05 | Reclaim leaves a stale resolver pointing at attacker-controlled records | payments to a stale address | reclaim clears the resolver pointer and every resolver entry before re-minting; detaching the canonical resolver also clears it | none observed | `testReclaimClearsPreviousOwnerRecords`, `testDetachingTheResolverClearsItsRecords` |
| T-06 | Blanket-approval phishing: a marketplace clone asks for approval and takes every name | total loss of names | standard ERC-721 approvals only, no custom hooks | user education only | design review |
| T-07 | Seller keeps resolver write access after transferring a name | buyer's records changed by seller | the resolver asks the registry for live ownership on every write | none | `testTransferRemovesPreviousOwnerWriteAccess` |
| T-08 | Admin key compromise: treasury redirected and fees swept | loss of accrued fees | `Ownable2Step` on every contract; no admin mint, burn or transfer; fees sit in a separate treasury with owner-gated, reentrancy-guarded withdrawal | a treasury owner key can still move the balance; production must use a multisig or timelock | `testUnauthorizedWithdrawalReverts`, `testAdminSettersAreOwnerOnly` |
| T-09 | Metadata `baseURI` pointed at hostile content | misleading token images | owner-only setter, documented as a centralization risk | medium; pin the URI in production | `testTokenUriUsesBaseUri` |
| T-10 | Reentrancy through the ETH refund or a treasury call | double spend of fees | `nonReentrant` on register, renew and withdraw; state committed before any value leaves; refund last | low | `testRefundRecipientCannotReenterRegistration`, `testTreasuryWithdrawalRecipientCannotReenter`, `testCompromisedTreasuryCannotReenterRegistration` |
| T-11 | Price changes between quote and transaction | user overpays | excess refunded in the same transaction | low | `testRegisterRefundsExcess` |
| T-12 | Underpayment from a rounded frontend value | transaction reverts, user pays gas | explicit `Underpaid(required, sent)` error | low | `testRegisterRejectsUnderpayment` |
| T-13 | Indexer serves a reorged block; the app shows the wrong owner | wrong address shown as the name's target | confirmations plus `block_hash` rollback design for the app; the gateway reads current chain state per request and has no log to reorg | medium for the app until implemented | schema and roadmap, `docs/gateway.md` |
| T-14 | XSS in user content served on the gateway's shared domain | session theft, phishing under a trusted name | per-name subdomain with `script-src 'self'` and `frame-ancestors 'none'`; the apex `/n/` path is served into a sandboxed opaque origin; the gateway sets no cookie; `nosniff` on every response | medium: a name subdomain still shares a cookie domain if the app ever sets `Domain=.arabix.com` | `services/gateway/test/unit/server.test.ts`, `docs/gateway-security.md` |
| T-15 | Gateway DNS or TLS compromise | attacker serves arbitrary content for every name | registrar lock, DNSSEC where available, CAA records, certificate monitoring | infrastructure-level, inherent | operations runbook (phase 4) |
| T-16 | IPFS content unpinned or altered at the gateway | name points at dead or altered content | contenthash is content-addressed; a raw-block CID is re-hashed and must match, and a directory CID is reported `unverifiable` rather than claimed as verified | a path gateway is trusted for directory CIDs; availability risk remains | `services/gateway/test/unit/ipfs.test.ts`, `docs/gateway-security.md` |
| T-17 | Spam registrations and gas griefing with maximum-length labels | cost and chain bloat | 3 to 63 byte limit, price per year | low | `testNormalizeRejectsTooLong` |
| T-18 | Phishing content hosted on a `.arabix` name | reputational and legal exposure | abuse policy and takedown path required before public launch; the gateway forwards to public https targets only and never proxies them, so a hostile site stays on its own origin | open product decision | roadmap phase 5 |
| T-19 | Trademark and ICANN confusion (".arabix is a TLD") | legal exposure, user deception | explicit "not an ICANN TLD" statement in README, architecture and UI copy | open legal review | README, architecture section 1 |
| T-20 | Dependency or submodule compromise | malicious code in the build | submodules pinned to commits, lockfile committed, CI builds from pins | medium | `.gitmodules`, `package-lock.json` |
| T-21 | Lookalike frontend domain | wallet drainer | one published domain, no wallet prompts from other origins, warnings in the UI | user education | roadmap phase 3 |
| T-22 | Deploy script pointed at mainnet by accident | real funds spent, irreversible deployment | script requires explicit env vars, documented as testnet-only, no mainnet RPC in `.env.example` | medium | `contracts/script/Deploy.s.sol` |
| T-23 | Key material committed or logged | total compromise | `.env` ignored, no secrets in code, `.env.example` holds names only | low | `.gitignore` |
| T-24 | Integer overflow in expiry arithmetic | names never expire, or expire instantly | `uint64` expiry, max 10 years per call, checked math in solc 0.8 | none known | `testRegisterMultiYearPrice` |
| T-25 | A stale approval lets a previous holder act on a reclaimed name | the new owner's records changed by the old owner | burn clears the per-token approval, and operator approvals are scoped to an account, so neither reaches the new owner | none | `testReclaimClearsStalePerTokenApproval`, `testOperatorApprovalDoesNotCarryToNewOwnerAfterReclaim` |
| T-26 | An expired name keeps resolving to the previous owner's target | a lapsed name serves stale content or receives payments | every resolver read is gated on `isActive`, which is false from one second after expiry | none | `testExpiredNameResolvesToNothingAndRejectsWrites`, `testGracePeriodDoesNotKeepResolutionAlive` |

## 5. Out of scope for this phase

- MEV and private-mempool strategy (the T-01 mitigation) needs a design decision, not a patch.
- Formal verification of the registry.
- Economic analysis of the pricing curve.
- Legal review of the namespace, trademarks and ICANN language.
- Hardware key management and multisig policy.

## 6. Detection and response

| Signal | What it suggests | Response |
| --- | --- | --- |
| Burst of `Reclaimed` events for previously valuable names | sniping campaign | publish expiry reminders, review the grace period |
| `ResolverChanged` right after a transfer | seller tampering or confusion | resolver must re-check ownership, alert the buyer |
| `setTreasury` or `setPricing` from an unexpected key | admin compromise | repoint pricing, rotate owner, publish an incident note |
| Gateway 5xx spike on one label | targeted content or IPFS failure | per-label circuit breaker |
| Indexer lag above threshold | stale availability shown to users | frontend reads the registry directly for availability |

## 7. Security requirements before any public launch

1. Arabic normalization and a confusable policy specified, reviewed and tested.
2. Resolver contracts re-check ownership on every write.
3. External audit of registry, pricing and resolver.
4. Multisig owner with published signers; treasury separate from owner.
5. Abuse and takedown process published.
6. Mainnet deployment authorization recorded in the repository.
