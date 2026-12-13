"use client";

import { useState } from "react";

import { AdminGate, GovernanceFooter, IdentityChip, Provenance } from "../../../components/admin";
import { Alert, Badge, Empty, PageHeader, SkeletonRows, Stat } from "../../../components/ui";
import { useWallet } from "../../../components/wallet";
import { ACTIVITY_LABELS } from "../../../lib/activity";
import { classifyLifecycle } from "../../../lib/admin";
import { useAdminIdentity, useNameLookup } from "../../../lib/admin-hooks";
import { formatDate, formatDateTime, shortAddress, shortTokenId } from "../../../lib/format";
import { useActivity } from "../../../lib/hooks";

const STATE_LABELS = {
  active: "نشط",
  grace: "في فترة السماح",
  reclaimable: "قابل للاستعادة",
} as const;

const STATE_TONES = {
  active: "success",
  grace: "warning",
  reclaimable: "danger",
} as const;

export default function AdminNamesPage() {
  const { address } = useWallet();
  const identity = useAdminIdentity(address);
  const [input, setInput] = useState("");
  const [label, setLabel] = useState<string | null>(null);

  const lookup = useNameLookup(label);
  const tokenIds = lookup.data === undefined ? [] : [lookup.data.tokenId];
  const history = useActivity({ tokenIds, address: undefined });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = input
      .trim()
      .toLowerCase()
      .replace(/\.arabix$/, "");
    setLabel(normalized.length === 0 ? null : normalized);
  };

  const state =
    lookup.data === undefined
      ? null
      : classifyLifecycle(lookup.data.expiry, lookup.data.now, lookup.data.gracePeriod);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="الإدارة"
        title="بحث الأسماء"
        description="كل ما هنا يُقرأ مباشرة من السجل وعقد الـ NFT عند كتلة محددة، لا من السجلات المجمّعة. التاريخ المجمّع يظهر أسفل البطاقة ومعلَّم بأنه من السجلات."
        actions={identity.identity === "none" ? undefined : <IdentityChip identity={identity.identity} />}
      />

      <AdminGate>
        <form className="row" style={{ gap: 8 }} onSubmit={submit}>
          <input
            className="input"
            style={{ maxWidth: 320 }}
            placeholder="doctor.arabix"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            aria-label="اسم النطاق"
          />
          <button type="submit" className="btn btn-primary btn-sm">
            اقرأ من السلسلة
          </button>
        </form>

        {label === null ? (
          <Empty title="اكتب اسمًا لقراءته">
            القراءة تشمل <span className="mono">tokenIdOf</span>، <span className="mono">record</span>،{" "}
            <span className="mono">isActive</span>، <span className="mono">expired</span>،{" "}
            <span className="mono">available</span> و<span className="mono">ownerOf</span>.
          </Empty>
        ) : lookup.isPending ? (
          <div className="card">
            <SkeletonRows rows={4} />
          </div>
        ) : lookup.isError || lookup.data === undefined ? (
          <Alert tone="danger" title="تعذّرت قراءة الاسم">
            <span className="mono">
              {lookup.error instanceof Error ? lookup.error.message : "قراءة غير متاحة"}
            </span>
          </Alert>
        ) : (
          <>
            <div className="card stack" style={{ gap: 12 }}>
              <div className="between">
                <h2 style={{ fontSize: "1.05rem", margin: 0 }} dir="ltr">
                  {lookup.data.label}.arabix
                </h2>
                <Provenance source="chain" block={lookup.data.blockNumber} />
              </div>

              <div className="grid-3">
                <Stat
                  label="الحالة"
                  value={
                    <Badge tone={state === null ? "neutral" : STATE_TONES[state]}>
                      {state === null ? "—" : STATE_LABELS[state]}
                    </Badge>
                  }
                  hint={`expired = ${lookup.data.expired ? "true" : "false"}`}
                />
                <Stat
                  label="المالك"
                  value={
                    lookup.data.owner === null ? (
                      "لا يوجد"
                    ) : (
                      <span className="mono" dir="ltr">
                        {shortAddress(lookup.data.owner)}
                      </span>
                    )
                  }
                  hint="ownerOf من عقد الـ NFT"
                />
                <Stat
                  label="ينتهي في"
                  value={lookup.data.expiry === 0n ? "—" : formatDate(lookup.data.expiry)}
                  hint={`فترة السماح ${Number(lookup.data.gracePeriod / 86400n)} يومًا`}
                />
                <Stat label="tokenId" value={<span className="mono">{shortTokenId(lookup.data.tokenId)}</span>} />
                <Stat
                  label="متاح للتسجيل"
                  value={lookup.data.available ? "نعم" : "لا"}
                  hint="available() من السجل"
                />
                <Stat
                  label="الـ resolver"
                  value={
                    lookup.data.resolver === null ? (
                      "—"
                    ) : (
                      <span className="mono" dir="ltr">
                        {shortAddress(lookup.data.resolver)}
                      </span>
                    )
                  }
                />
              </div>

              <p className="tiny muted" style={{ margin: 0 }}>
                وقت السلسلة عند القراءة: {formatDateTime(lookup.data.now)}.
              </p>
            </div>

            <div className="stack" style={{ gap: 10 }}>
              <div className="between">
                <h3 style={{ fontSize: "1rem", margin: 0 }}>تاريخ هذا الاسم</h3>
                <Provenance source="indexed" block={lookup.data.blockNumber} note="من سجلات العقود" />
              </div>
              {history.isPending ? (
                <div className="card">
                  <SkeletonRows rows={3} />
                </div>
              ) : history.isError ? (
                <Alert tone="danger" title="تعذّرت قراءة سجل الاسم">
                  <span className="mono">
                    {history.error instanceof Error ? history.error.message : "قراءة غير متاحة"}
                  </span>
                </Alert>
              ) : (history.data ?? []).length === 0 ? (
                <Empty title="لا أحداث لهذا الاسم">لم يُسجَّل أي حدث لهذا الـ tokenId في نطاق المسح.</Empty>
              ) : (
                <div className="card" style={{ padding: 0, overflow: "hidden" }}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>الكتلة</th>
                        <th>الحدث</th>
                        <th>التفصيل</th>
                        <th>المعاملة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(history.data ?? []).map((item) => (
                        <tr key={item.id}>
                          <td className="mono tiny">{item.blockNumber.toString()}</td>
                          <td>
                            <Badge tone="neutral">{ACTIVITY_LABELS[item.kind]}</Badge>
                          </td>
                          <td className="small">{item.title}</td>
                          <td className="mono tiny" dir="ltr" title={item.txHash}>
                            {item.txHash.slice(0, 10)}…
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        <GovernanceFooter />
      </AdminGate>
    </div>
  );
}
