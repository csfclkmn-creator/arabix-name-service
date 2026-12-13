/**
 * The HTTP surface.
 *
 * One request goes through, in order: method guard, host routing, label validation, rate limit,
 * resolution, and finally one of three outcomes - a page the gateway authored, a forward to the
 * name's own site, or bytes from the name's IPFS content hash.
 *
 * Three choices are load-bearing for security and are easy to undo by accident:
 *
 * - `trustProxy` is false and the Host header is read from `request.headers.host` only. A
 *   forwarded header must never choose which name is served.
 * - The gateway authors every page it serves itself; user content is only ever served with a
 *   CSP, `nosniff`, no cookies, and - on the apex-domain `/n/` path - a sandboxed opaque origin.
 * - Nothing in the request selects an outbound destination. The only outbound hosts are the
 *   configured RPC and the configured IPFS gateways.
 */

import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { RpcError } from "@arabix/resolution";

import type { GatewayConfig } from "./config.js";
import { routeHost } from "./host.js";
import { ContentSourceError, type ContentSource } from "./ipfs.js";
import { describeProblem, isReservedLabel, parseLabel } from "./labels.js";
import { renderLanding, renderPage, renderRedirect, type PageFacts, type PageKind } from "./pages.js";
import type { NameResolver, NameState } from "./resolve.js";
import { describeTargetProblem, validateExternalTarget } from "./url.js";

