#!/usr/bin/env node
/**
 * Local preview: a real chain, the real contracts, a real IPFS fixture, and the gateway in
 * front of them - then, optionally, screenshots of the pages it serves.
 *
 * This is a development tool, not part of the service and not run in CI. It needs `anvil` and
 * `forge` on PATH (or `ANVIL_BIN` / `FORGE_BIN`) and, for the screenshots, a Chrome binary.
 *
 *   node --import tsx services/gateway/scripts/preview.mts --port 8099
 *   node --import tsx services/gateway/scripts/preview.mts --port 8099 --shots /downloads/gateway
 *
 * Everything it creates is local and disposable: an `anvil` process, contract state in that
 * process, and an in-memory IPFS node. No network, no funds, no deployment.
 */

import { mkdirSync } from "node:fs";
import { request as httpRequest } from "node:http";

import { ArabixClient, labelhashOf } from "@arabix/resolution";

import { startHarness } from "../../../packages/resolution/test/integration/harness.js";
import { HttpIpfsContentSource } from "../src/ipfs.js";
import { CachingNameResolver, ChainNameResolver } from "../src/resolve.js";
import { buildServer } from "../src/server.js";

function arg(name: string, fallback: string | undefined): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const port = Number(arg("port", "8099"));
const shotsDir = arg("shots", undefined);
const baseDomain = arg("domain", "arabix.test") ?? "arabix.test";
const chromePath = arg("chrome", process.env["CHROME_PATH"] ?? "/usr/bin/google-chrome") ?? "/usr/bin/google-chrome";

const harness = await startHarness();

// A third name, with a website record the gateway must refuse, so the 409 page can be seen.
await harness.register("clinic", harness.owner);
await harness.write("ArabixResolver", harness.resolver, "setText", [
  labelhashOf("clinic"),
  "url",
  "http://clinic.example/booking",
]);

const client = new ArabixClient({
  chain: { chainId: harness.chainId, rpcUrl: harness.rpcUrl, registry: harness.registry, resolver: harness.resolver },
  textKeys: ["url"],
  metadataKeys: [],
});

// The wall clock the cache compares against. It is moved with chain time below, because in
// production the two advance together; without that, a cached live name would keep its TTL.
let skewMs = 0;
const now = (): number => Date.now() + skewMs;

const resolver = new CachingNameResolver(new ChainNameResolver(client), {
  ttlSeconds: 60,
  negativeTtlSeconds: 10,
  expiredTtlSeconds: 30,
  maxEntries: 100,
  now,
});

const content = new HttpIpfsContentSource({
  gateways: [harness.gatewayBase],
  timeoutMs: 10_000,
  maxBytes: 1024 * 1024,
  allowPrivateUpstreams: true,
});

const app = buildServer({
  config: {
    port,
    baseDomain,
    publicScheme: "http",
    appUrl: "https://app.arabix.test",
    tls: null,
    ipfsGateways: [harness.gatewayBase],
    allowPrivateUpstreams: true,
    contentMaxBytes: 1024 * 1024,
    contentTimeoutMs: 10_000,
    contentCacheSeconds: 60,
    resolutionTtlSeconds: 60,
    negativeTtlSeconds: 10,
    expiredTtlSeconds: 30,
    cacheMaxEntries: 100,
    rateLimitPerMinute: 10_000,
    reservedLabels: ["www", "app", "api", "gateway"],
    chain: {
      rpcUrl: harness.rpcUrl,
      chainId: harness.chainId,
      registry: harness.registry,
      resolver: harness.resolver,
    },
  },
  resolver,
  content,
  now,
  logger: false,
});

await app.listen({ port, host: "127.0.0.1" });

console.log(`gateway: http://127.0.0.1:${port}/  (base domain ${baseDomain})`);
console.log(`  chain:  ${harness.rpcUrl}  registry ${harness.registry}`);
console.log(`  ipfs:   ${harness.gatewayBase}  cid ${harness.siteCid}`);
console.log(`  names:  doctor (site + url), shop (url only), clinic (http url, refused)`);

async function capture(): Promise<void> {
  if (shotsDir === undefined) return;
  mkdirSync(shotsDir, { recursive: true });

  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({
    executablePath: chromePath,
    args: ["--no-sandbox", "--disable-dev-shm-usage", `--host-resolver-rules=MAP * 127.0.0.1`],
  });

  const errors: string[] = [];
  const shoot = async (
    name: string,
    path: string,
    host: string,
    viewport: { width: number; height: number } = { width: 1280, height: 860 },
  ): Promise<void> => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    const page = await context.newPage();
    page.on("console", (message) => {
      // A 4xx page makes Chrome log a failed resource load; that is the page, not a defect.
      if (message.type() === "error" && !message.text().includes("Failed to load resource")) {
        errors.push(`${name}: ${message.text()}`);
      }
    });
    page.on("pageerror", (error) => errors.push(`${name}: ${String(error)}`));

    // A forwarding page answers 302, and a browser would leave for the target. Fulfil the
    // navigation with the bytes the gateway actually sent, so the page itself is what renders.
    await page.route("**/*", async (route) => {
      const target = route.request().url();
      if (!target.includes(`shop.${baseDomain}`)) {
        await route.continue();
        return;
      }
      const body = await rawGet(path, host);
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body });
    });

    const response = await page.goto(`http://${host}:${port}${path}`, { waitUntil: "load" });
    await page.screenshot({ path: `${shotsDir}/${name}.png`, fullPage: true });
    console.log(`  ${name}.png  ${host}${path}  -> ${response?.status() ?? "?"}`);
    await context.close();
  };

  await shoot("01-landing", "/", baseDomain);
  await shoot("02-site", "/", `doctor.${baseDomain}`);
  await shoot("03-unknown-name", "/", `nothing-here.${baseDomain}`);
  await shoot("04-wrong-host", "/", "evil.example");
  await shoot("05-unsafe-target", "/", `clinic.${baseDomain}`);
  await shoot("06-forwarding", "/", `shop.${baseDomain}`);
  await shoot("07-reserved", "/", `www.${baseDomain}`);
  await shoot("08-mobile-landing", "/", baseDomain, { width: 390, height: 844 });

  await harness.increaseTime(366 * 24 * 3600);
  skewMs += 366 * 24 * 3600 * 1000;
  await shoot("09-expired", "/", `doctor.${baseDomain}`);
  await shoot("10-mobile-expired", "/", `doctor.${baseDomain}`, { width: 390, height: 844 });

  await browser.close();
  console.log(errors.length === 0 ? "0 console errors" : `console errors: ${errors.join(" | ")}`);
}

/** Requests the gateway directly, connecting to loopback and sending the name in Host. */
function rawGet(path: string, host: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { hostname: "127.0.0.1", port, path, method: "GET", headers: { host } },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          body += chunk;
        });
        response.on("end", () => resolve(body));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

await capture();

const shutdown = async (): Promise<void> => {
  await app.close();
  await harness.stop();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

if (shotsDir !== undefined) {
  // Screenshot mode is a one-shot: capture, report, stop.
  await shutdown();
} else {
  console.log("serving until interrupted (Ctrl-C)");
}
