# Administration and governance

Status: implemented and tested against a local chain. Nothing here is deployed to a public
network. The panel reads a deployment; it never writes to one.

The admin surface answers one question honestly: *who can change what, and how would anyone
know?* Everything below is enforced by a contract or produced by a contract read, and the panel
is a view over that — not a second source of authority.

## 1. The two scopes

| Scope | Held by | Enforced by | Delay |
| --- | --- | --- | --- |
| Policy | the owner of each contract, in production a `TimelockController` whose proposer is a multisig | `onlyOwner` in the contract | the timelock's `minDelay`, before execution |
| Treasury | addresses holding the treasury role in `ArabixRoles` | `onlyOwnerOrTreasurer` in the two treasuries | none; bounded by the balance each treasury holds |

There is deliberately **no operator role**. An earlier draft had one, with immediate power over the
grace window, the minimum label length, both price schedules and the marketplace fee. That is the
wrong trade: those are exactly the changes a timelock exists to slow down, and a delegated key that
can re-price the namespace in one transaction undoes the property the timelock was added for. So
every policy setter is owner-gated, which in production means scheduled, published and delayed.

The treasury scope is separate because money is different from policy: a withdrawal is not
recoverable and it cannot be reviewed before it lands, while a price change is visible to every
user before they pay it. Keeping the two apart means a compromised treasury key cannot change what
the protocol charges, and a compromised policy path cannot move a balance.

The owner keeps every power the treasury role has, and a role never widens what a function does.
Revoking the treasury role takes effect immediately, and repointing a treasury's role set to the
zero address switches delegation off entirely.

### Putting withdrawals behind the timelock too

A deployment that wants every power delayed does two things, and neither needs a contract change:
own both treasuries with the timelock, and never grant the treasury role to an address that is not
the timelock itself. Withdrawals then become ordinary timelocked operations. This is the
recommended production configuration; the immediate treasury role exists so an operator can settle
a payout without waiting a day, and it is a choice, not a default that the code makes for you.

## 2. Every administrative power

`apps/web/lib/admin.ts` holds the same table the panel renders, and `test/admin.test.ts` checks it
stays in step with the contracts' gate names.

| Contract | Function | Holder | Bound the contract enforces | What it changes |
| --- | --- | --- | --- | --- |
| `ArabixRegistry` | `setRegistrar` | owner | address only | who may create, extend and reclaim records |
| `ArabixRegistry` | `setResolverContract` | owner | address only | which resolver is cleared when a lapsed name is reclaimed |
| `ArabixRegistry` | `setGracePeriod` | owner (timelocked) | at most 365 days | how long a lapsed name stays renewable |
| `ArabixRegistry` | `setMinLabelLength` | owner (timelocked) | 3 to 63 characters | shortest label accepted |
| `ArabixPriceOracle` | `setTierPrices`, `setLengthPrice` | owner (timelocked) | any wei amount | native price per year |
| `ArabixUSDPriceOracle` | `setTierPrices`, `setLengthPrice` | owner (timelocked) | any amount in token base units | USDC price per year |
| `ArabixMarketplace` | `setFeeBps` | owner (timelocked) | at most 1000 bps, and never raises a frozen listing fee | marketplace fee on new listings |
| `ArabixTreasury` | `setRoles` | owner | address only | whether the treasury role is honoured at all |
| `ArabixTreasury` | `withdraw`, `withdrawAll` | treasurer | at most the balance held | moves native fees out |
| `ArabixTokenTreasury` | `withdrawToken` | treasurer | at most the accounted balance per token | moves token fees out |
| `ArabixTokenTreasury` | `sweep` | treasurer | only the balance above the accounting | recovers uncredited transfers |
| `ArabixTokenTreasury` | `setRoles` | owner | address only | whether the treasury role is honoured at all |
| `ArabixTokenTreasury` | `setTokenAllowed`, `setCollector` | owner | address and flag | which tokens are accepted, who may deposit |
| `ArabixRegistrar` | `setTokenRail`, `setTreasury`, `setPriceOracle` | owner | addresses | where fees go, which oracle quotes |
| `ArabixNFT` | `setRegistry` | owner | address | who may mint and burn name tokens |
| `ArabixRoles` | `grantTreasurer`, `revokeTreasurer` | owner | at most 32 holders | who may withdraw fees |

## 3. What no key can do

These are the properties a reviewer should check first, and each one has a test in
`contracts/test/ArabixGovernance.t.sol`:

- **No seizure.** No function transfers a name out of its owner's wallet, and none lets an
  administrator choose a new owner. The NFT mints and burns only on the registry's instruction,
  and the registry burns only when it reissues a name already past expiry plus the grace period —
  which happens inside a paid re-registration, not as a standalone administrative act.
- **No hidden override.** There is no pause, no upgrade proxy and no recovery entry point in any
  Arabix contract. `testTheTimelockCannotBurnOrMoveAName` and `testTheRegistryCannotReissueALiveName`
  hold the line: even the owner of the NFT and the registry cannot move a live name.
- **No off-chain authority.** The panel is read-only. The server holds no key and exposes no
  administrative action, so there is no out-of-band power that would need auditing.
- **No silent escalation.** A treasury holder cannot grant itself anything; role membership is
  owner-only, and the owner is the timelock. No delegated role reaches a policy setter, so no
  delegated key can change a price, a fee, the grace window or the minimum label length.

## 4. Multisig and timelock

Production shape, and the shape the tests deploy:

