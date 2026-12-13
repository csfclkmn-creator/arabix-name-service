import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The diagnostics endpoint is the only server-side route in the app, so it is the only place
 * where "unauthorized API access" is a real question rather than a UI state. These tests drive
 * the actual route handler with a stubbed chain and a stubbed signature check: the pure helpers
 * in lib/admin-auth are covered separately, and this file covers the decisions the handler makes
 * with them.
 */

const readContract = vi.fn();
const verifyMessage = vi.fn();
const getChainId = vi.fn();
const getBlock = vi.fn();

vi.mock("viem", async (importOriginal) => {
  const actual = await importOriginal<typeof import("viem")>();
  return {
    ...actual,
    createPublicClient: () => ({ readContract, getChainId, getBlock }),
    verifyMessage: (...args: unknown[]) => verifyMessage(...args),
  };
});

const ROLES = "0x2222222222222222222222222222222222222222";
const TIMELOCK = "0x3333333333333333333333333333333333333333";
const MULTISIG = "0x4444444444444444444444444444444444444444";
const CALLER = "0x5555555555555555555555555555555555555555";

const SIGNATURE = `0x${"ab".repeat(65)}`;

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    address: CALLER,
    issuedAt: Math.floor(Date.now() / 1000),
    nonce: "0123456789abcdef",
    signature: SIGNATURE,
    ...overrides,
  };
}

function post(payload: unknown): Request {
  return new Request("https://app.example/api/admin/health", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

type Route = typeof import("../app/api/admin/health/route");

async function loadRoute(configured = true): Promise<Route> {
  vi.resetModules();
  if (configured) {
    process.env.NEXT_PUBLIC_ROLES_ADDRESS = ROLES;
    process.env.NEXT_PUBLIC_TIMELOCK_ADDRESS = TIMELOCK;
    process.env.NEXT_PUBLIC_MULTISIG_ADDRESS = MULTISIG;
    process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
    process.env.NEXT_PUBLIC_RPC_URL = "https://sepolia.base.org";
  } else {
    delete process.env.NEXT_PUBLIC_ROLES_ADDRESS;
    delete process.env.NEXT_PUBLIC_TIMELOCK_ADDRESS;
    delete process.env.NEXT_PUBLIC_MULTISIG_ADDRESS;
  }
  return (await import("../app/api/admin/health/route")) as Route;
}

describe("POST /api/admin/health", () => {
  beforeEach(() => {
    readContract.mockReset();
    verifyMessage.mockReset();
    getChainId.mockReset();
    getBlock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("refuses a GET: diagnostics are never readable without a signature", async () => {
    const route = await loadRoute();
    const response = await route.GET();
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "unauthorized" });
  });

  it("answers 503 when the build has no role record configured", async () => {
    const route = await loadRoute(false);
    const response = await route.POST(post(body()));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "not_configured" });
  });

  it("refuses a body that is not JSON", async () => {
    const route = await loadRoute();
    const request = new Request("https://app.example/api/admin/health", { method: "POST", body: "not json" });
    expect((await route.POST(request)).status).toBe(401);
  });

  it("refuses a malformed request before touching the chain", async () => {
    const route = await loadRoute();

    const payloads = [
      body({ address: "not-an-address" }),
      body({ issuedAt: "now" }),
      body({ nonce: "short" }),
      body({ signature: "0xdead" }),
      {},
    ];
    const responses = await Promise.all(payloads.map((payload) => route.POST(post(payload))));
    for (const response of responses) {
      expect(response.status).toBe(401);
    }

    expect(readContract).not.toHaveBeenCalled();
  });

  it("refuses a signature outside the five-minute window", async () => {
    const route = await loadRoute();
    const stale = Math.floor(Date.now() / 1000) - 301;
    const response = await route.POST(post(body({ issuedAt: stale })));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ detail: expect.stringContaining("five-minute") });
    expect(verifyMessage).not.toHaveBeenCalled();
  });

  it("refuses a signature that does not match the claimed address", async () => {
    const route = await loadRoute();
    verifyMessage.mockResolvedValue(false);

    const response = await route.POST(post(body()));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ detail: expect.stringContaining("does not match") });
    expect(readContract).not.toHaveBeenCalled();
  });

  it("refuses an address that holds no administrative role", async () => {
    const route = await loadRoute();
    verifyMessage.mockResolvedValue(true);
    readContract.mockResolvedValue(false);

    const response = await route.POST(post(body({ nonce: "aaaaaaaaaaaaaaaa" })));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "forbidden" });
  });

  it("serves diagnostics to a treasurer, and only then", async () => {
    const route = await loadRoute();
    verifyMessage.mockResolvedValue(true);
    readContract.mockResolvedValue(true);
    getChainId.mockResolvedValue(84532);
    getBlock.mockResolvedValue({ number: 100n, timestamp: 1_800_000_000n });

    const response = await route.POST(post(body({ nonce: "bbbbbbbbbbbbbbbb" })));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");

    const payload = await response.json();
    expect(payload.caller.address).toBe(CALLER);
    expect(payload.caller.roles.treasurer).toBe(true);
    expect(payload.chain.chainId).toBe(84532);
    expect(payload.chain.headBlock).toBe("100");
  });

  it("spends a nonce once: the same signature cannot be replayed", async () => {
    const route = await loadRoute();
    verifyMessage.mockResolvedValue(true);
    readContract.mockResolvedValue(true);
    getChainId.mockResolvedValue(84532);
    getBlock.mockResolvedValue({ number: 1n, timestamp: 1n });

    const payload = body({ nonce: "cccccccccccccccc" });
    expect((await route.POST(post(payload))).status).toBe(200);

    const replay = await route.POST(post(payload));
    expect(replay.status).toBe(401);
    expect(await replay.json()).toMatchObject({ detail: expect.stringContaining("already been used") });
  });

  it("answers 503 when the chain cannot be read, and does not spend the nonce", async () => {
    const route = await loadRoute();
    verifyMessage.mockResolvedValue(true);
    readContract.mockRejectedValue(new Error("HTTP request failed"));

    const payload = body({ nonce: "dddddddddddddddd" });
    const response = await route.POST(post(payload));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "rpc_unavailable" });

    // The same request is accepted once the chain answers again.
    readContract.mockResolvedValue(true);
    getChainId.mockResolvedValue(84532);
    getBlock.mockResolvedValue({ number: 2n, timestamp: 2n });
    expect((await route.POST(post(payload))).status).toBe(200);
  });
});
