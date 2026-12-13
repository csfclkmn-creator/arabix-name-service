# Base Sepolia deployment

Status: **prepared and rehearsed locally. Nothing in this repository has been broadcast to a
public network.** No Base Sepolia addresses are recorded here because none exist yet; the tables
below are filled in by the operator who runs the steps.

This document covers Base Sepolia only. Base mainnet is out of scope for this phase: the deploy
script has no mainnet RPC, the environment template has no mainnet values, and the mainnet gate in
[`roadmap.md`](roadmap.md) has not been met.

## 1. What gets deployed

Nine contracts, in this order. Every constructor takes an owner; `ARABIX_OWNER` must be the
deploying account for the initial wiring, because the wiring calls are `onlyOwner`.

| Contract | Constructor arguments | Purpose |
| --- | --- | --- |
| `ArabixRoles` | owner | the treasury role record; no funds, no callbacks |
| `ArabixNFT` | owner | ERC-721 ownership, tokenId = labelhash |
| `ArabixRegistry` | `IArabixNFT`, owner | lifecycle authority: expiry, grace, resolver pointer |
| `ArabixPriceOracle` | price3, price4, price5plus (wei/year), owner | native-currency quotes |
| `ArabixTreasury` | owner | native fee custody |
| `ArabixRegistrar` | registry, price oracle, treasury, owner | registration and renewal |
| `ArabixUSDPriceOracle` | four USD tiers, decimals, owner | USDC quotes in token base units |
| `ArabixTokenTreasury` | owner | ERC-20 fee custody and per-token accounting |
| `ArabixMarketplace` | NFT, registry, token treasury, owner | non-custodial name sales |

Wiring performed by the script, in this order: `nft.setRegistry`, `registry.setRegistrar`,
`registrar.setTokenRail`, `tokenTreasury.setTokenAllowed(paymentToken)`,
`tokenTreasury.setCollector(registrar)`, `tokenTreasury.setCollector(marketplace)`,
`marketplace.setFeeBps`, `treasury.setRoles(roles)`, `tokenTreasury.setRoles(roles)`.

`ArabixResolver` is deployed separately by the operator (it is not part of `Deploy.s.sol`), and
then set with `registry.setResolverContract(resolver)`. Deploy it before the first registration so
reclaims always have a resolver to clear.

## 2. Prerequisites

- Foundry (`forge`, `cast`), version 1.x. CI pins the toolchain through
  `foundry-rs/foundry-toolchain@v1`.
