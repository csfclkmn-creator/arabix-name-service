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

Derived values:

| Value | Derivation |
| --- | --- |
| `tokenId` | `uint256(keccak256(bytes(normalizedLabel)))` |
| `owner` | ERC-721 `ownerOf(tokenId)` |
| `available(label)` | no owner, or `block.timestamp > expiry + GRACE_PERIOD` |
| `expired(tokenId)` | `block.timestamp > expiry + GRACE_PERIOD` |

Invariants the tests assert:

1. `labelOf(tokenId)` is always the normalized form of what was registered.
2. A token exists if and only if it has an owner; reclaim burns before re-minting.
3. `expiry` only ever increases while a name is continuously held.
4. A transfer changes `owner` and leaves `resolver` and `expiry` untouched.
5. No admin path can mint, burn or move a name.

### Events

| Event | Fields | Indexed |
| --- | --- | --- |
| `Registered` | tokenId, label, owner, expiry, paid | tokenId, owner |
| `Renewed` | tokenId, label, expiry, paid | tokenId |
| `Reclaimed` | tokenId, label, newOwner | tokenId, newOwner |
| `ResolverChanged` | tokenId, resolver | tokenId, resolver |
| ERC-721 `Transfer` | from, to, tokenId | all |

`Reclaimed` is emitted *before* the new `Registered` event for the same token, so an
indexer can tell a reissue from a first registration without diffing owner history.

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
