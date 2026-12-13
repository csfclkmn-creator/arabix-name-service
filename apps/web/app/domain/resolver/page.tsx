"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import type { Hex } from "viem";

import { ContenthashForm, MetadataForm, TextForm, AddrForm } from "../../../components/record-forms";
import { TxStatus } from "../../../components/tx-status";
import { Alert, Badge, PageHeader, SkeletonRows } from "../../../components/ui";
import { useWallet } from "../../../components/wallet";
import { registryAbi } from "../../../lib/abi";
import { deployment } from "../../../lib/config";
import { formatDate, shortAddress } from "../../../lib/format";
import {
  parseInput,
  useAuthorization,
  useCanonicalResolver,
  useDomainRecords,
  useMetadataRecord,
  useNameStatus,
  useWiring,
} from "../../../lib/hooks";
import { STATE_LABELS, STATE_TONES } from "../../../lib/state";
import { useWriteFlow } from "../../../lib/write";

function ResolverView() {
  const params = useSearchParams();
  const name = params.get("name") ?? "";
  const input = parseInput(name);
  const wiring = useWiring().wiring;
  const canonical = useCanonicalResolver();
  const { address, isConnected } = useWallet();

  const status = useNameStatus(input, wiring?.nft ?? null);
  const data = status.data?.status;
  const labelhash = (input.parsed?.labelhash ?? null) as Hex | null;
  const resolver = data?.resolver ?? canonical;
  const records = useDomainRecords(labelhash, resolver);
  const authorization = useAuthorization(input.parsed?.tokenId ?? null, address);
  const [metadataKey, setMetadataKey] = useState("");
  const metadata = useMetadataRecord(labelhash, resolver, metadataKey);
  const setResolverFlow = useWriteFlow();

  const authorized = authorization.data?.authorized === true;
  const active = data?.active === true;
  const disabled = !authorized || !active || resolver === null;
  const disabledReason = !active
    ? "الاسم غير نشط: عقد الـ resolver يرفض كل كتابة بعد تاريخ الانتهاء. جدّد الاسم أولًا."
    : !authorized
      ? "المحفظة المربوطة ليست المالك ولا وكيلًا معتمدًا على هذا الاسم."
      : resolver === null
        ? "لا يوجد عقد resolver مضبوط لهذا الاسم."
        : undefined;

  if (input.error !== null || input.parsed === null) {
    return (
      <div className="stack" style={{ gap: 16 }}>
        <PageHeader eyebrow="السجلات" title="إعدادات السجلات" />
        <Alert tone="danger" title="اسم غير صالح">
          {input.error ?? "مرّر اسمًا في الرابط."}
        </Alert>
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="السجلات"
        title={`إعدادات سجلات ${input.parsed.name}`}
        description="كل حفظ هنا معاملة على السلسلة يتحقق منها عقد الـ resolver مع السجل قبل التنفيذ. الاسم المنتهي لا يقبل أي كتابة."
        actions={
          <Link className="btn btn-ghost btn-sm" href={`/domain?name=${encodeURIComponent(input.parsed.name)}`}>
            صفحة الاسم
          </Link>
        }
      />

      {status.isPending ? (
        <div className="card">
          <SkeletonRows rows={4} />
        </div>
      ) : data === undefined ? null : !data.exists ? (
        <Alert tone="warning" title="الاسم غير مسجّل">
          سجّل الاسم أولًا، ثم عد إلى هنا لضبط سجلاته.
        </Alert>
      ) : (
        <>
          <div className="card stack" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 10 }}>
              <Badge tone={STATE_TONES[data.state]}>{STATE_LABELS[data.state]}</Badge>
              <Badge tone={authorized ? "success" : "neutral"}>
                {authorized ? "مصرّح بالكتابة" : "غير مصرّح بالكتابة"}
              </Badge>
              <span className="tiny muted">ينتهي {formatDate(data.expiry)}</span>
            </div>
            <dl className="kv">
              <dt>المالك</dt>
              <dd className="mono">{data.owner}</dd>
              <dt>resolver السجل</dt>
              <dd className="mono">{data.resolver ?? "غير مضبوط (سيُستخدم الـ resolver القياسي)"}</dd>
              <dt>الـ resolver القياسي</dt>
              <dd className="mono">{canonical ?? "—"}</dd>
              <dt>isAuthorizedForName</dt>
              <dd className="mono">{authorization.data === undefined ? "—" : String(authorization.data.authorized)}</dd>
              <dt>isNameOperator</dt>
              <dd className="mono">{authorization.data === undefined ? "—" : String(authorization.data.operator)}</dd>
            </dl>

            {data.resolver === null && canonical !== null ? (
              <div className="stack" style={{ gap: 8 }}>
                <Alert tone="info" title="هذا الاسم لا يشير إلى resolver">
                  الكتابة إلى الـ resolver القياسي ستنجح، لكن السجل لن يعرض السجلات لأن المؤشر صفر. اضبط المؤشر أولًا
                  عبر <span className="mono">registry.setResolver</span>.
                </Alert>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={setResolverFlow.busy}
                  onClick={() =>
                    void setResolverFlow.send({
                      address: deployment?.registry ?? "0x",
                      abi: registryAbi,
                      functionName: "setResolver",
                      args: [input.parsed!.tokenId, canonical],
                    })
                  }
                >
                  اضبط الـ resolver القياسي
                </button>
                <TxStatus flow={setResolverFlow} explorerUrl={deployment?.explorerUrl ?? null} />
              </div>
            ) : null}
          </div>

          {!isConnected ? (
            <Alert tone="info" title="لا يمكن الحفظ بدون محفظة">
              اربط محفظة من صفحة <Link href="/connect">المحفظة</Link>. الحقول تظهر للقراءة فقط الآن.
            </Alert>
          ) : null}

          {resolver === null ? (
            <Alert tone="warning" title="لا يوجد عقد resolver">
              لا يمكن حفظ أي سجل بدون عقد resolver.
            </Alert>
          ) : (
            <div className="grid-2" style={{ gap: 18 }}>
              <section className="card stack" style={{ gap: 14 }}>
                <h2 style={{ fontSize: "1rem" }}>العنوان والموقع</h2>
                <AddrForm
                  resolver={resolver}
                  labelhash={labelhash!}
                  disabled={disabled}
                  {...(disabledReason === undefined ? {} : { disabledReason })}
                  current={records.data?.address ?? ""}
                />
                <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: 0 }} />
                <TextForm
                  resolver={resolver}
                  labelhash={labelhash!}
                  disabled={disabled}
                  {...(disabledReason === undefined ? {} : { disabledReason })}
                  recordKey="url"
                  label="الموقع التقليدي"
                  placeholder="https://example.com"
                  current={records.data?.text["url"] ?? ""}
                />
                <TextForm
                  resolver={resolver}
                  labelhash={labelhash!}
                  disabled={disabled}
                  {...(disabledReason === undefined ? {} : { disabledReason })}
                  recordKey="email"
                  label="البريد"
                  placeholder="you@example.com"
                  current={records.data?.text["email"] ?? ""}
                />
                <TextForm
                  resolver={resolver}
                  labelhash={labelhash!}
                  disabled={disabled}
                  {...(disabledReason === undefined ? {} : { disabledReason })}
                  recordKey="avatar"
                  label="الصورة"
                  placeholder="https://…/avatar.png"
                  current={records.data?.text["avatar"] ?? ""}
                />
                <TextForm
                  resolver={resolver}
                  labelhash={labelhash!}
                  disabled={disabled}
                  {...(disabledReason === undefined ? {} : { disabledReason })}
                  recordKey="description"
                  label="الوصف"
                  placeholder="وصف قصير"
                  current={records.data?.text["description"] ?? ""}
                />
              </section>

              <section className="card stack" style={{ gap: 14 }}>
                <h2 style={{ fontSize: "1rem" }}>المحتوى والـ metadata</h2>
                <ContenthashForm
                  resolver={resolver}
                  labelhash={labelhash!}
                  disabled={disabled}
                  {...(disabledReason === undefined ? {} : { disabledReason })}
                  current={records.data?.contenthash ?? ""}
                />
                <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: 0 }} />
                <MetadataForm
                  resolver={resolver}
                  labelhash={labelhash!}
                  disabled={disabled}
                  {...(disabledReason === undefined ? {} : { disabledReason })}
                />
                <div className="panel stack" style={{ gap: 8 }}>
                  <label className="field">
                    <span className="field-label">قراءة metadata بمفتاح</span>
                    <input
                      className="input mono"
                      dir="ltr"
                      value={metadataKey}
                      onChange={(event) => setMetadataKey(event.target.value)}
                      placeholder="clinic-id"
                    />
                  </label>
                  <span className="small muted">
                    {metadataKey.trim().length === 0
                      ? "لا يمكن تعداد مفاتيح الـ metadata من العقد، فاكتب المفتاح لقراءته."
                      : metadata.isPending
                        ? "جارٍ القراءة…"
                        : `القيمة: ${metadata.data === undefined || metadata.data.length === 0 ? "— (فارغة)" : metadata.data}`}
                  </span>
                </div>
                <p className="tiny" style={{ color: "var(--muted-2)" }}>
                  عقد الـ resolver: <span className="mono">{shortAddress(resolver, 6)}</span>
                </p>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function ResolverPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} />}>
      <ResolverView />
    </Suspense>
  );
}
