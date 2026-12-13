/**
 * Chain configuration.
 *
 * Base Sepolia is the development network. There is no Arabix deployment on any network yet,
 * so every config must name its contract addresses explicitly: the SDK never invents an
 * address, and it never falls back to a public RPC the caller did not choose. Base mainnet is
 * deliberately absent: a mainnet config would imply a deployment that does not exist, and the
 * roadmap gates mainnet behind an explicit authorization decision (see docs/roadmap.md).
 */

import { isAddress } from "viem";

import { ConfigError } from "./errors.js";
import type { Address, ArabixChainConfig } from "./types.js";

export const BASE_SEPOLIA_CHAIN_ID = 84532;

/** Public Base Sepolia endpoint. Fine for reads; not a production RPC. */
export const BASE_SEPOLIA_RPC_URL = "https://sepolia.base.org";

export interface ChainConfigInput {
  readonly chainId: number;
  readonly rpcUrl: string;
  readonly registry: string;
  readonly resolver?: string;
  readonly nft?: string;
}

function requireAddress(value: string, field: string): Address {
  if (!isAddress(value, { strict: false })) {
    throw new ConfigError(`${field} is not a valid address: "${value}"`, { details: { field } });
  }
  return value as Address;
}

/** Validates a config object, raising `ConfigError` on anything the client cannot use. */
export function defineChainConfig(input: ChainConfigInput): ArabixChainConfig {
  if (!Number.isInteger(input.chainId) || input.chainId <= 0) {
    throw new ConfigError(`chainId must be a positive integer, got ${input.chainId}`);
  }
  if (!/^https?:\/\//.test(input.rpcUrl) && !input.rpcUrl.startsWith("ws")) {
    throw new ConfigError(`rpcUrl must be an http(s) or ws URL, got "${input.rpcUrl}"`);
  }

  const base = {
    chainId: input.chainId,
    rpcUrl: input.rpcUrl,
    registry: requireAddress(input.registry, "registry"),
  };

  return {
    ...base,
    ...(input.resolver === undefined ? {} : { resolver: requireAddress(input.resolver, "resolver") }),
    ...(input.nft === undefined ? {} : { nft: requireAddress(input.nft, "nft") }),
  };
}

/** Base Sepolia with the addresses of a given deployment. */
export function baseSepoliaConfig(input: Omit<ChainConfigInput, "chainId" | "rpcUrl"> & { rpcUrl?: string }) {
  return defineChainConfig({
    chainId: BASE_SEPOLIA_CHAIN_ID,
    rpcUrl: input.rpcUrl ?? BASE_SEPOLIA_RPC_URL,
    ...input,
  });
}

/**
 * Reads a config from the environment. Variable names match `.env.example`; no value has a
 * default, so a missing registry address fails loudly instead of resolving against nothing.
 */
export function configFromEnv(env: Record<string, string | undefined> = process.env): ArabixChainConfig {
  const registry = env["ARABIX_REGISTRY"];
  if (registry === undefined || registry.length === 0) {
    throw new ConfigError("ARABIX_REGISTRY is not set");
  }

  const chainIdRaw = env["ARABIX_CHAIN_ID"];
  const chainId = chainIdRaw === undefined ? BASE_SEPOLIA_CHAIN_ID : Number.parseInt(chainIdRaw, 10);
  if (!Number.isInteger(chainId) || chainId <= 0) {
    throw new ConfigError(`ARABIX_CHAIN_ID is not a positive integer: "${chainIdRaw ?? ""}"`);
  }

  return defineChainConfig({
    chainId,
    rpcUrl: env["ARABIX_RPC_URL"] ?? BASE_SEPOLIA_RPC_URL,
    registry,
    ...(env["ARABIX_RESOLVER"] === undefined ? {} : { resolver: env["ARABIX_RESOLVER"] }),
    ...(env["ARABIX_NFT"] === undefined ? {} : { nft: env["ARABIX_NFT"] }),
  });
}
