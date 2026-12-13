import { Pool } from "pg";

import { loadConfig } from "./config.js";
import { buildServer } from "./server.js";

const config = loadConfig();
const pool = new Pool({ connectionString: config.DATABASE_URL, max: 10 });
const app = buildServer(pool, config);

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, "shutting down");
  await app.close();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

app
  .listen({ port: config.GATEWAY_PORT, host: "0.0.0.0" })
  .catch((error: unknown) => {
    app.log.error({ err: error }, "gateway failed to start");
    process.exitCode = 1;
  });
