import { baseSepolia } from "wagmi/chains";

/**
 * Base Sepolia only. Mainnet is intentionally absent from this build: adding it is a
 * deployment decision that needs an explicit authorization (see docs/roadmap.md).
 */
export const activeChain = baseSepolia;

export const chainId = activeChain.id;
