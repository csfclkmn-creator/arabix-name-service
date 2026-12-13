# Frontend

The registrar app in `apps/web`. It is a Next.js 16 App Router application, Arabic-first and
RTL, that reads the deployed contracts directly and writes only through them.

## Data flow

```
wallet (EIP-1193)  ──writes──▶  ArabixRegistrar / ArabixResolver / ArabixNFT
                                        │
public client (viem) ──reads──▶  ArabixRegistry ◀── ArabixNFT (ownerOf)
                                        │
                                        └──▶ ArabixResolver (records, gated on isActive)
```

Two rules decide every number on screen:

1. **Chain time, not browser time.** Expiry, grace and renewability are computed from the latest
   block's `timestamp`, because `ArabixRegistry` compares against `block.timestamp`. A UI that
   used the local clock would disagree with the contract near a boundary.
2. **Ownership is read, never remembered.** The dashboard starts from events
   (`Registered`, `Reclaimed`, `Transfer`) to find candidates, then keeps only the names whose
   `ownerOf` is the connected address. A transferred name disappears for the seller.

## State machine

`lib/state.ts` mirrors the contract exactly, and its boundaries are unit-tested:

| State | Condition | Registrable | Renewable | Resolvable |
| --- | --- | --- | --- | --- |
| `unregistered` | no NFT | yes | no | no |
| `active` | `now <= expiry` | no | yes | yes |
| `grace` | `expiry < now <= expiry + gracePeriod` | no | yes | no |
| `reclaimable` | beyond grace | yes | no | no |

`projectedExpiry` mirrors `ArabixRegistry.extend`: extend from the stored expiry while it is in
the future, otherwise from `now`. The renewal page shows that computed value before the
transaction, so the user sees the arithmetic the contract will perform.

## Error handling

`lib/errors.ts` maps the contracts' custom errors and the wallet's rejection paths to Arabic
sentences and keeps the raw message in the details line. A rejected signature is presented as a
cancellation, not a failure.

## Transactions

`lib/write.ts` derives the phase from the hash and the receipt rather than tracking it in
parallel state, so the UI cannot show "confirmed" for a reverted transaction. A receipt counts
only when `status === "success"`. Registration then re-reads `ownerOf` and reports ownership
only if the NFT is really owned by the connected wallet.

## Visual system

Dark navy surfaces, emerald accents, IBM Plex Sans Arabic self-hosted from `public/fonts`
(SIL OFL), with a Latin companion so mixed Arabic/Latin lines share one rhythm. No
letter-spacing on Arabic text. Layout uses logical properties so the RTL direction is real, not
mirrored with transforms. Prices and addresses are rendered with `dir="ltr"` isolation so
"0.002 ETH" never reads as "ETH 0.002".

## Testing

- `npm test` — 45 unit tests: name rules (replaying the shared case table the Solidity suite
  asserts), lifecycle boundaries, renewal arithmetic, formatting, error translation and event
  mapping.
- `npm run lint`, `npm run typecheck`, `npm run build` in CI.
- Local visual check: `scripts/dev-chain.mjs` plus `scripts/screenshots.mjs`, which drives the
  built app in Chrome with an injected test wallet and captures 17 states, including grace and
  reclaimable.

There is no end-to-end test against a public network, because nothing is deployed.
