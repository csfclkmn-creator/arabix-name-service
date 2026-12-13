# Database setup and migration

The database is a rebuildable cache. The chain holds the truth: names, owners, expiries and records
all live in contracts, and every table below can be reconstructed from registry logs. Nothing here
is a source of authority, and the frontend reads availability and ownership from the chain rather
than from this cache.

`db/schema.sql` is the schema. It is written to be applied to an empty database and to be safe to
re-apply: every statement is `CREATE ... IF NOT EXISTS` inside one transaction.

## 1. Requirements

- PostgreSQL 15 or newer.
- A role that can create tables and indexes in the target database.
- The connection string in `DATABASE_URL`.

## 2. Apply the schema

```bash
createdb arabix          # once, or use the provider's console
psql "$DATABASE_URL" -f db/schema.sql
```

The file wraps everything in `BEGIN; ... COMMIT;`, so a failure leaves the database untouched.
Re-running it is a no-op on an already-migrated database.

Verify:

```bash
psql "$DATABASE_URL" -c "\dt"
psql "$DATABASE_URL" -c "\d names"
psql "$DATABASE_URL" -c "SELECT count(*) FROM indexer_state;"
```

Expected tables: `indexer_state`, `names`, `events`, `listings`, `reserved_labels`. `indexer_state`
starts empty; the indexer inserts its single row on the first pass.

## 3. Indexer bootstrap

```bash
export DATABASE_URL=postgres://...
export BASE_SEPOLIA_RPC_URL=https://sepolia.base.org
export REGISTRY_ADDRESS=0x...          # the deployed ArabixRegistry
export REGISTRY_DEPLOY_BLOCK=...       # the block the registry was created in
export INDEXER_CONFIRMATIONS=12
npm run start -w @arabix/indexer
```

The first pass starts at `REGISTRY_DEPLOY_BLOCK` and stops at `head - INDEXER_CONFIRMATIONS`. A
wrong `REGISTRY_DEPLOY_BLOCK` is not fatal: a value too low costs time, a value too high silently
skips early events, which is why it is worth reading from the deployment transaction.

Watch the first passes:

```bash
psql "$DATABASE_URL" -c "SELECT * FROM indexer_state;"
psql "$DATABASE_URL" -c "SELECT kind, count(*) FROM events GROUP BY 1 ORDER BY 2 DESC;"
```

## 4. Rebuild from scratch

Because the cache is rebuildable, the safest repair is often a full rebuild rather than a patch.

```bash
psql "$DATABASE_URL" -c "TRUNCATE events, indexer_state, names;"
# restart the indexer; it re-scans from REGISTRY_DEPLOY_BLOCK
```

A rebuild is idempotent per event: `events` has a unique constraint on `(tx_hash, log_index)`, so a
replayed range cannot duplicate rows.

## 5. Reorg recovery

The indexer verifies that its cursor block is still canonical before each pass and stops with
`ReorgDetectedError` when it is not. To recover, move the cursor back to the last common ancestor
and delete the orphaned events:

```sql
BEGIN;
UPDATE indexer_state SET last_block = :ancestor, last_block_hash = :ancestor_hash WHERE id = 1;
DELETE FROM events WHERE block_number > :ancestor;
COMMIT;
```

Then restart the indexer. See [`monitoring.md`](monitoring.md) for the full runbook.

## 6. Migration policy

There is one schema file and no migration tool yet. That is adequate while the schema is
pre-deployment, and it stops being adequate the moment a real deployment holds data. The rule from
that point:

1. Never edit `db/schema.sql` to change an existing table; add `db/migrations/NNNN_description.sql`.
2. Each migration is forward-only and idempotent (`IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`).
3. Every migration is applied in the same transaction as its verification query.
4. A migration that cannot be reversed must say so at the top of the file.

## 7. Backup and restore

- Nightly `pg_dump` is enough for a cache. A restore that loses a day of events is repaired by
  rebuilding, not by replaying a backup.
- Keep `indexer_state` in the dump: it is the only row that says where the indexer stopped.
- Test the restore path once before launch. An untested backup is a guess.

## 8. Reconciliation queries

These are the queries an operator actually needs when a number looks wrong.

```sql
-- registrations and renewals per day, the two revenue events
SELECT date_trunc('day', observed_at) AS day, kind, count(*)
FROM events GROUP BY 1, 2 ORDER BY 1 DESC;

-- the last event the indexer recorded, versus the cursor
SELECT max(block_number) AS last_event_block FROM events;
SELECT last_block, last_block_hash, updated_at FROM indexer_state;

-- a name the UI reports differently from the chain: read it directly
-- cast call $REGISTRY "record(uint256)(address,uint64)" <tokenId> --rpc-url $ARABIX_RPC_URL
```

## 9. Known gaps

- The indexer writes `events` and the cursor; it does not yet project into `names`. The table exists
  and is documented as phase 1 work, so anything reading `names` today reads an empty table.
- ERC-721 `Transfer` logs are not indexed, so ownership changes are not in the database. The app
  reads ownership from the chain, and the gateway never reads the database at all.
- There is no reorg rollback automation, only the fail-stop and the manual steps above.
