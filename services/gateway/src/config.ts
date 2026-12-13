/**
 * Gateway configuration.
 *
 * Every value is required to be explicit: there is no default base domain and no default RPC,
 * because a gateway that silently starts against the wrong chain would serve wrong content
 * under a trusted name. The one optional block is IPFS: with no gateway configured the service
 * still resolves names and still forwards to their conventional URLs, and says plainly that it
 * cannot serve content.
 *
 * Boolean flags are parsed strictly. `Boolean("false")` is `true`, so a coercion would turn
 * every "false" in a .env file into an enabled switch.
 */

import "dotenv/config";

import { z } from "zod";

import { RESERVED_LABELS } from "./labels.js";
import { isIpLiteral, isPrivateHost } from "./net.js";

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "expected a 20-byte hex address");

const flag = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((value) => value === "true" || value === "1" || value === "yes");

const positiveInt = (fallback: number, max: number) => z.coerce.number().int().min(1).max(max).default(fallback);

const schema = z.object({
  // --- chain ---------------------------------------------------------------
  ARABIX_RPC_URL: z.string().url(),
  ARABIX_CHAIN_ID: positiveInt(84532, 2_147_483_647),
  ARABIX_REGISTRY: address,
  ARABIX_RESOLVER: address.optional(),

  // --- serving -------------------------------------------------------------
  GATEWAY_PORT: positiveInt(8080, 65535),
  GATEWAY_BASE_DOMAIN: z.string().min(3),
  GATEWAY_PUBLIC_SCHEME: z.enum(["http", "https"]).default("https"),
  /** Where the registrar app lives, for the "renew this name" link on the 410 page. */
  GATEWAY_APP_URL: z.string().url().optional(),
  /** Optional in-process TLS, for a host that terminates directly instead of behind a proxy. */
  GATEWAY_TLS_CERT_PATH: z.string().min(1).optional(),
  GATEWAY_TLS_KEY_PATH: z.string().min(1).optional(),

  // --- content -------------------------------------------------------------
  IPFS_GATEWAY_URL: z.string().optional(),
  GATEWAY_ALLOW_PRIVATE_UPSTREAMS: flag.default(false),
  GATEWAY_CONTENT_MAX_BYTES: positiveInt(5 * 1024 * 1024, 64 * 1024 * 1024),
  GATEWAY_CONTENT_TIMEOUT_MS: positiveInt(10_000, 120_000),
  GATEWAY_CONTENT_CACHE_SECONDS: positiveInt(60, 3600),

  // --- resolution cache ----------------------------------------------------
  GATEWAY_RESOLUTION_TTL_SECONDS: positiveInt(60, 3600),
  GATEWAY_NEGATIVE_TTL_SECONDS: positiveInt(10, 600),
  GATEWAY_EXPIRED_TTL_SECONDS: positiveInt(30, 3600),
  GATEWAY_CACHE_MAX_ENTRIES: positiveInt(5000, 1_000_000),

  // --- protection ----------------------------------------------------------
  GATEWAY_RATE_LIMIT_PER_MINUTE: positiveInt(120, 100_000),
  GATEWAY_RESERVED_LABELS: z.string().optional(),

  // --- legacy --------------------------------------------------------------
  /** Kept so an older .env still loads; the gateway stops at expiry, so it is not used. */
  GRACE_PERIOD_DAYS: z.coerce.number().int().min(0).max(366).default(30),
});

export interface ChainSettings {
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly registry: `0x${string}`;
  readonly resolver?: `0x${string}`;
}

export interface TlsSettings {
  readonly certPath: string;
  readonly keyPath: string;
}

export interface GatewayConfig {
  readonly port: number;
  readonly baseDomain: string;
  readonly publicScheme: "http" | "https";
  readonly appUrl: string | null;
  readonly tls: TlsSettings | null;
  readonly ipfsGateways: readonly string[];
  readonly allowPrivateUpstreams: boolean;
  readonly contentMaxBytes: number;
  readonly contentTimeoutMs: number;
  readonly contentCacheSeconds: number;
  readonly resolutionTtlSeconds: number;
  readonly negativeTtlSeconds: number;
  readonly expiredTtlSeconds: number;
  readonly cacheMaxEntries: number;
  readonly rateLimitPerMinute: number;
  readonly reservedLabels: readonly string[];
  readonly chain: ChainSettings;
}

const DOMAIN_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** Validates the conventional domain the wildcard lives under. */
export function parseBaseDomain(raw: string): string {
  const candidate = raw.trim().toLowerCase().replace(/\.$/, "");

  if (candidate.includes("*")) {
    throw new Error("GATEWAY_BASE_DOMAIN must not contain a wildcard: configure the apex, e.g. arabix.com");
  }
  if (candidate.includes("/") || candidate.includes(":") || candidate.includes(" ") || candidate.includes("@")) {
    throw new Error("GATEWAY_BASE_DOMAIN must be a bare hostname, with no scheme, port, path or credentials");
  }
  if (isIpLiteral(candidate) || /^[0-9.]+$/.test(candidate)) {
    throw new Error("GATEWAY_BASE_DOMAIN must be a domain name, not an IP address");
  }
  if (candidate === "localhost" || isPrivateHost(candidate)) {
    throw new Error("GATEWAY_BASE_DOMAIN must be a public domain name");
  }

  const labels = candidate.split(".");
  if (labels.length < 2) {
    throw new Error("GATEWAY_BASE_DOMAIN must have at least two labels, e.g. arabix.com");
  }
  for (const label of labels) {
    if (!DOMAIN_LABEL.test(label)) {
      throw new Error(`GATEWAY_BASE_DOMAIN has an invalid label: "${label}"`);
    }
  }
  const tld = labels[labels.length - 1];
  if (tld === undefined || !/^[a-z]{2,63}$/.test(tld)) {
    throw new Error("GATEWAY_BASE_DOMAIN must end in a real top-level domain, not a single-label host");
  }

  return candidate;
}

