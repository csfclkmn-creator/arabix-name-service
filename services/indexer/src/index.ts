import { createPublicClient, http } from "viem";
import { baseSepolia } from "viem/chains";

import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { RegistryIndexer } from "./indexer.js";
import { logger } from "./logger.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  const client = createPublicClient({ chain: baseSepolia, transport: http(config.BASE_SEPOLIA_RPC_URL) });
  const indexer = new RegistryIndexer(client, pool, config);

  let running = true;
  const stop = (): void => {
    running = false;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (running) {
    try {
      const result = await indexer.runOnce();
      logger.info(result, "indexed block range");
    } catch (error) {
      logger.error({ err: error }, "indexer pass failed; retrying after the poll interval");
    }
    await new Promise((resolve) => setTimeout(resolve, config.INDEXER_POLL_INTERVAL_MS));
  }

  await pool.end();
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "indexer crashed");
  process.exitCode = 1;
});
