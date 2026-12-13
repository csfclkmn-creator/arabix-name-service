import type { Address } from "viem";

/**
 * Minimal read/write surface the app needs. The full ABI is generated from the contracts
 * package once a deployment exists; in the skeleton the addresses come from the environment
 * and are empty, so the UI disables registration instead of failing at runtime.
 *
 * Reads go to the registry (availability, records). Writes go to the registrar, which is the
 * only contract that can create or extend a name and the only one that takes payment.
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
    name: "isActive",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "record",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "resolver", type: "address" },
          { name: "expiry", type: "uint64" },
        ],
      },
    ],
  },
] as const;

export const registrarAbi = [
  {
    type: "function",
    name: "priceOf",
    stateMutability: "view",
    inputs: [
      { name: "label", type: "string" },
      { name: "termYears", type: "uint64" },
    ],
    outputs: [{ name: "amount", type: "uint256" }],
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
  {
    type: "function",
    name: "renew",
    stateMutability: "payable",
    inputs: [
      { name: "label", type: "string" },
      { name: "termYears", type: "uint64" },
    ],
    outputs: [{ name: "expiry", type: "uint64" }],
  },
] as const;

export const registryAddress = (process.env.NEXT_PUBLIC_REGISTRY_ADDRESS ?? "") as Address | "";
export const registrarAddress = (process.env.NEXT_PUBLIC_REGISTRAR_ADDRESS ?? "") as Address | "";

export const isConfigured = registryAddress !== "" && registrarAddress !== "";
