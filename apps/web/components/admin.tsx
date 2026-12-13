"use client";

import { useState, type ReactNode } from "react";
import { useSignMessage } from "wagmi";

import { activeChain } from "../lib/chains";
import { adminDeployment, isAdminConfigured, DIAGNOSTICS_PATH } from "../lib/admin-config";
import { canOpenPanel, type AdminIdentity } from "../lib/admin";
import { diagnosticsMessage } from "../lib/admin-auth";
import { useAdminIdentity } from "../lib/admin-hooks";
import { formatDateTime, shortAddress } from "../lib/format";
import { Alert, Badge, Spinner } from "./ui";
import { RequireWallet, useWallet } from "./wallet";

/**
 * Where a number came from.
 *
 * The panel shows two kinds of data and must never blur them: figures derived from contract logs
 * (a history that can lag or be truncated) and figures read from a contract at a block (the
 * chain's own answer). Every card carries one of these labels.
 */
export function Provenance({
  source,
  block,
  confirmations,
  note,
}: {
  source: "indexed" | "chain";
  block: bigint | number | null;
  confirmations?: number | undefined;
  note?: string | undefined;
}) {
  const blockLabel = block === null ? "—" : block.toString();
  return (
    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
      <Badge tone={source === "chain" ? "success" : "info"}>
        {source === "chain" ? "قراءة مؤكَّدة من العقد" : "مُجمَّعة من سجلات العقود"}
      </Badge>
      <span className="tiny muted" dir="ltr">
        block {blockLabel}
        {confirmations === undefined ? "" : ` · ${confirmations} confirmations`}
      </span>
      {note === undefined ? null : <span className="tiny muted">{note}</span>}
    </div>
  );
}

const IDENTITY_LABELS: Readonly<Record<AdminIdentity, { label: string; tone: "success" | "info" | "warning" }>> = {
  treasurer: { label: "أمين الخزنة", tone: "success" },
  governance: { label: "موقِّع في الـ multisig", tone: "info" },
  none: { label: "بدون صلاحية", tone: "warning" },
};

/** The identity chip shown in the panel header. */
export function IdentityChip({ identity }: { identity: AdminIdentity }) {
  const entry = IDENTITY_LABELS[identity];
  return <Badge tone={entry.tone}>{entry.label}</Badge>;
}

/**
 * Gate for the admin panel.
 *
 * Three states are distinguished on purpose, because they call for different answers: a build
 * with no governance addresses cannot read anything; a connected wallet with no role is a
 * deliberate refusal (not a bug and not a login failure); and a wallet with a role sees the panel.
 */
