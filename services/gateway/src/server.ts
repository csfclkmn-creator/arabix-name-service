import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";

import type { GatewayConfig } from "./config.js";
import { ipfsUrl, parseLabel, resolveLabel } from "./resolve.js";

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "img-src https: data:",
  "style-src 'unsafe-inline'",
  "script-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/**
 * Web2 resolution gateway (skeleton).
 * Serves content hashes recorded on chain for browsers that cannot resolve .arabix.
 * Not implemented here: wildcard TLS, caching, rate limiting, per-label circuit breaker.
 * See docs/roadmap.md phase 4.
 */
export function buildServer(pool: Pool, config: GatewayConfig): FastifyInstance {
  const app = Fastify({ logger: true, trustProxy: true });

  app.addHook("onSend", async (_request, reply) => {
    reply.header("content-security-policy", CONTENT_SECURITY_POLICY);
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
  });

  app.get("/healthz", async () => ({ ok: true }));

  app.get<{ Params: { label: string } }>("/n/:label", async (request, reply) => {
    const label = parseLabel(request.params.label);
    if (!label) return reply.code(400).send({ error: "invalid-label" });

    const resolution = await resolveLabel(pool, label, config.GRACE_PERIOD_DAYS);
    switch (resolution.kind) {
      case "unknown":
        return reply.code(404).send({ error: "name-not-registered", label });
      case "expired":
        return reply.code(410).send({ error: "name-expired", label, expiry: resolution.expiry });
      case "no-content":
        return reply.code(404).send({ error: "no-contenthash", label });
      case "invalid":
        return reply.code(400).send({ error: "invalid-label" });
      case "ok": {
        const upstream = await fetch(ipfsUrl(config.IPFS_GATEWAY_URL, resolution.hash), {
          signal: AbortSignal.timeout(15_000),
          redirect: "follow",
        });
        if (!upstream.ok || !upstream.body) {
          return reply.code(502).send({ error: "content-unavailable", label });
        }
        reply.header("content-type", upstream.headers.get("content-type") ?? "application/octet-stream");
        reply.header("x-arabix-name", resolution.label);
        return reply.send(Readable.fromWeb(upstream.body as unknown as WebReadableStream));
      }
    }
  });

  return app;
}
