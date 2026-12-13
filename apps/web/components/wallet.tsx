"use client";

import Link from "next/link";
import { useConnection, useConnect, useConnectors, useDisconnect, useSwitchChain } from "wagmi";
import type { ReactNode } from "react";

import { activeChain } from "../lib/chains";
import { formatEth, shortAddress } from "../lib/format";
import { useNativeBalance } from "../lib/hooks";
import { describeError } from "../lib/errors";
import { Alert, Spinner } from "./ui";

/** The connected account, or `null`. Chain mismatches are reported separately. */
export function useWallet() {
  const connection = useConnection();
  return {
    address: connection.address,
    isConnected: connection.isConnected,
    chainId: connection.chainId,
    connector: connection.connector,
    wrongChain: connection.isConnected && connection.chainId !== activeChain.id,
  };
}

export function WalletChip() {
  const { address, isConnected, wrongChain } = useWallet();
  const balance = useNativeBalance(address);

  if (!isConnected || address === undefined) {
    return (
      <Link className="btn btn-primary btn-sm" href="/connect">
        ربط المحفظة
      </Link>
    );
  }

  return (
    <Link className="btn btn-sm" href="/connect" title={address}>
      {wrongChain ? <span className="badge badge-warning">شبكة مختلفة</span> : null}
      <span className="mono">{shortAddress(address)}</span>
      {balance.data === undefined ? null : (
        <span className="tiny muted" dir="ltr">
          {formatEth(balance.data, 3)} ETH
        </span>
      )}
    </Link>
  );
}

/** Connector list. Only browser-extension wallets: no WalletConnect project id is configured. */
export function ConnectPanel() {
  const connectors = useConnectors();
  const { mutate, isPending, error } = useConnect();
  const { isConnected, address } = useWallet();
  const { mutate: disconnect } = useDisconnect();

  if (isConnected && address !== undefined) {
    return (
      <div className="stack">
        <Alert tone="success" title="المحفظة مربوطة">
          <span className="mono">{address}</span>
        </Alert>
        <button type="button" className="btn" onClick={() => disconnect()}>
          فصل المحفظة
        </button>
      </div>
    );
  }

  return (
    <div className="stack">
      {connectors.map((connector) => (
        <button
          key={connector.uid}
          type="button"
          className="btn btn-block"
          disabled={isPending}
          onClick={() => mutate({ connector })}
        >
          {isPending ? <Spinner /> : null}
          {connector.name}
        </button>
      ))}
      {error === null ? null : <Alert tone="danger" title="تعذّر ربط المحفظة">{describeError(error).detail}</Alert>}
    </div>
  );
}

export function ChainNotice() {
  const { isConnected, wrongChain } = useWallet();
  const { mutate, isPending, error } = useSwitchChain();

  if (!isConnected || !wrongChain) return null;

  return (
    <Alert tone="warning" title={`المحفظة على شبكة أخرى (${activeChain.name} مطلوبة)`}>
      <div className="stack" style={{ gap: 8 }}>
        <span>كل القراءات والكتابات في هذا التطبيق تحدث على {activeChain.name} فقط.</span>
        <button
          type="button"
          className="btn btn-sm"
          disabled={isPending}
          onClick={() => mutate({ chainId: activeChain.id })}
        >
          {isPending ? "جارٍ التبديل…" : `التبديل إلى ${activeChain.name}`}
        </button>
        {error === null ? null : <span className="mono">{describeError(error).detail}</span>}
      </div>
    </Alert>
  );
}

/** Gate for pages that write to the chain. */
export function RequireWallet({ children }: { children: ReactNode }) {
  const { isConnected } = useWallet();
  if (isConnected) return <>{children}</>;
  return (
    <div className="stack">
      <Alert tone="info" title="اربط محفظتك للمتابعة">
        التسجيل والتجديد وتعديل السجلات كلها معاملات على الشبكة، وتحتاج محفظة مربوطة على{" "}
        {activeChain.name}.
      </Alert>
      <ConnectPanel />
    </div>
  );
}
