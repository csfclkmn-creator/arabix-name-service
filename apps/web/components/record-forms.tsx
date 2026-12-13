"use client";

import { useState } from "react";
import { isAddress, type Address, type Hex } from "viem";

import { resolverAbi } from "../lib/abi";
import { deployment } from "../lib/config";
import { formatEth } from "../lib/format";
import { useWriteFlow } from "../lib/write";
import { CopyButton } from "./ui";
import { TxStatus } from "./tx-status";

interface FormProps {
  readonly resolver: Address;
  readonly labelhash: Hex;
  readonly disabled: boolean;
  readonly disabledReason?: string | undefined;
}

function Gate({ disabled, disabledReason }: { disabled: boolean; disabledReason?: string | undefined }) {
  if (!disabled) return null;
  return (
    <p className="tiny" style={{ color: "var(--warning)" }}>
      {disabledReason ?? "التعديل معطّل حتى تتوفر شروط الكتابة."}
    </p>
  );
}

/** `setAddr`: the wallet address the name points at. */
export function AddrForm({ resolver, labelhash, disabled, disabledReason, current }: FormProps & { current: string }) {
  const [value, setValue] = useState(current);
  const flow = useWriteFlow();
  const invalid = value.trim().length > 0 && !isAddress(value.trim(), { strict: false });

  return (
    <form
      className="stack"
      style={{ gap: 10 }}
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || invalid) return;
        const next = value.trim().length === 0 ? "0x0000000000000000000000000000000000000000" : value.trim();
        void flow.send({
          address: resolver,
          abi: resolverAbi,
          functionName: "setAddr",
          args: [labelhash, next as Address],
        });
      }}
    >
      <label className="field">
        <span className="field-label">عنوان المحفظة (addr)</span>
        <input
          className="input mono"
          dir="ltr"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="0x…"
          spellCheck={false}
        />
      </label>
      {invalid ? <span className="field-error">العنوان غير صالح.</span> : null}
      <div className="row">
        <button className="btn btn-sm btn-primary" type="submit" disabled={disabled || invalid || flow.busy}>
          حفظ العنوان
        </button>
        <span className="tiny muted">اتركه فارغًا لمسح السجل (العنوان صفر).</span>
      </div>
      <Gate disabled={disabled} disabledReason={disabledReason} />
      <TxStatus flow={flow} explorerUrl={deployment?.explorerUrl ?? null} />
    </form>
  );
}

/** `setText`: standard text records such as url, email, avatar, description. */
export function TextForm({
  resolver,
  labelhash,
  disabled,
  disabledReason,
  recordKey,
  current,
  label,
  placeholder,
}: FormProps & { recordKey: string; current: string; label: string; placeholder: string }) {
  const [value, setValue] = useState(current);
  const flow = useWriteFlow();

  return (
    <form
      className="stack"
      style={{ gap: 10 }}
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled) return;
        void flow.send({
          address: resolver,
          abi: resolverAbi,
          functionName: "setText",
          args: [labelhash, recordKey, value.trim()],
        });
      }}
    >
      <label className="field">
        <span className="field-label">
          {label} <span className="mono tiny muted">({recordKey})</span>
        </span>
        <input
          className="input"
          dir="ltr"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={placeholder}
          spellCheck={false}
        />
      </label>
      <div className="row">
        <button className="btn btn-sm btn-primary" type="submit" disabled={disabled || flow.busy}>
          حفظ
        </button>
        <span className="tiny muted">اتركه فارغًا لمسح القيمة.</span>
      </div>
      <Gate disabled={disabled} disabledReason={disabledReason} />
      <TxStatus flow={flow} explorerUrl={deployment?.explorerUrl ?? null} />
    </form>
  );
}

/**
 * `setContenthash`: an IPFS CID, encoded as an EIP-1577 content hash. Encoding happens locally
 * with the same codec the resolution SDK decodes with, so a typo fails before it costs gas.
 */
export function ContenthashForm({
  resolver,
  labelhash,
  disabled,
  disabledReason,
  current,
}: FormProps & { current: string }) {
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const flow = useWriteFlow();

  return (
    <form
      className="stack"
      style={{ gap: 10 }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (disabled) return;
        const trimmed = value.trim();
        if (trimmed.length === 0) {
          void flow.send({
            address: resolver,
            abi: resolverAbi,
            functionName: "setContenthash",
            args: [labelhash, "0x" as Hex],
          });
          return;
        }
        try {
          const { encodeIpfsContenthash } = await import("@arabix/resolution");
          const encoded = encodeIpfsContenthash(trimmed);
          setError(null);
          void flow.send({
            address: resolver,
            abi: resolverAbi,
            functionName: "setContenthash",
            args: [labelhash, encoded],
          });
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : String(caught));
        }
      }}
    >
      <label className="field">
        <span className="field-label">محتوى IPFS (contenthash)</span>
        <input
          className="input mono"
          dir="ltr"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="bafy… أو ipfs://bafy…"
          spellCheck={false}
        />
      </label>
      {error === null ? null : <span className="field-error">CID غير صالح: {error}</span>}
      <div className="row">
        <button className="btn btn-sm btn-primary" type="submit" disabled={disabled || flow.busy}>
          حفظ CID
        </button>
        <span className="tiny muted">
          الـ CID عنوان للمحتوى وليس ضمانًا لاستمرار استضافته: المحتوى يبقى ما دام مثبّتًا (pinned) على عقدة.
        </span>
      </div>
      <Gate disabled={disabled} disabledReason={disabledReason} />
      <TxStatus flow={flow} explorerUrl={deployment?.explorerUrl ?? null} />
    </form>
  );
}

/** `setMetadata`: application-specific keys the resolver does not enumerate. */
export function MetadataForm({ resolver, labelhash, disabled, disabledReason }: FormProps) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const flow = useWriteFlow();

  return (
    <form
      className="stack"
      style={{ gap: 10 }}
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || key.trim().length === 0) return;
        void flow.send({
          address: resolver,
          abi: resolverAbi,
          functionName: "setMetadata",
          args: [labelhash, key.trim(), value],
        });
      }}
    >
      <div className="grid-2" style={{ gap: 10 }}>
        <label className="field">
          <span className="field-label">المفتاح</span>
          <input
            className="input mono"
            dir="ltr"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            placeholder="clinic-id"
          />
        </label>
        <label className="field">
          <span className="field-label">القيمة</span>
          <input className="input" dir="ltr" value={value} onChange={(event) => setValue(event.target.value)} />
        </label>
      </div>
      <div className="row">
        <button className="btn btn-sm btn-primary" type="submit" disabled={disabled || key.trim().length === 0 || flow.busy}>
          حفظ metadata
        </button>
        <span className="tiny muted">الحد الأقصى 32 مفتاحًا لكل اسم في عقد الـ resolver.</span>
      </div>
      <Gate disabled={disabled} disabledReason={disabledReason} />
      <TxStatus flow={flow} explorerUrl={deployment?.explorerUrl ?? null} />
    </form>
  );
}

/** Small helper used by the details page to show an address with a copy control. */
export function AddressRow({ value }: { value: string }) {
  return (
    <span className="row" style={{ gap: 4 }}>
      <span className="mono">{value}</span>
      <CopyButton value={value} />
    </span>
  );
}

export function formatRecordValue(value: string): string {
  return value.length === 0 ? "—" : value;
}

export function priceLabel(wei: bigint): string {
  return `${formatEth(wei)} ETH`;
}
