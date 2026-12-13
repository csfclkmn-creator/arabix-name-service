/**
 * Deployment configuration.
 *
 * There is no Arabix deployment on any public network, so every address is optional and the
 * app has an explicit "not configured" state rather than a placeholder. Only two addresses are
 * needed from the environment: the rest are discovered from the contracts themselves
 * (`registry.nft()`, `registry.registrar()`, `registry.resolverContract()`,
 * `registrar.treasury()`, `registrar.priceOracle()`, `registrar.paymentToken()`,
 * `registrar.tokenTreasury()`), which keeps the wiring honest when a deployment changes. The
 * marketplace is the one optional address, because nothing on chain points back at it.
 */

import { isAddress, type Address } from "viem";

export interface Deployment {
  readonly registry: Address;
  readonly registrar: Address;
  /**
   * First-party marketplace. Optional: a deployment that has not wired one keeps every listing
   * surface in its "not configured" state rather than guessing an address.
   */
  readonly marketplace: Address | null;
  /** Block the deployment starts at, so log scans do not walk the whole chain. */
  readonly fromBlock: bigint;
  /** Optional explorer for transaction links. Omitted means links are not rendered. */
  readonly explorerUrl: string | null;
}

function address(value: string | undefined): Address | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return isAddress(trimmed, { strict: false }) ? (trimmed as Address) : null;
}

function blockNumber(value: string | undefined): bigint {
  if (value === undefined) return 0n;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return 0n;
  return BigInt(trimmed);
}

/** `null` when the build has no registry address: the UI then disables every write. */
export function readDeployment(): Deployment | null {
  const registry = address(process.env.NEXT_PUBLIC_REGISTRY_ADDRESS);
  const registrar = address(process.env.NEXT_PUBLIC_REGISTRAR_ADDRESS);
  if (registry === null || registrar === null) return null;

  const explorer = process.env.NEXT_PUBLIC_EXPLORER_URL;
  return {
    registry,
    registrar,
    marketplace: address(process.env.NEXT_PUBLIC_MARKETPLACE_ADDRESS),
    fromBlock: blockNumber(process.env.NEXT_PUBLIC_DEPLOY_BLOCK),
    explorerUrl: explorer !== undefined && explorer.trim().length > 0 ? explorer.trim().replace(/\/$/, "") : null,
  };
}

export const deployment: Deployment | null = readDeployment();

/** RPC the app reads through. Base Sepolia's public endpoint is a read-only convenience. */
export const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL ?? "https://sepolia.base.org";

/** Whether the build is pointed at a deployment at all. */
export const isConfigured = deployment !== null;
