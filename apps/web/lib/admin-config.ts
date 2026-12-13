/**
 * Admin panel configuration.
 *
 * Three addresses are not discoverable from the protocol contracts, so they come from the build:
 * the role record, the timelock and the multisig that proposes to it. Everything else the panel
 * shows is discovered from the contracts themselves (`registry.nft()`, `registrar.treasury()`,
 * `registrar.paymentToken()`, ...), which keeps the panel honest when a deployment changes.
 *
 * When these are missing the panel says so and reads nothing, rather than guessing an address.
 */

import { isAddress, type Address } from "viem";

export interface AdminDeployment {
  /** ArabixRoles: the two delegated roles. */
  readonly roles: Address;
  /** TimelockController: owns every administrative power in production. */
  readonly timelock: Address;
  /** Multisig that proposes to the timelock. Optional: some deployments propose directly. */
  readonly multisig: Address | null;
}

function address(value: string | undefined): Address | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return isAddress(trimmed, { strict: false }) ? (trimmed as Address) : null;
}

export function readAdminDeployment(): AdminDeployment | null {
  const roles = address(process.env.NEXT_PUBLIC_ROLES_ADDRESS);
  const timelock = address(process.env.NEXT_PUBLIC_TIMELOCK_ADDRESS);
  if (roles === null || timelock === null) return null;
  return { roles, timelock, multisig: address(process.env.NEXT_PUBLIC_MULTISIG_ADDRESS) };
}

export const adminDeployment: AdminDeployment | null = readAdminDeployment();

/** Whether this build has the addresses the admin panel needs. */
export const isAdminConfigured = adminDeployment !== null;

/** The protected diagnostics endpoint. */
export const DIAGNOSTICS_PATH = "/api/admin/health";
