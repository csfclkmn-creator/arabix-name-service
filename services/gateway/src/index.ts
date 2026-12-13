/**
 * Process entry point: load configuration, wire the chain and the content source, listen.
 *
 * Nothing here retries a bad configuration. A gateway that starts with the wrong chain, the wrong
 * base domain or a loop back to itself would serve the wrong content under a trusted name, so it
 * refuses to start instead.
 */

import { readFileSync } from "node:fs";

import { ArabixClient } from "@arabix/resolution";

import { loadConfig } from "./config.js";
import { HttpIpfsContentSource } from "./ipfs.js";
import { CachingNameResolver, ChainNameResolver } from "./resolve.js";
import { buildServer } from "./server.js";

const config = loadConfig();

const client = new ArabixClient({
  chain: {
    chainId: config.chain.chainId,
    rpcUrl: config.chain.rpcUrl,
    registry: config.chain.registry,
    ...(config.chain.resolver === undefined ? {} : { resolver: config.chain.resolver }),
  },
  // The gateway needs one text record. Asking for fewer keys means fewer chain reads per name.
  textKeys: ["url"],
  metadataKeys: [],
  timeoutMs: 8_000,
  retries: 2,
});

const resolver = new CachingNameResolver(new ChainNameResolver(client), {
  ttlSeconds: config.resolutionTtlSeconds,
  negativeTtlSeconds: config.negativeTtlSeconds,
  expiredTtlSeconds: config.expiredTtlSeconds,
  maxEntries: config.cacheMaxEntries,
});

const content =
  config.ipfsGateways.length === 0
    ? null
    : new HttpIpfsContentSource({
        gateways: config.ipfsGateways,
        timeoutMs: config.contentTimeoutMs,
        maxBytes: config.contentMaxBytes,
        allowPrivateUpstreams: config.allowPrivateUpstreams,
      });

const tls =
  config.tls === null
    ? undefined
    : { cert: readFileSync(config.tls.certPath), key: readFileSync(config.tls.keyPath) };

const app = buildServer({ config, resolver, content, ...(tls === undefined ? {} : { tls }) });

async function start(): Promise<void> {
  if (content === null) {
    app.log.warn("no IPFS gateway configured: names resolve and forward, but content is not served");
  }

  await app.listen({ port: config.port, host: "0.0.0.0" });

  app.log.info(
    { port: config.port, baseDomain: config.baseDomain, chainId: config.chain.chainId },
    "arabix gateway listening",
  );
}

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, "shutting down");
  await app.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

start().catch((error: unknown) => {
  app.log.error({ err: error }, "gateway failed to start");
  process.exitCode = 1;
});
