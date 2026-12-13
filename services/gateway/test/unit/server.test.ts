import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { RpcError } from "@arabix/resolution";
import type { FastifyInstance } from "fastify";

import { ContentSourceError } from "../../src/ipfs.js";
import { buildServer } from "../../src/server.js";
import { FakeContent, FakeResolver, activeState, makeConfig } from "../helpers.js";

const HOST = "arabix.test";
const CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

interface Rig {
  readonly app: FastifyInstance;
  readonly resolver: FakeResolver;
  readonly content: FakeContent | null;
}

const open: FastifyInstance[] = [];

function rig(options: { content?: FakeContent | null; rateLimit?: number; appUrl?: string | null } = {}): Rig {
  const resolver = new FakeResolver();
  const content = options.content === undefined ? new FakeContent() : options.content;
  const app = buildServer({
    config: makeConfig({
      ...(options.rateLimit === undefined ? {} : { rateLimitPerMinute: options.rateLimit }),
      ...(options.appUrl === undefined ? {} : { appUrl: options.appUrl }),
    }),
    resolver,
    content,
    logger: false,
  });
  open.push(app);
  return { app, resolver, content };
}

after(async () => {
  await Promise.all(open.map(async (app) => app.close()));
});

async function get(app: FastifyInstance, url: string, host = HOST, headers: Record<string, string> = {}) {
  return app.inject({ method: "GET", url, headers: { host, ...headers } });
}

describe("the gateway's own pages", () => {
  it("serves the landing page on the apex", async () => {
    const { app } = rig();
    const response = await get(app, "/");
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] ?? "", /text\/html/);
    assert.match(response.headers["content-security-policy"] ?? "", /default-src 'none'/);
    assert.match(response.body, /doctor\.arabix\.test/);
  });

  it("serves health and robots", async () => {
    const { app } = rig();
    const health = await get(app, "/healthz");
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().ok, true);
    assert.equal(health.json().baseDomain, HOST);

    const robots = await get(app, "/robots.txt");
    assert.match(robots.body, /Disallow: \//);
  });

  it("never sets a cookie and never advertises the framework", async () => {
    const { app } = rig();
    const response = await get(app, "/");
    assert.equal(response.headers["set-cookie"], undefined);
    assert.equal(response.headers["x-powered-by"], undefined);
  });
});

describe("host routing", () => {
  it("refuses a foreign host with 421 and serves nothing", async () => {
    const { app, content } = rig();
    const response = await get(app, "/", "evil.example");
    assert.equal(response.statusCode, 421);
    assert.match(response.body, /not served here/i);
    assert.equal(content?.calls.length, 0);
  });

  it("refuses a host with a bad port", async () => {
    const { app } = rig();
    const response = await get(app, "/", `${HOST}:notaport`);
    assert.equal(response.statusCode, 421);
  });

  it("refuses a subdomain of a name", async () => {
    const { app } = rig();
    const response = await get(app, "/", `pay.doctor.${HOST}`);
    assert.equal(response.statusCode, 404);
    assert.match(response.body, /Subdomains are not supported/i);
  });

  it("serves a name on its own subdomain", async () => {
    const { app, resolver, content } = rig();
    resolver.set("doctor", activeState("doctor", { contentCid: CID }));
    const response = await get(app, "/", `doctor.${HOST}`);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["x-arabix-name"], "doctor.arabix");
    assert.equal(response.headers["x-arabix-content-cid"], CID);
    assert.equal(content?.calls[0]?.path.length, 0);
  });

  it("passes a sub-path to the content source", async () => {
    const { app, resolver, content } = rig();
    resolver.set("doctor", activeState("doctor", { contentCid: CID }));
    const response = await get(app, "/about.html", `doctor.${HOST}`);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(content?.calls[0]?.path, ["about.html"]);
  });
});

