import type { Address } from "viem";

/**
 * Minimal read/write surface the app needs. The full ABI is generated from the contracts
 * package once a deployment exists; in the skeleton the address comes from the environment
 * and is empty, so the UI disables registration instead of failing at runtime.
 */
export const registryAbi = [
  {
    type: "function",
    name: "available",
    stateMutability: "view",
    inputs: [{ name: "label", type: "string" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "tokenIdOf",
    stateMutability: "pure",
    inputs: [{ name: "label", type: "string" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "register",
    stateMutability: "payable",
    inputs: [
      { name: "label", type: "string" },
      { name: "owner_", type: "address" },
      { name: "resolver_", type: "address" },
      { name: "termYears", type: "uint64" },
    ],
    outputs: [{ name: "tokenId", type: "uint256" }],
  },
] as const;

export const registryAddress = (process.env.NEXT_PUBLIC_REGISTRY_ADDRESS ?? "") as Address | "";

export const isConfigured = registryAddress !== "";
