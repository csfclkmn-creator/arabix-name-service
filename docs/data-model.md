# Data model

## 1. On-chain

### Registry record

```solidity
struct Record {
    address resolver;   // 20 bytes, zero = no records
    uint64  expiry;     // unix seconds, 0 = never registered
}
mapping(uint256 tokenId => Record) private _records;
mapping(uint256 tokenId => string) private _labels;
```

The registry holds lifecycle state only. Ownership is an ERC-721 in `ArabixNFT`, and the
registry is not itself a token contract.

### Ownership and authorization

| Question | Where it is answered | Rule |
| --- | --- | --- |
| Who owns the name? | `ArabixNFT.ownerOf(tokenId)` | ERC-721, live read, never cached |
| Is the name live? | `ArabixRegistry.isActive(tokenId)` | token exists and `block.timestamp <= expiry` |
| May this account write records? | `ArabixRegistry.isAuthorizedForName(tokenId, account)` | live name and owner, approved token operator, or approved-for-all operator |
| May this account renew? | `ArabixRegistry.isNameOperator(tokenId, account)` | owner or approved operator, regardless of expiry |
| Is the name registrable? | `ArabixRegistry.available(label)` | no token, or `block.timestamp > expiry + gracePeriod` |
| Is the name past grace? | `ArabixRegistry.expired(tokenId)` | `block.timestamp > expiry + gracePeriod` |

### Derived values

| Value | Derivation |
| --- | --- |
| `tokenId` | `uint256(keccak256(bytes(normalizedLabel)))` |
| `owner` | ERC-721 `ownerOf(tokenId)` |
| `available(label)` | no owner, or `block.timestamp > expiry + GRACE_PERIOD` |
| `expired(tokenId)` | `block.timestamp > expiry + GRACE_PERIOD` |
| `isActive(tokenId)` | token exists and `block.timestamp <= expiry` |
| renewal base | `expiry` when it is in the future, otherwise `block.timestamp` |

### Invariants the tests assert

1. `labelOf(tokenId)` is always the normalized form of what was registered, and a write with a
   non-canonical label reverts.
2. A token exists if and only if it has an owner; reclaim burns before re-minting.
3. `expiry` only ever increases while a name is continuously held.
4. A transfer changes `owner` and leaves `resolver` and `expiry` untouched.
5. A name resolves only while `isActive`; a reclaim clears every resolver record first.
6. No admin path can mint, burn or move a name.
7. The registry and the registrar never hold a balance: fees land in the treasury in the same
   transaction, and the excess is refunded before the call returns.
8. A reclaimed token carries no per-token approval from the previous owner, and no operator
   approval from the previous owner applies to the new owner.

These are checked both as example-based tests and as a Foundry invariant suite that drives
register, renew, transfer, record writes and time travel against a handler.

### Events

| Event | Emitted by | Fields | Indexed |
| --- | --- | --- | --- |
| `Registered` | registry | tokenId, label, owner, expiry, paid | tokenId, owner |
| `Renewed` | registry | tokenId, label, expiry, paid | tokenId |
| `Reclaimed` | registry | tokenId, label, newOwner | tokenId, newOwner |
| `ResolverChanged` | registry | tokenId, resolver | tokenId, resolver |
| `RegistrarChanged` | registry | previousRegistrar, newRegistrar | both |
| `ResolverContractChanged` | registry | previousResolver, newResolver | both |
| `GracePeriodChanged` | registry | previousGracePeriod, newGracePeriod | none |
| `MinLabelLengthChanged` | registry | previousMinLabelLength, newMinLabelLength | none |
| `PaymentCollected` | registrar | tokenId, payer, fee, refund | tokenId, payer |
| `Deposited` / `Withdrawn` | treasury | from/to, amount | address |
| `TierPricesUpdated` / `LengthPriceUpdated` | oracle | prices / length, price | length |
| `AddrChanged` / `ContenthashChanged` / `TextChanged` / `MetadataChanged` | resolver | labelhash, value | labelhash |
| `RecordsCleared` | resolver | labelhash | labelhash |
| ERC-721 `Transfer` | NFT | from, to, tokenId | all |

`Reclaimed` is emitted *before* the new `Registered` event for the same token, so an
indexer can tell a reissue from a first registration without diffing owner history. The
`Registered`/`Renewed`/`Reclaimed`/`ResolverChanged` signatures are unchanged from the
skeleton, so an indexer pointed at the registry keeps working without a decoder change.

## 2. Off-chain (PostgreSQL)

`db/schema.sql` is the authoritative definition. Shape:

```
names(token_id PK, label, owner, resolver, expiry, block_number, block_hash, tx_hash, log_index, updated_at)
events(id PK, token_id, kind, block_number, block_hash, tx_hash, log_index, payload jsonb, observed_at)
indexer_state(id PK, last_block, last_block_hash, updated_at)
listings(token_id PK, seller, price, expires_at, active)      -- marketplace-ready, unused in phase 1
reserved_labels(label PK, reason, created_at)                 -- policy table, unused in phase 1
```

Design notes:

- `(tx_hash, log_index)` is unique, so replaying a block range is idempotent.
- `block_hash` is stored so a reorg can be detected and rolled back by block range.
- `names` is a cache: any row can be rebuilt from `events` plus a contract read.
- `label` is stored normalized; the gateway rejects non-normalized input rather than
  normalizing it silently, so what the user typed and what resolves never diverge.
- No personal data beyond public chain data. No emails, no IP logs in the default schema.

## 3. Resolution records (planned)

```
resolver_addresses(token_id, coin_type, address)
resolver_contenthashes(token_id, codec, hash)
resolver_text(token_id, key, value)
```

These mirror the resolver contracts and exist only to make gateway reads fast. A resolver
write always lands on chain first; the indexer copies it afterwards.