describe("name states", () => {
  it("404s an unregistered name with a short cache", async () => {
    const { app } = rig();
    const response = await get(app, "/", `nothing.${HOST}`);
    assert.equal(response.statusCode, 404);
    assert.match(response.body, /not registered/i);
    assert.match(response.headers["cache-control"] ?? "", /max-age=10/);
  });

  it("410s an expired name and links the renewal page when the app is configured", async () => {
    const { app, resolver } = rig({ appUrl: "https://app.arabix.test" });
    resolver.set("doctor", {
      kind: "expired",
      label: "doctor",
      expiry: new Date("2026-01-01T00:00:00Z"),
      graceEndsAt: new Date("2026-01-31T00:00:00Z"),
      inGrace: true,
    });
    const response = await get(app, "/", `doctor.${HOST}`);
    assert.equal(response.statusCode, 410);
    assert.match(response.body, /2026-01-01/);
    assert.match(response.body, /domain\/renew\?name=doctor\.arabix/);
  });

  it("404s a live name with no target", async () => {
    const { app, resolver } = rig();
    resolver.set("doctor", activeState("doctor"));
    const response = await get(app, "/", `doctor.${HOST}`);
    assert.equal(response.statusCode, 404);
    assert.match(response.body, /no website/i);
  });

  it("409s a content hash the gateway does not serve", async () => {
    const { app, resolver } = rig();
    resolver.set("doctor", activeState("doctor", { contentProblem: 'content hash codec "ipns" is not served by this gateway' }));
    const response = await get(app, "/", `doctor.${HOST}`);
    assert.equal(response.statusCode, 409);
    assert.match(response.body, /ipns/);
  });

  it("503s when there is no content source configured", async () => {
    const { app, resolver } = rig({ content: null });
    resolver.set("doctor", activeState("doctor", { contentCid: CID }));
    const response = await get(app, "/", `doctor.${HOST}`);
    assert.equal(response.statusCode, 503);
    assert.match(response.body, /No content source/i);
  });

  it("503s when the chain cannot be read, rather than serving a guess", async () => {
    const resolver = new FakeResolver();
    resolver.resolve = async () => {
      throw new RpcError("rpc down", 3);
    };
    const server = buildServer({ config: makeConfig(), resolver, content: new FakeContent(), logger: false });
    open.push(server);
    const response = await get(server, "/", `doctor.${HOST}`);
    assert.equal(response.statusCode, 503);
    assert.match(response.body, /chain could not be read/i);
  });
});

describe("forwarding", () => {
  it("forwards to a validated https target", async () => {
    const { app, resolver, content } = rig();
    resolver.set("shop", activeState("shop", { websiteUrl: "https://shop.example/catalogue" }));
    const response = await get(app, "/", `shop.${HOST}`);
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, "https://shop.example/catalogue");
    assert.match(response.body, /shop\.arabix/);
    assert.equal(content?.calls.length, 0, "forwarding must not fetch anything");
  });

  it("refuses a recorded target that is a script URL", async () => {
    const { app, resolver } = rig();
    resolver.set("shop", activeState("shop", { websiteUrl: "javascript:alert(document.cookie)" }));
    const response = await get(app, "/", `shop.${HOST}`);
    assert.equal(response.statusCode, 409);
    assert.equal(response.headers.location, undefined);
  });

  it("refuses a recorded target on a private address", async () => {
    const { app, resolver } = rig();
    resolver.set("shop", activeState("shop", { websiteUrl: "https://169.254.169.254/latest/meta-data" }));
    const response = await get(app, "/", `shop.${HOST}`);
    assert.equal(response.statusCode, 409);
    assert.equal(response.headers.location, undefined);
  });

  it("refuses a recorded target that points back at the gateway", async () => {
    const { app, resolver } = rig();
    resolver.set("shop", activeState("shop", { websiteUrl: `https://shop.${HOST}/` }));
    const response = await get(app, "/", `shop.${HOST}`);
    assert.equal(response.statusCode, 409);
  });
});