const PAGE_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** A site on its own subdomain: scripts allowed, but only from that same origin. */
const SITE_CSP = [
  "default-src 'none'",
  "img-src 'self' data:",
  "media-src 'self'",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * A site reached through `/n/<label>` on the apex domain shares an origin with the gateway's own
 * pages, so it is served into an opaque origin: no cookies, no storage, no access to anything the
 * apex domain holds. It still renders and still runs its own scripts.
 */
const SANDBOX_CSP = [
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals",
  "default-src 'none'",
  "img-src * data: blob:",
  "media-src *",
  "font-src *",
  "style-src * 'unsafe-inline'",
  "script-src * 'unsafe-inline'",
  "connect-src *",
  "base-uri 'none'",
  "form-action *",
  "frame-ancestors 'none'",
].join("; ");

export interface ServerOptions {
  readonly config: GatewayConfig;
  readonly resolver: NameResolver;
  readonly content: ContentSource | null;
  /** In-process TLS material, when the gateway terminates TLS itself. */
  readonly tls?: { readonly cert: Buffer; readonly key: Buffer };
  readonly now?: () => number;
  readonly logger?: boolean;
}

/** Fixed-window limiter: one counter per key per minute, bounded in size. */
export class RateLimiter {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #now: () => number;
  readonly #buckets = new Map<string, { count: number; resetAt: number }>();
  readonly #maxKeys: number;

  constructor(limit: number, windowMs = 60_000, now: () => number = Date.now, maxKeys = 20_000) {
    this.#limit = limit;
    this.#windowMs = windowMs;
    this.#now = now;
    this.#maxKeys = maxKeys;
  }

  /** True when the request is allowed. */
  hit(key: string): boolean {
    const now = this.#now();
    const bucket = this.#buckets.get(key);

    if (bucket === undefined || bucket.resetAt <= now) {
      if (this.#buckets.size >= this.#maxKeys) this.#prune(now);
      this.#buckets.set(key, { count: 1, resetAt: now + this.#windowMs });
      return true;
    }

    bucket.count += 1;
    return bucket.count <= this.#limit;
  }

  /** Seconds until the window for this key resets, for `Retry-After`. */
  retryAfter(key: string): number {
    const bucket = this.#buckets.get(key);
    if (bucket === undefined) return 1;
    return Math.max(1, Math.ceil((bucket.resetAt - this.#now()) / 1000));
  }

  #prune(now: number): void {
    for (const [key, bucket] of this.#buckets) {
      if (bucket.resetAt <= now) this.#buckets.delete(key);
    }
    // Still full of live windows: drop the oldest insertions. The limiter is a speed bump, not
    // an accounting system, so losing a counter under extreme key churn is acceptable.
    while (this.#buckets.size >= this.#maxKeys) {
      const oldest = this.#buckets.keys().next();
      if (oldest.done === true) break;
      this.#buckets.delete(oldest.value);
    }
  }
}

type PathResult = { readonly ok: true; readonly segments: string[] } | { readonly ok: false };

function splitPath(rawPath: string): PathResult {
  const segments: string[] = [];
  for (const raw of rawPath.split("/")) {
    if (raw.length === 0) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return { ok: false };
    }
    if (decoded.length === 0) return { ok: false };
    if (decoded.includes("/") || decoded.includes("\\") || decoded.includes("\u0000")) return { ok: false };
    segments.push(decoded);
  }
  return { ok: true, segments };
}

function rawPathOf(url: string): string {
  const query = url.indexOf("?");
  const path = query === -1 ? url : url.slice(0, query);
  return path.length === 0 ? "/" : path;
}

export function buildServer(options: ServerOptions): FastifyInstance {
  const { config, resolver, content } = options;
  const now = options.now ?? Date.now;
  const limiter = new RateLimiter(config.rateLimitPerMinute, 60_000, now);

  const app = Fastify({
    logger: options.logger ?? true,
    trustProxy: false,
    bodyLimit: 1024,
    // A gateway never needs a request body; refusing to parse one removes a parser from the path.
    routerOptions: { ignoreTrailingSlash: false },
    ...(options.tls === undefined ? {} : { https: options.tls }),
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("permissions-policy", "camera=(), microphone=(), geolocation=(), interest-cohort=()");
    if (config.publicScheme === "https") {
      reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
    }
    if (reply.getHeader("content-security-policy") === undefined) {
      reply.header("content-security-policy", PAGE_CSP);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      reply.header("allow", "GET, HEAD");
    }
  });

  function sendPage(
    reply: FastifyReply,
    status: number,
    kind: PageKind,
    pageFacts: PageFacts = {},
    cacheControl = "no-store",
  ): FastifyReply {
    reply.header("content-type", "text/html; charset=utf-8");
    reply.header("content-security-policy", PAGE_CSP);
    reply.header("cache-control", cacheControl);
    return reply.code(status).send(renderPage({ status, kind, facts: pageFacts }));
  }

  app.get("/healthz", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return {
      ok: true,
      baseDomain: config.baseDomain,
      chain: { chainId: config.chain.chainId, registry: config.chain.registry },
      content: { configured: content !== null, gateways: config.ipfsGateways.length },
    };
  });

  app.get("/robots.txt", async (_request, reply) => {
    reply.header("content-type", "text/plain; charset=utf-8");
    reply.header("cache-control", "public, max-age=3600");
    return "User-agent: *\nDisallow: /\n";
  });

  async function handle(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return sendPage(reply, 405, "method-not-allowed");
    }

    const route = routeHost(request.headers.host, config.baseDomain);

    if (route.kind === "invalid") {
      return sendPage(reply, 421, "wrong-host", { detail: route.reason });
    }
    if (route.kind === "foreign") {
      return sendPage(reply, 421, "wrong-host", { host: route.host });
    }
    if (route.kind === "subdomain") {
      return sendPage(reply, 404, "unknown-subdomain", { host: route.host });
    }

    const parsedPath = splitPath(rawPathOf(request.raw.url ?? "/"));
    if (!parsedPath.ok) {
      return sendPage(reply, 400, "bad-path");
    }

    let labelInput: string;
    let path: string[];

    if (route.kind === "apex") {
      const [first, second, ...rest] = parsedPath.segments;
      if (first === undefined) {
        reply.header("content-type", "text/html; charset=utf-8");
        reply.header("content-security-policy", PAGE_CSP);
        reply.header("cache-control", "public, max-age=300");
        return reply.code(200).send(renderLanding(config.baseDomain, config.appUrl));
      }
      if (first !== "n" || second === undefined) {
        return sendPage(reply, 404, "not-found");
      }
      labelInput = second;
      path = rest;
    } else {
      labelInput = route.label;
      path = parsedPath.segments;
    }

    const parsed = parseLabel(labelInput);
    if (!parsed.ok) {
      return sendPage(reply, 400, "invalid-label", { detail: describeProblem(parsed.problem) });
    }
    const label = parsed.label;

    if (isReservedLabel(label, config.reservedLabels)) {
      return sendPage(reply, 404, "reserved", { label });
    }

    const limiterKey = `${request.ip}|${label}`;
    if (!limiter.hit(limiterKey)) {
      reply.header("retry-after", String(limiter.retryAfter(limiterKey)));
      return sendPage(reply, 429, "rate-limited", { label });
    }

    let state: NameState;
    try {
      state = await resolver.resolve(label);
    } catch (error) {
      if (error instanceof RpcError) {
        request.log.warn({ label, code: error.code }, "chain read failed");
        return sendPage(reply, 503, "chain-unavailable", { label });
      }
      throw error;
    }

    if (state.kind === "unregistered") {
      return sendPage(reply, 404, "unknown-name", { label }, `public, max-age=${config.negativeTtlSeconds}`);
    }

    if (state.kind === "expired") {
      const renewUrl =
        config.appUrl === null
          ? undefined
          : `${config.appUrl}/domain/renew?name=${encodeURIComponent(`${label}.arabix`)}`;
      const facts: PageFacts = {
        label,
        expiry: isoDate(state.expiry),
        graceEndsAt: isoDate(state.graceEndsAt),
        ...(renewUrl === undefined ? {} : { renewUrl }),
      };
      return sendPage(reply, 410, "expired", facts, `public, max-age=${config.expiredTtlSeconds}`);
    }

    if (state.contentCid !== null) {
      if (content === null) {
        return sendPage(reply, 503, "not-configured", { label });
      }
      let fetched;
      try {
        fetched = await content.fetch(state.contentCid, path);
      } catch (error) {
        if (error instanceof ContentSourceError) {
          request.log.warn({ label, problem: error.problem }, "content fetch failed");
          if (error.problem === "invalid-path") {
            return sendPage(reply, 400, "bad-path", { label });
          }
          return sendPage(reply, 502, "content-unavailable", { label, detail: error.problem });
        }
        throw error;
      }

      const remainingSeconds = Math.max(0, Math.floor((state.expiry.getTime() - now()) / 1000));
      const maxAge = Math.min(config.contentCacheSeconds, remainingSeconds);

      if (request.headers["if-none-match"] === fetched.etag) {
        reply.header("etag", fetched.etag);
        reply.header("cache-control", `public, max-age=${maxAge}, must-revalidate`);
        return reply.code(304).send();
      }

      reply.header("content-type", fetched.contentType);
      reply.header("content-security-policy", route.kind === "apex" ? SANDBOX_CSP : SITE_CSP);
      reply.header("cache-control", `public, max-age=${maxAge}, must-revalidate`);
      reply.header("etag", fetched.etag);
      reply.header("content-length", String(fetched.body.byteLength));
      reply.header("x-arabix-name", `${label}.arabix`);
      reply.header("x-arabix-content-cid", fetched.cid);
      reply.header("x-arabix-content-verified", fetched.verified);
      return reply.code(200).send(Buffer.from(fetched.body));
    }

    if (state.contentProblem !== null) {
      return sendPage(reply, 409, "unsupported-content", { label, detail: state.contentProblem });
    }

    if (state.websiteUrl !== null) {
      const target = validateExternalTarget(state.websiteUrl, { baseDomain: config.baseDomain });
      if (!target.ok) {
        request.log.info({ label, problem: target.problem }, "recorded website target refused");
        return sendPage(reply, 409, "unsafe-target", { label, detail: describeTargetProblem(target.problem) });
      }
      reply.header("location", target.url);
      reply.header("cache-control", "no-store");
      reply.header("content-type", "text/html; charset=utf-8");
      reply.header("content-security-policy", PAGE_CSP);
      return reply.code(302).send(renderRedirect(target.url, label));
    }

    return sendPage(reply, 404, "no-content", { label }, `public, max-age=${config.negativeTtlSeconds}`);
  }

  app.get("/", handle);
  app.get("/*", handle);

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, "unhandled gateway error");
    if (reply.sent) return;
    sendPage(reply, 500, "internal");
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return sendPage(reply, 405, "method-not-allowed");
    }
    return sendPage(reply, 404, "not-found");
  });

  return app;
}

function isoDate(value: Date): string {
  const iso = value.toISOString();
  return iso.slice(0, 10);
}