/** Validates one IPFS gateway base URL. */
export function parseIpfsGateway(raw: string, options: { allowPrivate: boolean; baseDomain: string }): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`IPFS_GATEWAY_URL is not a URL: "${raw}"`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`IPFS_GATEWAY_URL must be http or https, got "${url.protocol}"`);
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new Error("IPFS_GATEWAY_URL must not carry credentials");
  }
  if (url.search.length > 0 || url.hash.length > 0) {
    throw new Error("IPFS_GATEWAY_URL must be a base URL with no query string or fragment");
  }

  const host = url.hostname.toLowerCase();
  if (!options.allowPrivate && isPrivateHost(host)) {
    throw new Error(
      `IPFS_GATEWAY_URL points at a private or internal address ("${host}"). ` +
        "Set GATEWAY_ALLOW_PRIVATE_UPSTREAMS=true only for a local development gateway.",
    );
  }
  if (host === options.baseDomain || host.endsWith(`.${options.baseDomain}`)) {
    throw new Error("IPFS_GATEWAY_URL must not point back at the gateway's own domain: that is a request loop");
  }

  return url.toString().replace(/\/+$/, "");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid gateway configuration:\n${issues.join("\n")}`);
  }
  const value = parsed.data;

  const baseDomain = parseBaseDomain(value.GATEWAY_BASE_DOMAIN);

  const gatewayUrls = (value.IPFS_GATEWAY_URL ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const ipfsGateways = gatewayUrls.map((entry) =>
    parseIpfsGateway(entry, { allowPrivate: value.GATEWAY_ALLOW_PRIVATE_UPSTREAMS, baseDomain }),
  );

  const appUrl = value.GATEWAY_APP_URL === undefined ? null : stripTrailingSlash(value.GATEWAY_APP_URL);
  if (appUrl !== null) {
    const host = new URL(appUrl).hostname.toLowerCase();
    if (host !== baseDomain && !host.endsWith(`.${baseDomain}`) && !appUrl.startsWith("https://")) {
      throw new Error("GATEWAY_APP_URL must be https when it is not on the gateway's own domain");
    }
  }

  const reserved = (value.GATEWAY_RESERVED_LABELS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);

  const tls =
    value.GATEWAY_TLS_CERT_PATH !== undefined && value.GATEWAY_TLS_KEY_PATH !== undefined
      ? { certPath: value.GATEWAY_TLS_CERT_PATH, keyPath: value.GATEWAY_TLS_KEY_PATH }
      : null;
  if ((value.GATEWAY_TLS_CERT_PATH === undefined) !== (value.GATEWAY_TLS_KEY_PATH === undefined)) {
    throw new Error("GATEWAY_TLS_CERT_PATH and GATEWAY_TLS_KEY_PATH must be set together");
  }

  const chain: ChainSettings = {
    rpcUrl: value.ARABIX_RPC_URL,
    chainId: value.ARABIX_CHAIN_ID,
    registry: value.ARABIX_REGISTRY as `0x${string}`,
    ...(value.ARABIX_RESOLVER === undefined ? {} : { resolver: value.ARABIX_RESOLVER as `0x${string}` }),
  };

  return {
    port: value.GATEWAY_PORT,
    baseDomain,
    publicScheme: value.GATEWAY_PUBLIC_SCHEME,
    appUrl,
    tls,
    ipfsGateways,
    allowPrivateUpstreams: value.GATEWAY_ALLOW_PRIVATE_UPSTREAMS,
    contentMaxBytes: value.GATEWAY_CONTENT_MAX_BYTES,
    contentTimeoutMs: value.GATEWAY_CONTENT_TIMEOUT_MS,
    contentCacheSeconds: value.GATEWAY_CONTENT_CACHE_SECONDS,
    resolutionTtlSeconds: value.GATEWAY_RESOLUTION_TTL_SECONDS,
    negativeTtlSeconds: value.GATEWAY_NEGATIVE_TTL_SECONDS,
    expiredTtlSeconds: value.GATEWAY_EXPIRED_TTL_SECONDS,
    cacheMaxEntries: value.GATEWAY_CACHE_MAX_ENTRIES,
    rateLimitPerMinute: value.GATEWAY_RATE_LIMIT_PER_MINUTE,
    reservedLabels: reserved.length === 0 ? RESERVED_LABELS : [...new Set([...RESERVED_LABELS, ...reserved])],
    chain,
  };
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
