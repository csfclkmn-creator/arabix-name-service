import type { Pool } from "pg";
import { toEventSelector, type Address, type Hash, type Hex } from "viem";

import { getCursor, recordEvent, setCursor } from "./db.js";
import type { IndexerConfig } from "./config.js";

/**
 * Event signatures the indexer cares about. Kept as text so the topics are derived here.
 * These are emitted by ArabixRegistry, which stays the single address to index even though
 * minting and burning now happen in ArabixNFT. Ownership changes arrive as ERC-721 Transfer
 * logs from the NFT address, which this skeleton does not yet subscribe to (phase 1).
 */
const SIGNATURES = {
  Registered: "Registered(uint256,string,address,uint64,uint256)",
  Renewed: "Renewed(uint256,string,uint64,uint256)",
  Reclaimed: "Reclaimed(uint256,string,address)",
  ResolverChanged: "ResolverChanged(uint256,address)",
} as const;

type EventKind = keyof typeof SIGNATURES;

const TOPICS: Record<EventKind, Hex> = {
  Registered: toEventSelector(SIGNATURES.Registered),
  Renewed: toEventSelector(SIGNATURES.Renewed),
  Reclaimed: toEventSelector(SIGNATURES.Reclaimed),
  ResolverChanged: toEventSelector(SIGNATURES.ResolverChanged),
};

/** Minimal structural view of a viem public client, so the class is easy to fake in tests. */
export interface RawLog {
  data: Hex;
  topics: readonly Hex[];
  blockNumber: bigint | null;
  blockHash: Hash | null;
  transactionHash: Hash | null;
  logIndex: number | null;
}

export interface ChainReader {
  readonly chain?: { id: number } | undefined;
  getBlockNumber(): Promise<bigint>;
  getLogs(args: { address: Address; fromBlock: bigint; toBlock: bigint }): Promise<readonly RawLog[]>;
  getBlock(args: { blockNumber: bigint }): Promise<{ hash: Hash }>;
}

/** Thrown when the block the cursor points at is no longer on the canonical chain. */
export class ReorgDetectedError extends Error {
  readonly blockNumber: bigint;
  readonly indexedHash: string;
  readonly canonicalHash: string;

  constructor(blockNumber: bigint, indexedHash: string, canonicalHash: string) {
    super(
      `reorg detected at block ${blockNumber}: indexed ${indexedHash}, canonical ${canonicalHash}. ` +
        "The indexer stops rather than writing events from a chain that no longer exists; " +
        "see docs/monitoring.md for the recovery procedure.",
    );
    this.name = "ReorgDetectedError";
    this.blockNumber = blockNumber;
    this.indexedHash = indexedHash;
    this.canonicalHash = canonicalHash;
  }
}

/**
 * Phase 0 skeleton: pulls logs in a bounded range and persists them.
 *
 * Two safety properties are implemented here rather than left to the operator:
 * - the cursor block is checked against the canonical chain before a pass, so a reorg stops the
 *   indexer instead of appending events from a chain that no longer exists;
 * - event writes are keyed on (tx_hash, log_index), so replaying a range is idempotent.
 *
 * Deliberately incomplete: automatic rollback and the names-table projection are phase 1 work.
 * See docs/roadmap.md and docs/monitoring.md.
 */
export class RegistryIndexer {
  constructor(
    private readonly client: ChainReader,
    private readonly pool: Pool,
    private readonly config: IndexerConfig,
  ) {}

  async runOnce(): Promise<{ from: bigint; to: bigint; events: number }> {
    const registry = this.config.REGISTRY_ADDRESS as Address | undefined;
    if (!registry) {
      throw new Error("REGISTRY_ADDRESS is not set; nothing to index");
    }

    const head = await this.client.getBlockNumber();
    const safeHead = head - BigInt(this.config.INDEXER_CONFIRMATIONS);
    const cursor = await getCursor(this.pool);
    if (cursor !== null) {
      await this.#assertCursorIsCanonical(cursor.block, cursor.hash);
    }
    const from = cursor ? cursor.block + 1n : this.config.REGISTRY_DEPLOY_BLOCK;
    if (safeHead < from) {
      return { from, to: safeHead, events: 0 };
    }

    const logs = await this.client.getLogs({ address: registry, fromBlock: from, toBlock: safeHead });

    let count = 0;
    for (const log of logs) {
      const decoded = decodeLog(log);
      if (!decoded) continue;
      await recordEvent(this.pool, decoded);
      count += 1;
    }

    const lastBlock = await this.client.getBlock({ blockNumber: safeHead });
    await setCursor(this.pool, this.client.chain?.id ?? 84532, safeHead, lastBlock.hash);
    return { from, to: safeHead, events: count };
  }

  /// @dev Fails closed when the stored cursor block is no longer the canonical block at that
  ///      height. An indexer that keeps writing through a reorg silently mixes two chains, and
  ///      every figure derived from the database inherits the error.
  async #assertCursorIsCanonical(blockNumber: bigint, indexedHash: string): Promise<void> {
    const canonical = await this.client.getBlock({ blockNumber });
    if (canonical.hash.toLowerCase() !== indexedHash.toLowerCase()) {
      throw new ReorgDetectedError(blockNumber, indexedHash, canonical.hash);
    }
  }
}

export function decodeLog(log: RawLog) {
  const { blockNumber, blockHash, transactionHash, logIndex } = log;
  if (blockNumber === null || blockHash === null || transactionHash === null || logIndex === null) {
    return null;
  }

  const topic0 = log.topics[0];
  const kind = (Object.keys(TOPICS) as EventKind[]).find((candidate) => TOPICS[candidate] === topic0);
  if (!kind) return null;

  const tokenIdTopic = log.topics[1];
  if (!tokenIdTopic) return null;

  return {
    tokenId: BigInt(tokenIdTopic),
    kind,
    blockNumber,
    blockHash,
    txHash: transactionHash,
    logIndex,
    payload: { topics: log.topics.join(","), data: log.data },
  };
}
