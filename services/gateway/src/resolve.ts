import type { Pool } from "pg";

export const LABEL_PATTERN = /^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])$/;

export type Resolution =
  | { kind: "invalid"; label: string }
  | { kind: "unknown"; label: string }
  | { kind: "expired"; label: string; expiry: Date }
  | { kind: "no-content"; label: string }
  | { kind: "ok"; label: string; codec: string; hash: string; expiry: Date };

/**
 * Normalization is deliberately not applied here: an unnormalized request is rejected
 * instead of silently rewritten, so the address bar and the resolved name never diverge.
 */
export function parseLabel(raw: string): string | null {
  const candidate = raw.trim().toLowerCase();
  return LABEL_PATTERN.test(candidate) ? candidate : null;
}

/**
 * Resolution stops at expiry, not at the end of grace. The grace window only keeps renewal open
 * for the owner (see docs/architecture.md, "Resolution stops at expiry"): an unpaid name must not
 * keep serving a target, which is also what `ArabixResolver` enforces on chain by gating every
 * read on `registry.isActive`.
 */
export async function resolveLabel(pool: Pool, label: string, now: Date = new Date()): Promise<Resolution> {
  const name = await pool.query<{ expiry: Date; codec: string | null; hash: string | null }>(
    `SELECT n.expiry, c.codec, c.hash
       FROM names n
       LEFT JOIN resolver_contenthashes c ON c.token_id = n.token_id
      WHERE n.label = $1`,
    [label],
  );

  const row = name.rows[0];
  if (!row) return { kind: "unknown", label };

  const expiry = new Date(row.expiry);
  if (now > expiry) return { kind: "expired", label, expiry };

  if (!row.codec || !row.hash) return { kind: "no-content", label };
  return { kind: "ok", label, codec: row.codec, hash: row.hash, expiry };
}

export function ipfsUrl(gatewayBase: string, hash: string): string {
  return `${gatewayBase.replace(/\/+$/, "")}/${hash}`;
}
