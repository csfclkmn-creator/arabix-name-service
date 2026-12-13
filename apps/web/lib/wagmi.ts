import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";

import { activeChain } from "./chains";

const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL ?? "https://sepolia.base.org";

export const wagmiConfig = createConfig({
  chains: [activeChain],
  connectors: [injected()],
  transports: {
    [activeChain.id]: http(rpcUrl),
  },
  /**
   * Batching off on purpose. Wagmi would otherwise route reads through Multicall3 at its
   * canonical address, which exists on Base Sepolia but not on a bare local chain, and every
   * read would silently decode to nothing. Reading each contract directly is also what this
   * app claims to do.
   */
  batch: { multicall: false },
  ssr: true,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