```
2-of-3 multisig ──proposes──▶ TimelockController (minDelay) ──executes──▶ protocol contracts
                                        │
                                        └── owns ArabixRoles and every contract below it
```

- The multisig is only a proposer. It cannot execute anything itself, and it cannot change the
  timelock's roles: the timelock administers itself.
- `executors` is `address(0)`, meaning anyone may execute a ready operation. That is deliberate:
  execution is not a privilege, and a proposal that has served its delay should not be able to
  stall because one address went offline.
- Every scheduled operation is visible on chain from the moment it is scheduled
  (`CallScheduled`), with the exact target, calldata and ready time. The panel lists them all.
- `MockMultisig` in `contracts/test/mocks/` is a test fixture, not a wallet. A real deployment
  points the timelock's proposer at a Safe; the contracts only ever see an address.

## 5. Audit trail

The audit trail is the chain, and it is complete for every power in the table above:

| Event | Emitted by |
| --- | --- |
| `OperatorGranted`, `OperatorRevoked`, `TreasurerGranted`, `TreasurerRevoked` | `ArabixRoles` |
| `RolesChanged` | every contract that honours a role |
| `RegistrarChanged`, `ResolverContractChanged`, `GracePeriodChanged`, `MinLabelLengthChanged` | `ArabixRegistry` |
| `TierPricesUpdated`, `LengthPriceUpdated` | both oracles |
| `FeeUpdated` | `ArabixMarketplace` |
| `Withdrawn`, `TokenWithdrawn`, `Swept`, `TokenAllowedChanged`, `CollectorChanged` | the treasuries |
| `CallScheduled`, `CallExecuted`, `Cancelled`, `MinDelayChange` | the timelock |

There is deliberately no second, off-chain audit log, because there is no off-chain
administrative action to record. Claiming an off-chain trail would imply a power that does not
exist.

## 6. The panel

| Route | What it shows |
| --- | --- |
| `/admin` | registered / active / grace / reclaimable counts, renewal statistics, revenue by rail, treasury balances, marketplace activity, contract event monitor, protected diagnostics |
| `/admin/names` | one name, answered entirely by contract reads, plus its indexed history |
| `/admin/access` | role holders, timelock delay, multisig shape, every scheduled operation with its state, the powers table, the limits, and what the audit trail does and does not cover |

Access: the panel opens for an address that holds the treasury role or a share in the multisig
that proposes to the timelock. Everyone else gets a refusal that names the
check that was run. All the underlying numbers are public chain data; the gate is about who is
being shown an operations view, not about hiding the chain.

### Indexed versus confirmed

Every card carries a label, and the distinction is the point:

- **Confirmed** — asked of the contract at a block: `balance()`, `record()`, `ownerOf()`,
  `rolesOf()`, `getMinDelay()`, `listingOf()`, `isListingLive()`, `heldBalance()`.
- **Indexed** — derived from contract logs, with the block range it was scanned from and the
  number of confirmations behind it: name counts, renewal statistics, revenue, marketplace
  volume, the event monitor.

The expired total is the one count worth naming precisely: it is *past expiry*, which is in grace
plus reclaimable, and the two buckets are shown beside it. The registry's own `expired()` is
narrower — past expiry *and* past grace — and the card that shows that bucket says so.

Counts cannot be confirmed by a single call — the NFT is not enumerable and the registry keeps no
counter — so they are indexed by construction, and the panel says so. To keep the indexed numbers
honest, `/admin` also re-reads a sample of names directly (`record`, `labelOf`, `ownerOf`) and
shows the mismatch count. That is a real integrity check of the log-derived view, not a claim that
the view is a contract read.

Revenue is summed from the registrar's payment events, never from the `paid` field of `Registered`
or `Renewed`: that field carries whichever unit the payer used (wei or token base units) with
nothing in the event saying which. Adding them would add dollars to ether.

## 7. The protected diagnostics endpoint

`POST /api/admin/health` is the one piece of non-public data in the app: RPC latency, the RPC's
finality depth, process uptime, indexer configuration.

1. The caller signs a fixed four-line message containing their address, a timestamp and a nonce.
2. The server verifies the signature, rejects a timestamp outside a five-minute window and a
   nonce it has already spent, then asks the chain whether that address holds a role.
3. Only then does it read and return the diagnostics.

No key is stored on the server, no session secret is minted, and the endpoint performs no action.
Known limits, stated rather than hidden: the nonce set is process-local, so a multi-instance
deployment needs shared storage; the endpoint reports the indexer as *configured but unprobed*
rather than pretending to have checked it.

## 8. Running it locally

```bash
cd contracts && forge build
cd ../apps/web && node scripts/dev-chain.mjs --write-env   # deploys the governance stack too
npm run build && npx next start -p 3100
node scripts/e2e-admin.mjs --base http://127.0.0.1:3100 --out /downloads/shots-admin
```

The local chain deploys a 2-of-3 `MockMultisig`, a timelock with an hour's delay, and an
`ArabixRoles` owned by that timelock. All wiring travels through `schedule` → delay → `execute`,
which is why the seed script jumps chain time once. It grants the treasury role to one account
and leaves one proposal pending so the panel has a real scheduled
change to display.

## 9. Not implemented

- No governance UI that schedules or signs: proposing is a multisig action, and building that
  transaction in the browser would put a signing flow in a read-only panel.
- No per-role time limits or spending caps beyond the balances the contracts already enforce.
- No alerting or paging on administrative events; the event monitor is a screen, not a watcher.
- No multi-instance nonce store for the diagnostics endpoint (see above).
