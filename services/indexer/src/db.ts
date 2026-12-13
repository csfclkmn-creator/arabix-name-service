import { Pool } from "pg";

import type { Address, Hash, Hex } from "viem";

export interface NameRow {
  tokenId: bigint;
  label: string;
  owner: Address;
  resolver: Address | null;
  expiry: Date;
  blockNumber: bigint;
  blockHash: Hash;
  txHash: Hash;
  logIndex: number;
}

export interface EventRow {
  tokenId: bigint;
  kind: "Registered" | "Renewed" | "Reclaimed" | "ResolverChanged" | "Transfer";
  blockNumber: bigint;
  blockHash: Hash;
  txHash: Hash;
  logIndex: number;
  payload: Record<string, Hex | string | number | null>;
}

export function createPool(databaseUrl: string): Pool {
  return new Pool({ connectionString: databaseUrl, max: 5 });
}

/**
 * Upserts one decoded registry event. Keyed on (tx_hash, log_index) so replaying a block
 * range is idempotent, which is what makes reorg recovery safe.
 */
export async function recordEvent(pool: Pool, event: EventRow): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO events (token_id, kind, block_number, block_hash, tx_hash, log_index, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (tx_hash, log_index) DO NOTHING`,
      [
        event.tokenId.toString(),
        event.kind,
        event.blockNumber.toString(),
        event.blockHash,
        event.txHash,
        event.logIndex,
        JSON.stringify(event.payload),
      ],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getCursor(pool: Pool): Promise<{ block: bigint; hash: Hash } | null> {
  const result = await pool.query<{ last_block: string; last_block_hash: string }>(
    "SELECT last_block, last_block_hash FROM indexer_state WHERE id = 1",
  );
  const row = result.rows[0];
  if (!row) return null;
  return { block: BigInt(row.last_block), hash: row.last_block_hash as Hash };
}

export async function setCursor(pool: Pool, chainId: number, block: bigint, hash: Hash): Promise<void> {
  await pool.query(
    `INSERT INTO indexer_state (id, chain_id, last_block, last_block_hash, updated_at)
     VALUES (1, $1, $2, $3, now())
     ON CONFLICT (id) DO UPDATE
       SET chain_id = EXCLUDED.chain_id,
           last_block = EXCLUDED.last_block,
           last_block_hash = EXCLUDED.last_block_hash,
           updated_at = now()`,
    [chainId, block.toString(), hash],
  );
}
