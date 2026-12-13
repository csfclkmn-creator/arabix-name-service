# Revenue accounting model

Two revenue streams, two treasuries, one rule: the books are the contracts, not a spreadsheet.

## Streams

| Stream | Source | Asset | Custody | Event |
| --- | --- | --- | --- | --- |
| Registration and renewal, native rail | `ArabixRegistrar.register/renew` | ETH on Base | `ArabixTreasury` | `PaymentCollected(tokenId, payer, fee, refund)` |
| Registration and renewal, token rail | `ArabixRegistrar.registerWithToken/renewWithToken` | USDC on Base | `ArabixTokenTreasury` | `TokenPaymentCollected(tokenId, payer, token, fee)` |
| Marketplace fee | `ArabixMarketplace.buy` | USDC on Base | `ArabixTokenTreasury` | `Sold(tokenId, seller, buyer, token, price, fee, sellerProceeds)` |

Registration revenue is the whole annual fee. Marketplace revenue is only the fee; the rest is the
seller's money and passes straight through.

## Worked examples

All amounts in USDC base units (6 decimals). The proposed schedule is 30 / 15 / 10 / 5 dollars per
year for 3 / 4 / 5 / 6+ character labels.

**One 3-character name for one year, token rail**

| Step | Amount |
| --- | --- |
| Quote (`tokenPriceOf("abc", 1)`) | 30.000000 |
| Treasury accounted after the transaction | +30.000000 |
| Registrar balance | 0 |

**One 6-character name for three years**

| Step | Amount |
| --- | --- |
| Annual price | 5.000000 |
| Total (`5 × 3`) | 15.000000 |

**A sale at 250 USDC with the default 2.5% fee**

| Line | Amount |
| --- | --- |
| Buyer pays | 250.000000 |
| Marketplace fee (2.5%) | 6.250000 |
| Seller receives | 243.750000 |
| Treasury accounted | +6.250000 |
| Marketplace balance after the transaction | 0 |

**Reconciliation for a period**

```
token revenue      = Δ ArabixTokenTreasury.balanceOf(USDC)
native revenue     = Δ ArabixTreasury.balance()            (native rail only)
marketplace fees   = Σ Sold.fee over the period
registration fees  = Σ TokenPaymentCollected.fee + Σ PaymentCollected.fee
invariant          = registration fees + marketplace fees == token revenue + native revenue
```

The invariant holds because both treasuries credit only what they measured, and nothing else can
credit them: deposits are collector-only, and a direct transfer is not credited (`sweep` can move
it out without touching the books).

## Invariants the contracts enforce

1. The registrar and the registry hold no balance at any point.
2. The marketplace holds no NFT and no token after a transaction.
3. A treasury's accounted balance never exceeds the tokens it actually holds.
4. Withdrawals cannot exceed the accounted balance.
5. A refund on the native rail cannot exceed what was sent; the token rail has no refund path
   because it pulls the exact amount.

## What is not revenue

- **Gas.** Paid to the network, never to the protocol.
- **The seller's proceeds.** Pass-through money.
- **Refunds.** The native rail refunds any overpayment in the same transaction, so it never enters
  revenue.
- **Uncredited direct transfers.** Recoverable with `sweep`, but they were never revenue.

## Reporting gaps

- No indexer: the app and this document read events directly from the chain. A period report is a
  log query, not a stored table.
- No price oracle for ETH/USD, so the two rails cannot be summed into one dollar figure without an
  external rate.
- No accounting for a marketplace fee change mid-period beyond the per-listing freeze: the `Sold`
  event carries the fee actually charged, which is the number to sum.
