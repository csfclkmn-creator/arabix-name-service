# Annual pricing and payments

Two payment rails share one lifecycle writer. The registry accepts writes from a single registrar
address, so the registrar grew a second entry point rather than a second contract.

| Rail | Entry points | Price source | Custody |
| --- | --- | --- | --- |
| Native currency (ETH on Base) | `register`, `renew` | `ArabixPriceOracle` (wei per year, 3 tiers) | `ArabixTreasury` |
| ERC-20 (USDC on Base) | `registerWithToken`, `renewWithToken` | `ArabixUSDPriceOracle` (token base units per year, 4 tiers) | `ArabixTokenTreasury` |

The native-currency rail is **unchanged**: same functions, same signatures, same events, same
refund path, same treasury. Nothing in this change alters what an existing ETH integration sees.
The USD schedule is the model the product prices in; the ETH schedule remains as the legacy rail
for deployments that already quote in ETH.

## The proposed annual schedule

| Label length | Price per year |
| --- | --- |
| 3 characters | 30 USD |
| 4 characters | 15 USD |
| 5 characters | 10 USD |
| 6 or more | 5 USD |

These are proposed test prices, and they are configuration, not constants:

- `ArabixUSDPriceOracle.setTierPrices(p3, p4, p5, p6plus)` replaces all four tiers.
- `ArabixUSDPriceOracle.setLengthPrice(length, pricePerYear)` overrides one exact length, and
  `setLengthPrice(length, 0)` clears the override back to the tier.

The oracle is a quote source only. It holds no funds, so a compromised owner key can mis-price a
registration but cannot take custody of anything.

## Token scale and decimals

USDC is a 6-decimal token: one dollar is `1_000_000` base units. The whole rail treats the scale as
configuration rather than an assumption:

- `ArabixUSDPriceOracle` is constructed with `decimals` and exposes it. `price("abc", 1)` returns
  `30_000000`, and `price("abcdef", 1)` returns `5_000000`.
- The registrar passes that number through untouched: `tokenPriceOf(label, years)` returns the
  token address and the amount in base units.
- The app reads `decimals()` from the token contract itself and formats every amount with it, so a
  6-decimal token reads "30 USDC", never "30000000 USDC" or "30 wei".

Sources verified on 2026-12-13:

- USDC contract addresses (Circle docs, mainnet and testnet tables):
  <https://developers.circle.com/stablecoins/usdc-contract-addresses>
  - Base mainnet: `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`
  - Base Sepolia: `0x036CbD53842c5426634e7929541eC2318f3dCF7e`
- USDC on Base (Circle): <https://www.circle.com/multi-chain-usdc/base>
- Six decimals: Circle's USDC reference specification states native USDC uses 6 decimal places
  (<https://developers.circle.com/xreserve/concepts/usdc-backed-stablecoin-specification>), and the
  Permit2 allowance guide states "The USDC token has 6 decimals"
  (<https://developers.circle.com/cpn/guides/transactions/grant-usdc-allowance-to-permit2>).

Nothing in this repository hardcodes an address. `ARABIX_PAYMENT_TOKEN` supplies it at deployment,
and the local chain uses `contracts/test/mocks/MockUSDC.sol`, a 6-decimal fixture with no value.

## Payment flow

1. **Quote.** `registrar.tokenPriceOf(label, years)` returns `(token, amount)`. The UI shows that
   exact amount, not a locally computed price.
2. **Explicit allowance.** The payer calls `approve(tokenTreasury, amount)` on the token. The
   approval is for the quoted amount, not an unlimited one. The registrar refuses to proceed when
   the allowance is short: `InsufficientAllowance(required, available)`.
3. **Atomic payment and registration.** `registerWithToken(label, owner, resolver, years, maxAmount)`
   writes the name through the registry and then asks the treasury to pull the exact amount from
   the payer. Both happen in one transaction: a failure in either reverts both, so a name is never
   created without payment and a payment is never taken without the name.
4. **No double charge.** The treasury pulls once, for the quoted amount. A second identical
   registration reverts with `NameUnavailable` and takes nothing. The UI also locks the button
   while a write is in flight and stops offering it once the NFT says the name is owned.

`maxAmount` is the payer's ceiling: a quote that moved above what they saw reverts with
`AmountExceedsMax(required, max)` before anything is written or pulled. On renewal the
authorization check runs before the payment check, so a wallet that is not the owner gets
`NotAuthorizedToRenew` rather than a payment error.

## Treasury accounting

`ArabixTokenTreasury` keeps a per-token accounted balance and three rules:

1. **Collectors only.** Only addresses the owner registered (the registrar and the marketplace) can
   deposit. An arbitrary caller cannot move a third party's tokens in or inflate the books.
2. **Measured, not declared.** Every deposit records the token's balance before and after the
   transfer and credits the difference. A token that keeps a cut in transit reverts with
   `TransferMismatch(declared, received)` instead of crediting money that never arrived.
3. **Bounded withdrawals.** `withdrawToken` is owner-only and cannot exceed the accounted balance.
   `sweep` moves only the excess above the accounted balance, so a direct transfer that was never
   credited can be recovered without ever touching fees the books own.

The registrar and the registry hold no token balance at any point, mirroring the ETH rail's
"no funds held between transactions" rule.

## What is not done

- No deployment. Nothing in this repository has run against a public network.
- No on-chain oracle for the USD price of ETH: the two rails quote independently, and the ETH rail
  does not track the dollar schedule.
- No permit-style approval (EIP-2612) path: the flow is `approve` then pay, two signatures.
- No fee-on-transfer or rebasing token support, by design: the treasury refuses them.
