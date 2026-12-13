"use client";

import { useAccount, useConnect, useDisconnect } from "wagmi";

import { activeChain } from "../lib/chains";
import { isConfigured } from "../lib/registry";

export default function Home() {
  const { address, isConnected, chain } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();

  const wrongChain = isConnected && chain?.id !== activeChain.id;

  return (
    <main style={{ maxWidth: 720, margin: "4rem auto", fontFamily: "system-ui", padding: "0 1rem" }}>
      <h1>Arabix Name Service</h1>
      <p>
        سجّل اسمًا مثل <code>doctor.arabix</code> على شبكة Base. الامتداد <code>.arabix</code>{" "}
        مساحة أسماء خاصة بمشروع Arabix وليس نطاقًا معتمدًا من ICANN، ولا يفتحه المتصفح بدون بوابة
        Arabix.
      </p>

      {isConnected ? (
        <section>
          <p>
            Connected: <code>{address}</code> on chain {chain?.id}
          </p>
          {wrongChain ? (
            <p>
              Wrong network: switch your wallet to Base Sepolia (chain {activeChain.id}).
            </p>
          ) : null}
          <button onClick={() => disconnect()}>Disconnect</button>
        </section>
      ) : (
        <section>
          {connectors.map((connector) => (
            <button key={connector.uid} onClick={() => connect({ connector })}>
              Connect {connector.name}
            </button>
          ))}
        </section>
      )}

      <section>
        <h2>Registration</h2>
        {isConfigured ? (
          <p>Registry address configured. Search and registration UI lands in phase 3.</p>
        ) : (
          <p>
            No registry address configured. Set <code>NEXT_PUBLIC_REGISTRY_ADDRESS</code> after a
            Base Sepolia deployment; nothing is deployed from this repository.
          </p>
        )}
      </section>

      <footer>
        <small>
          Base Sepolia only. No mainnet, no real funds. See <code>docs/roadmap.md</code>.
        </small>
      </footer>
    </main>
  );
}
