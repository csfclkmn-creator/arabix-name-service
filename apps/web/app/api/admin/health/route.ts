/**
 * Protected diagnostics endpoint.
 *
 * Why this exists at all: the chain is public, but the operational picture around it is not. RPC
 * latency, the RPC's finality depth, indexer configuration and process uptime describe our
 * infrastructure, and they belong to whoever operates it, not to every visitor of the app. So the
 * panel reads them from here, and this route refuses anyone who cannot prove, with a wallet
 * signature, that they hold an administrative role on chain.
 *
 * The server holds no key: it verifies a signature and then asks the contracts the same question
 * the UI asks. Nothing here can change state on chain, and nothing here returns a secret.
 */

import { createPublicClient, http } from "viem";
import { NextResponse } from "next/server";

import { multisigAbi, rolesAbi } from "../../../../lib/admin-abi";
import { adminDeployment } from "../../../../lib/admin-config";
import {
  diagnosticsRejection,
  parseDiagnosticsRequest,
  verifyDiagnosticsSignature,
  type DiagnosticsRequest,
} from "../../../../lib/admin-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Single-use nonces for the replay window. Process-local; docs/admin.md states the limit. */
const usedNonces = new Map<string, number>();
const PROCESS_STARTED_AT = Date.now();

function pruneNonces(nowSeconds: number): void {
  for (const [nonce, usedAt] of usedNonces) {
    if (nowSeconds - usedAt > 900) usedNonces.delete(nonce);
  }
}

function unauthorized(detail: string) {
  return NextResponse.json({ error: "unauthorized", detail }, { status: 401 });
}

function forbidden(detail: string) {
  return NextResponse.json({ error: "forbidden", detail }, { status: 403 });
}

interface RoleAnswers {
  readonly treasurer: boolean;
  readonly multisigOwner: boolean;
}

/** Ask the contracts, from the server, whether this address holds an administrative role. */
async function readRoles(address: `0x${string}`): Promise<RoleAnswers | null> {
  const deployment = adminDeployment;
  if (deployment === null) return null;

  const client = createPublicClient({ transport: http(process.env.NEXT_PUBLIC_RPC_URL ?? "https://sepolia.base.org") });

  const treasurer = await client.readContract({
    address: deployment.roles,
    abi: rolesAbi,
    functionName: "isTreasurer",
    args: [address],
  });

  const multisigOwner =
    deployment.multisig === null
      ? false
      : await client
          .readContract({ address: deployment.multisig, abi: multisigAbi, functionName: "isOwner", args: [address] })
          .catch(() => false);

  return { treasurer, multisigOwner };
}

interface HealthPayload {
  readonly generatedAt: string;
  readonly chain: {
    readonly chainId: number | null;
    readonly headBlock: string | null;
    readonly headTime: string | null;
    readonly finalizedBlock: string | null;
    readonly finalityDepth: string | null;
    readonly latencyMs: number | null;
    readonly error: string | null;
  };
  readonly indexer: {
    readonly configured: boolean;
    readonly status: "not_configured" | "configured_unprobed";
    readonly note: string;
  };
  readonly process: { readonly uptimeSeconds: number; readonly runtime: string };
  readonly caller: { readonly address: string; readonly roles: RoleAnswers };
}

async function readHealth(request: DiagnosticsRequest, roles: RoleAnswers): Promise<HealthPayload> {
  const started = Date.now();
  const client = createPublicClient({ transport: http(process.env.NEXT_PUBLIC_RPC_URL ?? "https://sepolia.base.org") });

  let chain: HealthPayload["chain"] = {
    chainId: null,
    headBlock: null,
    headTime: null,
    finalizedBlock: null,
    finalityDepth: null,
    latencyMs: null,
    error: null,
  };

  try {
    const [chainId, head] = await Promise.all([client.getChainId(), client.getBlock({ blockTag: "latest" })]);
    const finalized = await client.getBlock({ blockTag: "finalized" }).catch(() => null);

    chain = {
      chainId,
      headBlock: head.number.toString(),
      headTime: new Date(Number(head.timestamp) * 1000).toISOString(),
      finalizedBlock: finalized === null ? null : finalized.number.toString(),
      finalityDepth: finalized === null ? null : (head.number - finalized.number).toString(),
      latencyMs: Date.now() - started,
      error: null,
    };
  } catch (error) {
    chain = { ...chain, error: error instanceof Error ? error.message : "rpc read failed", latencyMs: Date.now() - started };
  }

  // The indexer is a separate service with its own database. This route does not reach into it:
  // it reports whether the deployment is configured for one, and says plainly that it did not
  // probe it, rather than presenting an unprobed service as healthy.
  const indexerConfigured = (process.env.DATABASE_URL ?? "").trim().length > 0;

  return {
    generatedAt: new Date().toISOString(),
    chain,
    indexer: {
      configured: indexerConfigured,
      status: indexerConfigured ? "configured_unprobed" : "not_configured",
      note: indexerConfigured
        ? "A database URL is configured for the indexer; this endpoint does not query it."
        : "No indexer database is configured for this deployment, so indexed figures come from the app's own log scan.",
    },
    process: {
      uptimeSeconds: Math.round((Date.now() - PROCESS_STARTED_AT) / 1000),
      runtime: `node ${process.version}`,
    },
    caller: { address: request.address, roles },
  };
}

export async function POST(request: Request) {
  if (adminDeployment === null) {
    return NextResponse.json(
      { error: "not_configured", detail: "This build has no role record or timelock address configured." },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return unauthorized("A JSON body with a signed message is required.");
  }

  const parsed = parseDiagnosticsRequest(body);
  if (parsed === null) {
    return unauthorized("The request is missing a valid address, timestamp, nonce or signature.");
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  pruneNonces(nowSeconds);

  const rejection = diagnosticsRejection(parsed, nowSeconds, new Set(usedNonces.keys()));
  if (rejection === "expired") return unauthorized("The signed message is outside the five-minute window.");
  if (rejection === "replayed") return unauthorized("That signature has already been used.");

  const valid = await verifyDiagnosticsSignature(parsed);
  if (!valid) return unauthorized("The signature does not match the address it claims.");

  let roles: RoleAnswers | null;
  try {
    roles = await readRoles(parsed.address);
  } catch {
    // The role answer comes from the chain. If the RPC cannot answer, this is not a rejection:
    // the caller proved who they are, and the nonce is not spent, so the request can be retried.
    return NextResponse.json(
      { error: "rpc_unavailable", detail: "The role record could not be read from the chain right now." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
  if (roles === null) return unauthorized("This deployment cannot resolve roles.");
  if (!roles.treasurer && !roles.multisigOwner) {
    return forbidden("That address holds no administrative role and is not a multisig owner.");
  }

  // Only a fully accepted request spends its nonce.
  usedNonces.set(parsed.nonce, nowSeconds);

  return NextResponse.json(await readHealth(parsed, roles), { headers: { "cache-control": "no-store" } });
}

export async function GET() {
  return unauthorized("Sign in with an administrative wallet: POST a signed message to this endpoint.");
}