- Node.js 22 and npm 10 for the app, gateway and indexer.
- PostgreSQL 15+ for the indexer.
- A Base Sepolia RPC endpoint (`https://sepolia.base.org` is the public one; a provider endpoint is
  better for the indexer's polling).
- A funded **testnet-only** deployer key. Testnet ETH has no value; it is still a key, so keep it
  in the environment, never in a file that is committed.
- A Basescan API key for source verification (`BASESCAN_API_KEY`), and the Etherscan V2 endpoint
  for Base: `https://api.etherscan.io/v2/api?chainid=84532`.
- A multisig for governance. A Safe on Base Sepolia is the expected shape; the scripts only need
  its address.

USDC on Base Sepolia is Circle's `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals), per
[`pricing-and-payments.md`](pricing-and-payments.md), which records where that was verified.
Confirm it on Basescan before using it: a wrong token address is the one mistake the contracts
cannot catch.

## 3. Environment

Copy `.env.example` to `.env` and fill the deployment block. The variables the scripts read:

```
DEPLOYER_PRIVATE_KEY=        # testnet only, never committed
ARABIX_OWNER=                # the deploying account for the first run
ARABIX_PAYMENT_TOKEN=0x036CbD53842c5426634e7929541eC2318f3dCF7e
ARABIX_PAYMENT_TOKEN_DECIMALS=6
ARABIX_PRICE_3_CHARS=50000000000000000
ARABIX_PRICE_4_CHARS=10000000000000000
ARABIX_PRICE_5_PLUS_CHARS=2000000000000000
ARABIX_USD_PRICE_3_CHARS=30000000
ARABIX_USD_PRICE_4_CHARS=15000000
ARABIX_USD_PRICE_5_CHARS=10000000
ARABIX_USD_PRICE_6_PLUS_CHARS=5000000
ARABIX_MARKETPLACE_FEE_BPS=250
```

`ARABIX_PAYMENT_TOKEN_DECIMALS` must match the token. The verification script asserts it, because a
mismatch does not revert: it simply prices a name at 1e12 times the intended amount in the wrong
direction.

## 4. Deploy the contracts

```bash
cd contracts
forge build
forge script script/Deploy.s.sol \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" \
  --broadcast \
  --verify \
  --etherscan-api-key "$BASESCAN_API_KEY" \
  --verifier-url "https://api.etherscan.io/v2/api?chainid=84532"
```

The script writes `broadcast/Deploy.s.sol/84532/run-latest.json`, which is the record of what was
deployed. Keep it: it holds the addresses and the constructor arguments, and it is what the
verification steps below read.

The script refuses to run on any chain other than the one you declare. It reads
`block.chainid` from the node it is connected to and compares it with `ARABIX_EXPECTED_CHAIN_ID`
(84532 by default); Base mainnet (8453) and Ethereum mainnet (1) are rejected even if the
environment asks for them, so a copied `.env` or a wrong RPC cannot turn a testnet run into a
mainnet one. Proven in `contracts/test/ChainGuard.t.sol`.

Rehearsal without broadcasting (this is what has actually been run in this repository):

```bash
anvil &
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545
```

On a local chain, deploy `contracts/test/mocks/MockUSDC.sol` first and pass its address as
`ARABIX_PAYMENT_TOKEN`. The mock is a 6-decimal fixture with no value and must never be deployed to
a public network.

## 4b. Deploy the resolver

The resolver is not part of `Deploy.s.sol`: it is the one contract a deployment may replace on its
own. Deploy it before the first registration, so a reclaim always has a resolver to clear.

```bash
export ARABIX_REGISTRY=...
forge script script/DeployResolver.s.sol \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --broadcast --verify \
  --etherscan-api-key "$BASESCAN_API_KEY" \
  --verifier-url "https://api.etherscan.io/v2/api?chainid=84532"
```

It deploys `ArabixResolver(registry, ARABIX_OWNER)` and calls `registry.setResolverContract`, which
is owner-gated, so it has to run before the governance handover.

## 4c. Smoke test on the live chain

`script/SmokeTest.s.sol` sends real (testnet) transactions and asserts the result of each one:
register on the native rail, NFT owner, stored expiry, treasury balance moved by exactly the quote,
resolver record written and read back, NFT transferred to a second account, the previous owner
refused a record write, and a renewal from the new owner that moves the expiry.

```bash
export ARABIX_RESOLVER=...
export ARABIX_SMOKE_SECOND_PRIVATE_KEY=...   # a second testnet key; the script funds its gas
export ARABIX_SMOKE_LABEL=arabixsmoke        # must be available
forge script script/SmokeTest.s.sol --rpc-url "$BASE_SEPOLIA_RPC_URL" --broadcast
```

It cannot test expiry or the grace window: both need the clock to move a year. Those paths are
covered by the unit and fuzz tests that warp time, not by this script. The marketplace is not in
this script either: `buy` is ERC-20 only, so a sale needs test USDC and an approval.

## 5. Verify the wiring

```bash
export ARABIX_ROLES=...        ARABIX_NFT=...            ARABIX_REGISTRY=...
export ARABIX_PRICE_ORACLE=... ARABIX_TREASURY=...       ARABIX_REGISTRAR=...
export ARABIX_USD_ORACLE=...   ARABIX_TOKEN_TREASURY=... ARABIX_MARKETPLACE=...
export ARABIX_PAYMENT_TOKEN=... ARABIX_EXPECTED_OWNER=...

forge script script/CheckDeployment.s.sol --rpc-url "$BASE_SEPOLIA_RPC_URL"
```

`CheckDeployment` is read-only and never broadcasts. It asserts:

- every configured address has code;
- `nft.registry`, `registry.registrar`, `registrar.{registry,priceOracle,treasury,paymentToken,
  tokenPriceOracle,tokenTreasury}`, `marketplace.{nft,registry,treasury}` all point where they should;
- the token treasury accepts the payment token and both collectors;
- both treasuries read the same role record;
- the marketplace fee and the grace period are inside their caps;
- the token's `decimals()` equals the USD oracle's configured scale;
- every `owner()` equals `ARABIX_EXPECTED_OWNER`.

It reverts with the value it saw, so the exit code is the answer. Run it again after the governance
handover with `ARABIX_EXPECTED_OWNER` set to the timelock.

## 5b. Deployment manifest

`deployments/base-sepolia.json` is the durable record of what was deployed: chain id, every contract
address with the transaction that created it, the block, the gas, and the governance addresses. It is
generated from forge's own broadcast artifacts so an address cannot drift from its transaction.

```bash
cd contracts
node script/write-manifest.mjs          # writes ../deployments/base-sepolia.json
node script/write-manifest.mjs --check  # fails if the manifest no longer matches the broadcast
```

The manifest only exists after a real broadcast. A local rehearsal writes fork addresses into the
same broadcast path, so generate it on the machine that deployed, and never copy a rehearsal's file
into the repository.

## 6. Governance handover

In production the owner of every contract is a `TimelockController` whose sole proposer and
executor is the multisig. The handover is two steps, and the second one is deliberately not
automatic.

```bash
export ARABIX_MULTISIG=...            # the Safe
export ARABIX_TIMELOCK_DELAY_SECONDS=172800   # 2 days; the documented configuration

forge script script/DeployGovernance.s.sol \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --broadcast
```

This deploys the timelock and calls `transferOwnership(timelock)` on all nine contracts. Each call
only sets a **pending** owner. The multisig then schedules and executes one `acceptOwnership()` per
contract through the timelock:

```
targets  = [roles, nft, registry, oracle, treasury, registrar, usdOracle, tokenTreasury, marketplace]
values   = [0,0,0,0,0,0,0,0,0]
calldatas= [0x79ba5097] x 9        # acceptOwnership()
predecessor = 0x00..00
salt        = <any unique 32 bytes>
delay       = timelock.getMinDelay()
```

Schedule with `scheduleBatch`, wait out `minDelay`, then `executeBatch` from the multisig. Until
that executes, the deployer still owns every contract, which `CheckDeployment` will report. That
intermediate state is visible on chain and is the honest answer if anyone asks "who owns this
today".

Rehearsed locally end to end: deploy, verify, hand over, schedule the nine accept calls, advance
time past the delay, execute, and re-verify with `ARABIX_EXPECTED_OWNER=<timelock>`. The same path
is covered by `contracts/test/ArabixGovernance.t.sol`, which asserts that every contract is owned by
the timelock and that early execution reverts.

### Optional: put withdrawals behind the timelock as well

By default the treasury role can withdraw immediately, bounded by the balance. A deployment that
wants every power delayed owns both treasuries with the timelock and never grants the treasury role
to anything but the timelock. No contract change is needed; see [`admin.md`](admin.md).

## 7. Contract verification

`--verify` in step 4 does this automatically. To verify one contract by hand:

```bash
forge verify-contract <address> src/ArabixRegistry.sol:ArabixRegistry \
  --chain 84532 \
  --constructor-args $(cast abi-encode "constructor(address,address)" $NFT $OWNER) \
  --etherscan-api-key "$BASESCAN_API_KEY" \
  --verifier-url "https://api.etherscan.io/v2/api?chainid=84532"
```

Constructor argument shapes:

| Contract | `cast abi-encode` signature |
| --- | --- |
| `ArabixRoles`, `ArabixNFT`, `ArabixTreasury`, `ArabixTokenTreasury` | `constructor(address)` |
| `ArabixRegistry` | `constructor(address,address)` (NFT, owner) |
| `ArabixPriceOracle` | `constructor(uint256,uint256,uint256,address)` |
| `ArabixUSDPriceOracle` | `constructor(uint256,uint256,uint256,uint256,uint8,address)` |
| `ArabixRegistrar` | `constructor(address,address,address,address)` (registry, oracle, treasury, owner) |
| `ArabixMarketplace` | `constructor(address,address,address,address)` (NFT, registry, token treasury, owner) |
| `TimelockController` | `constructor(uint256,address[],address[],address)` |

A verified contract on Basescan is the only durable proof that the bytecode on chain matches this
source. Verification is not a security control, but an unverified deployment is not reviewable by
anyone.

## 8. Database

Apply the schema, then start the indexer:

```bash
psql "$DATABASE_URL" -f db/schema.sql
npm run start -w @arabix/indexer
```

Steps, verification queries and rebuild instructions: [`database.md`](database.md).

## 9. Application, gateway and indexer configuration

- **App** (`apps/web`): `NEXT_PUBLIC_CHAIN_ID=84532`, `NEXT_PUBLIC_RPC_URL`, the registry and
  registrar addresses, `NEXT_PUBLIC_DEPLOY_BLOCK` (the registry deployment block, so the activity
  scan starts where the protocol does), `NEXT_PUBLIC_EXPLORER_URL`, and for the admin panel
  `NEXT_PUBLIC_ROLES_ADDRESS`, `NEXT_PUBLIC_TIMELOCK_ADDRESS`, `NEXT_PUBLIC_MULTISIG_ADDRESS`.
  Without the last three the panel renders its "not configured" state and the diagnostics endpoint
  answers 503.
- **Gateway** (`services/gateway`): `ARABIX_RPC_URL`, `ARABIX_CHAIN_ID=84532`,
  `ARABIX_REGISTRY`, `ARABIX_RESOLVER`, `GATEWAY_BASE_DOMAIN`, `IPFS_GATEWAY_URL`. DNS and TLS are
  separate infrastructure; see [`gateway-dns.md`](gateway-dns.md).
- **Indexer** (`services/indexer`): `DATABASE_URL`, `BASE_SEPOLIA_RPC_URL`, `REGISTRY_ADDRESS`,
  `REGISTRY_DEPLOY_BLOCK`, `INDEXER_CONFIRMATIONS` (12 is the default and is appropriate for Base).

## 10. Smoke test on testnet

Run these before telling anyone the deployment works. Each one is a real transaction with testnet
ETH only.

1. Register a name on the native rail. Check the NFT owner, the registry record's expiry, and the
   treasury balance increase by exactly the quote.
2. Register a second name on the USDC rail. Confirm the token treasury's accounted balance for
   USDC increased by the quote, and that the registrar holds no USDC afterwards.
3. Write an address record, resolve it from the SDK, and load the name in the gateway.
4. Renew during grace: let a name pass expiry, renew it, and confirm the new expiry restarts from
   the renewal block rather than the lapsed one.
5. Transfer a name, then confirm the previous owner can no longer write records or renew.
6. List a name on the marketplace, buy it from another account, and check the fee and proceeds.
7. Schedule one timelocked operation (for example a fee change) and confirm it cannot execute
   before the delay.
8. Hit the gateway's `/healthz` and confirm it reports the expected chain id and registry.

## 11. Abort and rollback

A deployment is not atomic and there is no "undeploy". What an operator can do:

- **Wrong wiring, same owner:** call the setters again. `setRegistrar`, `setTokenRail`,
  `setResolverContract`, `setCollector` and `setTokenAllowed` are all reversible by the owner.
- **Wrong token address:** `setTokenAllowed(wrong, false)` and `registrar.setTokenRail(correct, ...)`.
  Names already registered with the wrong token are unaffected; their fees are in the wrong
  treasury's books, which is a manual reconciliation, not a contract fix.
- **Compromised deployer key before handover:** transfer ownership to the multisig immediately and
  treat every address in the deployment as suspect. The contracts have no pause and no upgrade
  path, so a redeploy is the only clean recovery.
- **Handover done, then a mistake found:** the fix is an ordinary timelocked operation, which is
  the point of the handover.

## 12. What has not been done

- No broadcast to Base Sepolia. No address in this document is real.
- No source verification on a public explorer, because nothing was deployed.
- No DNS, TLS certificate or gateway hosting.
- No mainnet anything: no mainnet RPC, no mainnet token address in the templates, no mainnet
  script flag.

The local rehearsal covers deploy, wiring checks, governance handover and re-verification against
anvil. It does not cover a public RPC's behaviour, explorer verification latency, or a real Safe's
proposal flow; those are the parts of this runbook that have only been read, not run.