export function AdminGate({ children }: { children: ReactNode }) {
  const { address, isConnected } = useWallet();
  const identity = useAdminIdentity(address);

  if (!isAdminConfigured) {
    return (
      <Alert tone="warning" title="هذا البناء لا يحتوي عناوين الإدارة">
        لوحة الإدارة تحتاج عنوان سجل الأدوار وعنوان الـ timelock في متغيرات البيئة
        (<span className="mono">NEXT_PUBLIC_ROLES_ADDRESS</span> و
        <span className="mono">NEXT_PUBLIC_TIMELOCK_ADDRESS</span>). بدونها لا تُقرأ أي بيانات بدلًا من
        تخمين عنوان.
      </Alert>
    );
  }

  if (!isConnected || address === undefined) {
    return <RequireWallet>{null}</RequireWallet>;
  }

  if (identity.isPending) {
    return (
      <div className="card">
        <Spinner label="جارٍ التحقق من صلاحيتك على السلسلة…" />
      </div>
    );
  }

  if (identity.isError) {
    return (
      <Alert tone="danger" title="تعذّرت قراءة صلاحيتك من السلسلة">
        <span className="mono">
          {identity.error instanceof Error ? identity.error.message : String(identity.error)}
        </span>
      </Alert>
    );
  }

  if (!canOpenPanel(identity.identity)) {
    return (
      <div className="stack" style={{ gap: 12 }}>
        <Alert tone="warning" title="هذه المحفظة لا تحمل أي دور إداري">
          اللوحة مخصّصة لمن يحمل دور أمين الخزنة في عقد الأدوار، أو لمن يملك حصة في الـ multisig
          الذي يقترح على الـ timelock. لا يوجد دور مشغّل: كل تغيير في السياسة يمرّ بالـ timelock. تحقّقنا من ذلك بقراءة{" "}
          <span className="mono" dir="ltr">
            isTreasurer({shortAddress(address)})
          </span>{" "}
          و<span className="mono">isOwner</span> مباشرة من العقود.
        </Alert>
        <p className="small muted">
          كل الأرقام التي تعرضها اللوحة مشتقّة من بيانات عامة على السلسلة، لكن الوصول إليها هنا محصور
          بأصحاب الأدوار، والتشخيصات التشغيلية محميّة على الخادم كذلك.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}

interface DiagnosticsState {
  readonly status: "idle" | "signing" | "loading" | "ok" | "denied" | "error";
  readonly detail: string | null;
  readonly payload: Record<string, unknown> | null;
}

function randomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The protected diagnostics card.
 *
 * It signs a short message with the connected wallet and posts it; the server verifies the
 * signature and then asks the chain whether that address holds a role. No key leaves the wallet,
 * no session secret is minted, and the card shows exactly what the server answered.
 */
export function DiagnosticsCard({ identity }: { identity: AdminIdentity }) {
  const { address } = useWallet();
  const { signMessageAsync } = useSignMessage();
  const [state, setState] = useState<DiagnosticsState>({ status: "idle", detail: null, payload: null });

  const run = async () => {
    if (address === undefined) return;
    setState({ status: "signing", detail: null, payload: null });
    try {
      const issuedAt = Math.floor(Date.now() / 1000);
      const nonce = randomNonce();
      const message = diagnosticsMessage(address, issuedAt, nonce);
      const signature = await signMessageAsync({ message });

      setState({ status: "loading", detail: null, payload: null });
      const response = await fetch(DIAGNOSTICS_PATH, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address, issuedAt, nonce, signature }),
      });
      const body = (await response.json()) as Record<string, unknown>;

      if (response.ok) {
        setState({ status: "ok", detail: null, payload: body });
        return;
      }
      if (response.status === 401 || response.status === 403) {
        setState({
          status: "denied",
          detail: `${response.status} ${String(body.detail ?? body.error ?? "")}`,
          payload: null,
        });
        return;
      }
      setState({ status: "error", detail: `${response.status} ${String(body.detail ?? body.error ?? "")}`, payload: null });
    } catch (error) {
      setState({
        status: "error",
        detail: error instanceof Error ? error.message : "signature rejected",
        payload: null,
      });
    }
  };

  const busy = state.status === "signing" || state.status === "loading";

  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="between">
        <div>
          <strong>تشخيصات النظام</strong>
          <p className="tiny muted" style={{ marginTop: 4 }}>
            تُقرأ من الخادم بعد التحقق من توقيع محفظتك ومن دورك على السلسلة. لا مفاتيح خاصة على الخادم.
          </p>
        </div>
        <IdentityChip identity={identity} />
      </div>

      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn btn-sm" disabled={busy || address === undefined} onClick={() => void run()}>
          {busy ? "جارٍ الطلب…" : "وقّع واطلب التشخيص"}
        </button>
        <span className="tiny muted">
          الشبكة: <span className="mono">{activeChain.name}</span>
        </span>
      </div>

      {state.status === "denied" ? (
        <Alert tone="warning" title="رفض الخادم الطلب">
          <span className="mono" dir="ltr">
            {state.detail}
          </span>
        </Alert>
      ) : null}

      {state.status === "error" ? (
        <Alert tone="danger" title="لم يكتمل الطلب">
          <span className="mono" dir="ltr">
            {state.detail}
          </span>
        </Alert>
      ) : null}

      {state.status === "ok" && state.payload !== null ? (
        <pre
          className="mono tiny"
          dir="ltr"
          style={{ overflowX: "auto", margin: 0, padding: 12, background: "var(--surface-2, #f6f6f7)", borderRadius: 8 }}
        >
          {JSON.stringify(state.payload, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}

/** A compact, labelled list used by the governance page. */
export function AddressList({ addresses, empty }: { addresses: readonly string[]; empty: string }) {
  if (addresses.length === 0) return <span className="small muted">{empty}</span>;
  return (
    <ul className="stack" style={{ gap: 4, margin: 0, paddingInlineStart: 18 }}>
      {addresses.map((entry) => (
        <li key={entry} className="mono small" dir="ltr">
          {entry}
        </li>
      ))}
    </ul>
  );
}

/** Seconds as a short "in 2 days" style hint, from chain time rather than the browser clock. */
export function relativeToChain(target: bigint, now: bigint): string {
  const delta = target - now;
  const abs = delta < 0n ? -delta : delta;
  const hours = Number(abs / 3600n);
  const minutes = Number((abs % 3600n) / 60n);
  const body = hours >= 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
  return delta >= 0n ? `بعد ${body}` : `منذ ${body}`;
}

/** One line of the timelock's record, used on the governance page. */
export function OperationRow({
  id,
  state,
  readyAt,
  now,
  target,
}: {
  id: string;
  state: string;
  readyAt: bigint;
  now: bigint;
  target: string;
}) {
  const tone =
    state === "ready" ? "success" : state === "pending" ? "info" : state === "executed" ? "neutral" : "warning";
  const label =
    state === "ready"
      ? "جاهزة للتنفيذ"
      : state === "pending"
        ? "مجدولة بانتظار المهلة"
        : state === "executed"
          ? "نُفِّذت"
          : state === "cancelled"
            ? "أُلغيت"
            : "انتهت صلاحيتها";

  return (
    <tr>
      <td className="mono tiny" dir="ltr" title={id}>
        {id.slice(0, 10)}…
      </td>
      <td className="mono tiny" dir="ltr">
        {shortAddress(target)}
      </td>
      <td>
        <Badge tone={tone as "success" | "info" | "neutral" | "warning"}>{label}</Badge>
      </td>
      <td className="small nowrap">{formatDateTime(readyAt)}</td>
      <td className="tiny muted nowrap">{relativeToChain(readyAt, now)}</td>
    </tr>
  );
}

/** The governance addresses this build points at, with a plain statement of what they mean. */
export function GovernanceFooter() {
  if (adminDeployment === null) return null;
  return (
    <p className="tiny muted">
      سجل الأدوار: <span className="mono" dir="ltr">{adminDeployment.roles}</span> · الـ timelock:{" "}
      <span className="mono" dir="ltr">{adminDeployment.timelock}</span>
      {adminDeployment.multisig === null ? null : (
        <>
          {" "}
          · الـ multisig: <span className="mono" dir="ltr">{adminDeployment.multisig}</span>
        </>
      )}
    </p>
  );
}
