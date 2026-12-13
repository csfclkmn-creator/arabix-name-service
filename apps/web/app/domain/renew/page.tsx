"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

import { TxStatus } from "../../../components/tx-status";
import { Price } from "../../../components/price";
import { Alert, Badge, PageHeader, SkeletonRows, Stat } from "../../../components/ui";
import { useWallet } from "../../../components/wallet";
import { registrarAbi } from "../../../lib/abi";
import { deployment } from "../../../lib/config";
import { formatDate, formatEth, formatRelative } from "../../../lib/format";
import { parseInput, useAuthorization, useNameStatus, usePrice, useWiring } from "../../../lib/hooks";
import { STATE_LABELS, STATE_TONES, graceEndsAt, isRenewable, projectedExpiry } from "../../../lib/state";
import { useWriteFlow } from "../../../lib/write";

const TERMS = [1, 2, 3, 5, 10] as const;

function RenewView() {
  const params = useSearchParams();
  const name = params.get("name") ?? "";
  const input = parseInput(name);
  const wiring = useWiring().wiring;
  const { address } = useWallet();
  const [years, setYears] = useState<number>(1);

  const status = useNameStatus(input, wiring?.nft ?? null);
  const data = status.data?.status;
  const price = usePrice(input.parsed?.label ?? null, years);
  const authorization = useAuthorization(input.parsed?.tokenId ?? null, address);
  const flow = useWriteFlow();

  if (input.error !== null || input.parsed === null) {
    return (
      <div className="stack" style={{ gap: 16 }}>
        <PageHeader eyebrow="تجديد" title="تجديد اسم" />
        <Alert tone="danger" title="اسم غير صالح">
          {input.error ?? "مرّر اسمًا في الرابط."}
        </Alert>
      </div>
    );
  }

  const renewable = data === undefined ? false : isRenewable(data.state);
  const operator = authorization.data?.operator === true;
  const nextExpiry =
    data === undefined ? null : projectedExpiry(data.expiry, data.now, BigInt(years));

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="تجديد"
        title={`تجديد ${input.parsed.name}`}
        description="التجديد يمدّ تاريخ الانتهاء الحالي أثناء النشاط، ويبدأ من وقت التجديد خلال فترة السماح. الفرق بين الحالتين محسوب في العقد نفسه."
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
      ) : status.isError ? (
        <Alert tone="danger" title="تعذّرت قراءة حالة الاسم">
          <span className="mono">{status.error instanceof Error ? status.error.message : String(status.error)}</span>
        </Alert>
      ) : data === undefined ? null : !data.exists ? (
        <Alert tone="warning" title="الاسم غير مسجّل">
          لا يوجد ما يُجدَّد. <Link href={`/register?name=${encodeURIComponent(input.parsed.name)}`}>سجّله أولًا</Link>.
        </Alert>
      ) : (
        <div className="stack" style={{ gap: 18 }}>
          <div className="card stack" style={{ gap: 16 }}>
            <div className="row" style={{ gap: 10 }}>
              <Badge tone={STATE_TONES[data.state]}>{STATE_LABELS[data.state]}</Badge>
              <span className="tiny muted">
                {data.state === "grace"
                  ? `فترة السماح تنتهي ${formatDate(graceEndsAt(data.expiry, data.gracePeriod))}`
                  : `ينتهي ${formatDate(data.expiry)}`}
              </span>
            </div>

            <div className="grid-2" style={{ gap: 16 }}>
              <Stat
                label="تاريخ الانتهاء الحالي"
                value={formatDate(data.expiry)}
                hint={formatRelative(Number(data.expiry - data.now))}
              />
              <Stat
                label="تاريخ الانتهاء بعد التجديد"
                value={nextExpiry === null ? "—" : formatDate(nextExpiry)}
                hint={
                  data.state === "grace"
                    ? "يُحسب من وقت التجديد لأن الاسم في فترة السماح"
                    : "يُضاف إلى التاريخ الحالي"
                }
              />
              <Stat
                label="السعر"
                value={price.data === undefined ? "—" : <Price wei={price.data} />}
                hint={`${years} × السعر السنوي من الـ oracle`}
              />
              <Stat
                label="صلاحية التجديد"
                value={operator ? "مصرّح" : "غير مصرّح"}
                hint={operator ? "المالك أو وكيل معتمد" : "العقد سيرفض التجديد من هذه المحفظة"}
              />
            </div>

            {data.state === "reclaimable" ? (
              <Alert tone="danger" title="انتهت فترة السماح">
                لا يمكن التجديد بعد فترة السماح. الاسم صار متاحًا لإعادة التسجيل، وسجلاته السابقة تُمسح عند
                التسجيل الجديد. <Link href={`/register?name=${encodeURIComponent(input.parsed.name)}`}>سجّله من جديد</Link>.
              </Alert>
            ) : (
              <form
                className="stack"
                style={{ gap: 12 }}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (deployment === null || price.data === undefined || !renewable) return;
                  void flow.send({
                    address: deployment.registrar,
                    abi: registrarAbi,
                    functionName: "renew",
                    args: [input.parsed!.label, BigInt(years)],
                    value: price.data,
                  });
                }}
              >
                <label className="field" style={{ maxWidth: 220 }}>
                  <span className="field-label">مدة التجديد</span>
                  <select className="select" value={years} onChange={(event) => setYears(Number(event.target.value))}>
                    {TERMS.map((term) => (
                      <option key={term} value={term}>
                        {term} سنة
                      </option>
                    ))}
                  </select>
                </label>

                {!operator && address !== undefined ? (
                  <Alert tone="warning" title="المحفظة المربوطة ليست المالك">
                    التجديد متاح للمالك أو للوكيل المعتمد على الـ NFT فقط. العقد يرفض غير ذلك بـ{" "}
                    <span className="mono">NotAuthorizedToRenew</span>.
                  </Alert>
                ) : null}

                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={flow.busy || price.data === undefined || !renewable || deployment === null}
                >
                  {flow.busy ? "جارٍ التجديد…" : `جدّد ${years} سنة مقابل ${price.data === undefined ? "—" : formatEth(price.data)} ETH`}
                </button>
                <TxStatus flow={flow} explorerUrl={deployment?.explorerUrl ?? null} />
              </form>
            )}
          </div>

          <Alert tone="info" title="لماذا يختلف الحساب بين الحالتين؟">
            أثناء النشاط: <span className="mono">expiry + years</span>. خلال فترة السماح: <span className="mono">now + years</span>.
            القاعدة في <span className="mono">ArabixRegistry.extend</span>، والواجهة تعرض الناتج نفسه الذي سيُخزَّن.
          </Alert>
        </div>
      )}
    </div>
  );
}

export default function RenewPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={5} />}>
      <RenewView />
    </Suspense>
  );
}
