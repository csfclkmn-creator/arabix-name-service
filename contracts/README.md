# Contracts

Foundry project for the Arabix Name Service. Solidity 0.8.24, EVM version cancun (Base).
OpenZeppelin Contracts v5.7.0 for ERC-721 and access control.

## Layout

```
src/ArabixNFT.sol             ERC-721 ownership; registry-gated mint and burn
src/ArabixRegistry.sol        expiry, grace, resolver pointer, authorization answers
src/ArabixRegistrar.sol       quote, payment, refund; the only writer the registry accepts
src/ArabixPriceOracle.sol     per-year price by label length, with per-length overrides
src/ArabixTreasury.sol        fee custody and owner-gated withdrawal
src/ArabixResolver.sol        address, contenthash, text and metadata records
src/FlatPricing.sol           alternative static pricing policy (unchanged skeleton contract)
src/libraries/NameUtils.sol   normalization + labelhash
src/interfaces/               registry, registrar, NFT, resolver, pricing, treasury, marketplace
test/                         forge-std suites, shared base, invariant handler
script/Deploy.s.sol           Base Sepolia deployment and wiring (not run in this repository)
lib/                          submodules: forge-std, openzeppelin-contracts
```

## Commands

```bash
forge build
forge test
forge fmt --check
```

## Contract roles

- **ArabixNFT** owns the name. Only the registry mints or burns. Transfers are plain ERC-721,
  which is what clears the per-token approval on transfer and on burn.
- **ArabixRegistry** is the lifecycle authority: it stores `{resolver, expiry}` per tokenId,
  answers availability, activity and authorization questions, and creates or extends records
  only for the registrar.
- **ArabixRegistrar** is the user entry point. It normalizes once, prices the canonical form,
  checks payment, calls the registry, forwards the fee to the treasury and refunds the excess.
  Both entry points are `nonReentrant`.
- **ArabixPriceOracle** quotes wei per year. It never moves funds. The owner can set three
  tier prices and per-length overrides.
- **ArabixTreasury** holds fees. Deposits are open; withdrawals are owner-gated,
  reentrancy-guarded and reject zero amounts, zero addresses and overdrafts.
- **ArabixResolver** stores records and asks the registry on every write whether the caller
  controls a live name. Reads return zero or empty for an expired name.

## Lifecycle rules as implemented

- Registration: `MIN_TERM_YEARS = 1`, `MAX_TERM_YEARS = 10`, `expiry = now + years × 365 days`.
- Grace: 30 days by default, owner-configurable up to 365 days.
- Renewal: owner or approved operator only, while active or in grace. Extends the stored
  expiry when it is in the future; restarts from `now` during grace.
- Resolution: allowed only while `block.timestamp <= expiry`. Grace renews, it does not resolve.
- Reclaim after grace: burn, clear resolver records, re-mint with a fresh expiry.
- Registry and registrar hold no balance at any point.

## What is not implemented

- Arabic-script or other non-ASCII labels (deliberate: see `docs/threat-model.md` T-02).
- Marketplace (`IArabixMarketplace` is an interface only).
- Reserved names, auctions, commit-reveal registration, subdomains, upgradeability.
- Any deployment. Nothing here is live on Base Sepolia or Base mainnet.

## Licence

MIT. See `LICENSE` at the repository root.
