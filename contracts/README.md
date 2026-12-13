# Contracts

Foundry project for the Arabix Name Service registry. Solidity 0.8.24, EVM version cancun
(Base). OpenZeppelin Contracts v5.7.0 for ERC-721 and access control.

## Layout

```
src/ArabixRegistry.sol        ERC-721 registry: register, renew, grace, reclaim, resolver pointer
src/FlatPricing.sol           annual price by label length
src/libraries/NameUtils.sol   normalization + labelhash
src/interfaces/               registry, resolver, pricing, marketplace interfaces
test/                         forge-std tests
script/Deploy.s.sol           Base Sepolia deployment script (not run in this repository)
lib/                          submodules: forge-std, openzeppelin-contracts
```

## Commands

```bash
forge build
forge test
forge fmt --check
```

## What is implemented

- Label normalization (ASCII, 3 to 63 chars, lowercase, no edge hyphens) and `labelhash`.
- ERC-721 registration with per-year pricing, excess refund and 1 to 10 year terms.
- Annual renewal, including during the 30-day grace period.
- Lazy expiry: availability is computed from `expiry + GRACE_PERIOD`, no keeper required.
- Reclaim after grace: burn and reissue to the new registrant, clearing the resolver.
- Resolver pointer with owner or approved-operator authorization.
- Owner-only pricing, treasury and metadata base URI; pull-based treasury sweep.

## What is not implemented

- Arabic-script or other non-ASCII labels (deliberate: see `docs/threat-model.md` T-02).
- Resolver contracts (`IArabixResolver` is an interface only).
- Marketplace (`IArabixMarketplace` is an interface only).
- Reserved names, auctions, commit-reveal registration, subdomains, upgradeability.
- Any deployment. Nothing here is live on Base Sepolia or Base mainnet.

## Licence

MIT. See `LICENSE` at the repository root.
