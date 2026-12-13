import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { toEventSelector, toHex, type Address, type Hex } from "viem";

import type { IndexerConfig } from "../src/config.js";
import { decodeLog, RegistryIndexer, ReorgDetectedError, type RawLog } from "../src/indexer.js";

/**
 * The indexer is a cache writer with no chain of its own, so the interesting failures are about
 * what it does when the chain and its cursor disagree, when a range is replayed, and when a log
 * is not one of the four events it understands. These tests drive it with a fake pool and a fake
 * chain: no database and no network.
 */

const REGISTRY = "0x1111111111111111111111111111111111111111" as Address;

const REGISTERED = toEventSelector("Registered(uint256,string,address,uint64,uint256)");
const RENEWED = toEventSelector("Renewed(uint256,string,uint64,uint256)");
const UNKNOWN = toEventSelector("Approval(address,address,uint256)");

interface Query {
  readonly text: string;
  readonly values: readonly unknown[];
}

/** Minimal stand-in for `pg.Pool` that records what the indexer asked for. */
class FakePool {
  readonly queries: Query[] = [];
  readonly eventInserts: string[] = [];
  cursor: { block: string; hash: string } | null = null;
  failOnInsert = false;

  async query(text: string, values: readonly unknown[] = []): Promise<{ rows: unknown[] }> {
    this.queries.push({ text, values });

    if (text.includes("SELECT last_block")) {
      return {
        rows: this.cursor === null ? [] : [{ last_block: this.cursor.block, last_block_hash: this.cursor.hash }],
      };
    }
    if (text.includes("INSERT INTO indexer_state")) {
      this.cursor = { block: String(values[1]), hash: String(values[2]) };
      return { rows: [] };
    }
    if (text.includes("INSERT INTO events")) {
      if (this.failOnInsert) throw new Error("duplicate key value violates unique constraint");
      this.eventInserts.push(text);
      return { rows: [] };
    }
    // BEGIN / COMMIT / ROLLBACK from the transaction wrapper.
    return { rows: [] };
  }

  async connect(): Promise<{ query: FakePool["query"]; release: () => void }> {
    return { query: this.query.bind(this), release: () => {} };
  }
}

class FakeChain {
  head = 100n;
  readonly blocks = new Map<bigint, Hex>();
  logs: RawLog[] = [];
  getLogsCalls: { fromBlock: bigint; toBlock: bigint }[] = [];

  constructor() {
    for (let i = 0n; i <= 100n; i++) this.blocks.set(i, `0x${i.toString(16).padStart(64, "0")}` as Hex);
  }

  readonly chain = { id: 84532 };

  async getBlockNumber(): Promise<bigint> {
    return this.head;
  }

  async getBlock(args: { blockNumber: bigint }): Promise<{ hash: Hex }> {
    const hash = this.blocks.get(args.blockNumber);
    if (hash === undefined) throw new Error(`block ${args.blockNumber} is not available`);
    return { hash };
  }

  async getLogs(args: { fromBlock: bigint; toBlock: bigint }): Promise<readonly RawLog[]> {
    this.getLogsCalls.push({ fromBlock: args.fromBlock, toBlock: args.toBlock });
    return this.logs.filter(
      (log) => log.blockNumber !== null && log.blockNumber >= args.fromBlock && log.blockNumber <= args.toBlock,
    );
  }
}

function config(overrides: Partial<IndexerConfig> = {}): IndexerConfig {
  return {
    DATABASE_URL: "postgres://unused",
    BASE_SEPOLIA_RPC_URL: "https://sepolia.base.org",
    REGISTRY_ADDRESS: REGISTRY,
    REGISTRY_DEPLOY_BLOCK: 0n,
    INDEXER_CONFIRMATIONS: 12,
    INDEXER_POLL_INTERVAL_MS: 4000,
    ...overrides,
  };
}

function log(overrides: Partial<RawLog> = {}): RawLog {
  return {
    data: "0x" as Hex,
    topics: [REGISTERED, toHex(7n, { size: 32 })],
    blockNumber: 10n,
    blockHash: `0x${"aa".repeat(32)}` as Hex,
    transactionHash: `0x${"bb".repeat(32)}` as Hex,
    logIndex: 0,
    ...overrides,
  };
}

