# Marketplace

`ArabixMarketplace` sells .arabix names for an ERC-20 the treasury accepts (USDC on Base). It is
non-custodial: it never holds the name, and it holds the buyer's payment only inside the sale
transaction.

## Model

- A **listing** is a statement of intent plus an ERC-721 approval, not a transfer. The seller keeps
  the NFT, keeps resolving the name, and can cancel at any time.
- The **buyer pays the listed price exactly**. The marketplace pulls it once, pays the seller the
  price minus the fee, and pushes the fee into the token treasury through the same accounted
  deposit path as registration fees.
- The **registry is the liveness authority**. A name that has expired cannot be listed and cannot
  settle, because `buy` asks `registry.isActive(tokenId)` rather than trusting the listing.

## Listing lifecycle

```
list ──► live ──► sold
  │        │
  │        ├──► delist (seller)
  │        ├──► listing deadline passed  ──► prune (anyone)
  │        ├──► name expired             ──► prune (anyone)
  │        └──► ownership moved away     ──► prune (anyone)
  └──► updateListing (seller: price, deadline)
```

`isListingLive(tokenId)` answers the same question `buy` answers: listed, name active, before the
deadline, seller still the owner, approval still in place, token still accepted. The UI shows that
answer instead of a guess, so a stale row is visibly stale before anyone clicks.

## Guards

| Risk | Guard |
| --- | --- |
| Unauthorized listing | `list` requires `nft.ownerOf(tokenId) == msg.sender` |
| Listing a dead name | `registry.isActive(tokenId)` at list time and again at sale time |
| Listing that outlives the name | `expiresAt` is capped at the registry's expiry (`ListingOutlivesName`) |
| Unsellable listing | the marketplace must hold the ERC-721 approval at list time (`MarketplaceNotApproved`) |
| Double sale | the listing is deleted before anything moves, so a second `buy` finds nothing; the NFT transfer also clears the approval |
| Ownership changed behind the listing | `buy` re-reads `ownerOf` (`SellerNoLongerOwner`) |
| Approval revoked | `buy` re-reads the approval (`MarketplaceNotApproved`) |
| Price changed after page load | the buyer passes `maxPrice` (`PriceAboveMax`) |
| Reentrancy | `nonReentrant` on every entry point, effects before interactions, plain `transferFrom` (no receiver callback between sale and payment) |
| Fee surprise | the fee in basis points is frozen at list time and can only go down, never up |
| Fee-on-transfer token | the marketplace measures what arrived (`TransferMismatch`) before paying anyone |
| Token no longer accepted | `treasury.isTokenAllowed` at list and at sale |
| Stale listings | `prune` lets anyone clear a listing that can no longer settle |

The sale order is: delete the listing, move the NFT, pull the payment, pay the seller, deposit the
fee. A failure anywhere reverts all of it, so a buyer never pays for a name they did not get and a
seller never loses a name they were not paid for.

## Fees

- Default 2.5% (`DEFAULT_FEE_BPS = 250`), ceiling 10% (`MAX_FEE_BPS = 1_000`).
- `setFeeBps` is owner-only and bounded by the ceiling.
- The fee charged on a sale is `min(fee frozen at list time, current fee)`: a raise never applies to
  an existing listing, a cut applies immediately.
- Fees land in `ArabixTokenTreasury` and are accounted per token, exactly like registration fees.

## Royalties

**No automatic royalty is assumed or paid.** ERC-721 has no royalty hook, and ERC-2981 is an
informational signal that a plain `transferFrom` does not honour. This marketplace therefore:

- pays the seller the price minus the marketplace fee, and nothing else;
- does not call `royaltyInfo` and does not infer a royalty from any interface;
- documents that an ordinary ERC-721 transfer of a .arabix name carries no royalty.

If a royalty policy is ever wanted, it needs an explicit decision and its own contract change: a
capped, owner-configured split disclosed on the listing before the buyer signs, with the recipient
recorded per name. Silently reading an unenforced signal is not that.

## Listing history

History is the contract's events, not a database: `Listed`, `ListingUpdated`, `Delisted`,
`ListingPruned`, `Sold`, plus `FeeUpdated`. The app reads them straight from the chain, so the
history is what the contracts actually emitted. There is no indexer in this repository.

## Frontend

- `/marketplace` lists every confirmed listing, with price, seller, deadline and liveness; the
  owner can list a name (approve, then list), change nothing else, or cancel; anyone else can buy.
- `/domain?name=…` shows the live listing for that name, the seller's share after the fee, and a
  link into the marketplace.
- A purchase is two signatures only when the allowance is short: `approve` for the exact price,
  then `buy`. When the allowance already covers it, the approval step is skipped.

## Not done

- No deployment, no public network, no real funds.
- No offers, auctions, bundles or partial payments.
- No escrow: a sale depends on the seller's approval still being in place, which is why `buy`
  checks it and reports a clear error instead of half-settling.
- No cross-chain or fiat settlement.