describe("content responses", () => {
  it("sets a site CSP on a name subdomain", async () => {
    const { app, resolver } = rig();
    resolver.set("doctor", activeState("doctor", { contentCid: CID }));
    const response = await get(app, "/", `doctor.${HOST}`);
    const csp = response.headers["content-security-policy"] ?? "";
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.equal(response.headers["x-content-type-options"], "nosniff");
  });

  it("sandboxes a site served on the apex /n/ path, so it cannot share the apex origin", async () => {
    const { app, resolver } = rig();
    resolver.set("doctor", activeState("doctor", { contentCid: CID }));
    const response = await get(app, `/n/doctor`);
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-security-policy"] ?? "", /sandbox/);
  });

  it("answers a matching etag with 304 and no body", async () => {
    const { app, resolver, content } = rig();
    resolver.set("doctor", activeState("doctor", { contentCid: CID }));
    const first = await get(app, "/", `doctor.${HOST}`);
    const etag = first.headers.etag;
    assert.equal(typeof etag, "string");
    const second = await get(app, "/", `doctor.${HOST}`, { "if-none-match": String(etag) });
    assert.equal(second.statusCode, 304);
    assert.equal(second.body, "");
    assert.ok((content?.calls.length ?? 0) >= 1);
  });

  it("caps the content cache at the remaining lifetime", async () => {
    const { app, resolver } = rig();
    resolver.set("doctor", activeState("doctor", { contentCid: CID, expiry: new Date(Date.now() + 5_000) }));
    const response = await get(app, "/", `doctor.${HOST}`);
    const maxAge = Number(/max-age=(\d+)/.exec(response.headers["cache-control"] ?? "")?.[1] ?? "999");
    assert.ok(maxAge <= 5, `expected max-age <= 5, got ${maxAge}`);
  });

  it("502s when the content source fails, and never reflects its message", async () => {
    const content = new FakeContent(new ContentSourceError("upstream-error", "https://internal.example/secret"));
    const { app, resolver } = rig({ content });
    resolver.set("doctor", activeState("doctor", { contentCid: CID }));
    const response = await get(app, "/", `doctor.${HOST}`);
    assert.equal(response.statusCode, 502);
    assert.doesNotMatch(response.body, /internal\.example/);
  });

  it("keeps a traversal attempt inside the same CID", async () => {
    const { app, resolver, content } = rig();
    resolver.set("doctor", activeState("doctor", { contentCid: CID }));
    const response = await get(app, "/%2e%2e/%2e%2e/etc/passwd", `doctor.${HOST}`);
    // Node's HTTP layer resolves dot segments before the handler sees the request, so what
    // arrives is an ordinary path. It is still only ever appended to this name's own CID, and
    // no traversal segment can reach the upstream.
    assert.equal(response.statusCode, 200);
    assert.equal(content?.calls[0]?.cid, CID);
    for (const call of content?.calls ?? []) assert.ok(!call.path.includes(".."));
  });

  it("rejects an encoded separator before it reaches the content source", async () => {
    const { app, resolver, content } = rig();
    resolver.set("doctor", activeState("doctor", { contentCid: CID }));
    const response = await get(app, "/a%2fb", `doctor.${HOST}`);
    assert.equal(response.statusCode, 400);
    assert.equal(content?.calls.length, 0);
  });
});

describe("input guards", () => {
  it("400s a label the protocol would not accept", async () => {
    const { app } = rig();
    const response = await get(app, "/", `ab.${HOST}`);
    assert.equal(response.statusCode, 400);
    assert.match(response.body, /not a valid name/i);
  });

  it("404s a label reserved for infrastructure", async () => {
    const { app } = rig();
    const response = await get(app, "/", `www.${HOST}`);
    assert.equal(response.statusCode, 404);
    assert.match(response.body, /Reserved for infrastructure/i);
  });

  it("405s anything that is not a read", async () => {
    const { app } = rig();
    const response = await app.inject({ method: "POST", url: "/", headers: { host: HOST }, payload: { a: 1 } });
    assert.equal(response.statusCode, 405);
    assert.equal(response.headers.allow, "GET, HEAD");
  });

  it("404s an unknown apex path", async () => {
    const { app } = rig();
    const response = await get(app, "/somewhere");
    assert.equal(response.statusCode, 404);
  });

  it("429s past the per-name rate limit", async () => {
    const { app, resolver } = rig({ rateLimit: 2 });
    resolver.set("doctor", activeState("doctor"));
    await get(app, "/", `doctor.${HOST}`);
    await get(app, "/", `doctor.${HOST}`);
    const third = await get(app, "/", `doctor.${HOST}`);
    assert.equal(third.statusCode, 429);
    assert.ok(Number(third.headers["retry-after"]) >= 1);
  });
});