describe("RegistryIndexer", () => {
  it("indexes only the confirmed range and advances the cursor to the safe head", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();
    chain.logs = [log({ blockNumber: 5n })];

    const result = await new RegistryIndexer(chain, pool as never, config()).runOnce();

    assert.deepEqual(chain.getLogsCalls, [{ fromBlock: 0n, toBlock: 88n }], "head minus confirmations");
    assert.equal(result.events, 1);
    assert.equal(pool.eventInserts.length, 1);
    assert.equal(pool.cursor?.block, "88");
    assert.equal(pool.cursor?.hash, chain.blocks.get(88n));
  });

  it("resumes from the stored cursor plus one, not from the deploy block", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();
    pool.cursor = { block: "50", hash: chain.blocks.get(50n)! };

    await new RegistryIndexer(chain, pool as never, config()).runOnce();

    assert.deepEqual(chain.getLogsCalls, [{ fromBlock: 51n, toBlock: 88n }]);
  });

  it("does nothing when the safe head is still behind the cursor", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();
    chain.head = 50n;
    pool.cursor = { block: "40", hash: chain.blocks.get(40n)! };

    const result = await new RegistryIndexer(chain, pool as never, config()).runOnce();

    assert.equal(result.events, 0);
    assert.deepEqual(chain.getLogsCalls, [], "no range is fetched");
    assert.equal(pool.cursor?.block, "40", "the cursor is untouched");
  });

  it("stops instead of writing through a reorg", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();
    pool.cursor = { block: "50", hash: "0x" + "ff".repeat(32) };

    await assert.rejects(
      () => new RegistryIndexer(chain, pool as never, config()).runOnce(),
      (error: unknown) => {
        assert.ok(error instanceof ReorgDetectedError);
        assert.equal(error.blockNumber, 50n);
        assert.equal(error.indexedHash, "0x" + "ff".repeat(32));
        assert.equal(error.canonicalHash, chain.blocks.get(50n));
        return true;
      },
    );

    assert.deepEqual(chain.getLogsCalls, [], "no events are read from the new chain");
    assert.equal(pool.eventInserts.length, 0, "nothing is written");
  });

  it("accepts a cursor hash in a different case, because hashes are not case sensitive", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();
    pool.cursor = { block: "50", hash: chain.blocks.get(50n)!.toUpperCase().replace("0X", "0x") };

    const result = await new RegistryIndexer(chain, pool as never, config()).runOnce();
    assert.equal(result.from, 51n);
  });

  it("ignores logs it does not understand and logs with missing metadata", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();
    chain.logs = [
      log({ topics: [UNKNOWN, toHex(1n, { size: 32 })], logIndex: 0 }),
      log({ topics: [], logIndex: 1 }),
      log({ blockHash: null, logIndex: 2 }),
      log({ topics: [RENEWED, toHex(2n, { size: 32 })], logIndex: 3 }),
    ];

    const result = await new RegistryIndexer(chain, pool as never, config()).runOnce();

    assert.equal(result.events, 1, "only the well-formed, known event is recorded");
  });

  it("replays a range idempotently: the insert is keyed on the log's identity", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();
    chain.logs = [log()];

    await new RegistryIndexer(chain, pool as never, config()).runOnce();

    // A rebuild: the cursor is reset to the deploy block and the same range is scanned again.
    pool.cursor = null;
    await new RegistryIndexer(chain, pool as never, config()).runOnce();

    assert.equal(pool.eventInserts.length, 2, "the second pass still attempts the insert");
    for (const text of pool.eventInserts) {
      assert.match(text, /ON CONFLICT \(tx_hash, log_index\) DO NOTHING/, "the conflict is tolerated");
    }
  });

  it("surfaces a database failure instead of reporting a successful pass", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();
    chain.logs = [log()];
    pool.failOnInsert = true;

    await assert.rejects(() => new RegistryIndexer(chain, pool as never, config()).runOnce());
    assert.equal(pool.cursor, null, "the cursor does not advance past a failed write");
  });

  it("refuses to run without a registry address", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();

    await assert.rejects(
      () => new RegistryIndexer(chain, pool as never, config({ REGISTRY_ADDRESS: undefined })).runOnce(),
      /REGISTRY_ADDRESS is not set/,
    );
  });

  it("fails when the RPC cannot answer for the cursor block, rather than guessing", async () => {
    const pool = new FakePool();
    const chain = new FakeChain();
    pool.cursor = { block: "500", hash: "0x" + "cc".repeat(32) };

    await assert.rejects(() => new RegistryIndexer(chain, pool as never, config()).runOnce(), /not available/);
  });
});

describe("decodeLog", () => {
  it("decodes the tokenId from the indexed topic and keeps the raw payload", () => {
    const decoded = decodeLog(log());

    assert.ok(decoded);
    assert.equal(decoded.kind, "Registered");
    assert.equal(decoded.tokenId, 7n);
    assert.equal(decoded.blockNumber, 10n);
    assert.equal(decoded.logIndex, 0);
  });

  it("returns null for an unknown event signature", () => {
    assert.equal(decodeLog(log({ topics: [UNKNOWN, toHex(1n, { size: 32 })] })), null);
  });

  it("returns null when a log is missing its block or transaction identity", () => {
    assert.equal(decodeLog(log({ blockNumber: null })), null);
    assert.equal(decodeLog(log({ transactionHash: null })), null);
    assert.equal(decodeLog(log({ logIndex: null })), null);
  });

  it("returns null when the tokenId topic is missing", () => {
    assert.equal(decodeLog(log({ topics: [REGISTERED] })), null);
  });
});
