"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { zeroAddress } from "viem";

import { TxStatus } from "../../components/tx-status";
import { Price } from "../../components/price";
import { Alert, Badge, PageHeader, SkeletonRows, Stat } from "../../components/ui";
import { RequireWallet, useWallet } from "../../components/wallet";
import { registrarAbi } from "../../lib/abi";
import { deployment } from "../../lib/config";
import { formatDate, formatEth, formatRelative, shortAddress, shortTokenId } from "../../lib/format";
import { parseInput, useNameStatus, usePrice, useWiring } from "../../lib/hooks";
import { STATE_LABELS, STATE_TONES, isRegistrable, projectedExpiry } from "../../lib/state";
import { useWriteFlow } from "../../lib/write";

function RegisterView() {
  const params = useSearchParams();
  const name = params.get("name") ?? "";
  const yearsParam = Number(params.get("years") ?? "1");
  const years = Number.isInteger(yearsParam) && yearsParam >= 1 && yearsParam <= 10 ? yearsParam : 1;

  const input = parseInput(name);
  const wiring = useWiring().wiring;
  const { address, isConnected } = useWallet();
  const status = useNameStatus(input, wiring?.nft ?? null);
  const price = usePrice(input.parsed?.label ?? null, years);
  const flow = useWriteFlow();

  // Ownership is confirmed by reading the NFT again after the receipt, not by trusting the send.
  useEffect(() => {
    if (flow.phase === "confirmed") void status.refetch();
  }, [flow.phase, status]);

  const confirmedOwner = flow.phase === "confirmed" ? (status.data?.status.owner ?? null) : null;
  const ownerMatches =
    confirmedOwner !== null && address !== undefined && confirmedOwner.toLowerCase() === address.toLowerCase();
  // Once the NFT says the wallet owns the name, stay on that answer: a background refetch must
  // not flip the confirmation back to "checking" for a frame.
  const stillChecking = flow.phase === "confirmed" && !ownerMatches && status.isFetching;

  const data = status.data?.status;
  const state = data?.state ?? "unregistered";
  const registrable = data === undefined ? false : isRegistrable(state);
  const resolver = wiring?.resolver ?? zeroAddress;
  const canSend =
    isConnected &&
    address !== undefined &&
    deployment !== null &&
    input.parsed !== null &&
    price.data !== undefined &&
    registrable &&
    !flow.busy;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="تسجيل"
        title={input.parsed === null ? "تسجيل اسم" : `تسجيل ${input.parsed.name}`}
        description="التسجيل معاملة واحدة على الشبكة: تدفع السعر السنوي، ويُسكّ NFT باسمك، ويُضبط الـ resolver على العقد القياسي."
        actions={
          <Link className="btn btn-ghost btn-sm" href={`/search?name=${encodeURIComponent(name)}`}>
            رجوع للبحث
          </Link>
        }
      />

      {input.error === null ? null : (
        <Alert tone="danger" title="اسم غير صالح">
          {input.error}
        </Alert>
      )}

      {input.parsed === null ? null : (
        <>
          <div className="card stack" style={{ gap: 18 }}>
            <div className="between">
              <h2 className="domain-name" style={{ fontSize: "1.35rem" }}>
                {input.parsed.name}
              </h2>
              {status.isPending ? <SkeletonRows rows={1} /> : <Badge tone={STATE_TONES[state]}>{STATE_LABELS[state]}</Badge>}
            </div>

            {status.isPending ? (
              <SkeletonRows rows={3} />
            ) : status.isError ? (
              <Alert tone="danger" title="تعذّرت قراءة حالة الاسم">
                <span className="mono">{status.error instanceof Error ? status.error.message : String(status.error)}</span>
              </Alert>
            ) : (
              <div className="grid-2" style={{ gap: 16 }}>
                <Stat
                  label="المدة"
                  value={`${years} سنة`}
                  hint={`${years} × 365 يومًا، كما يحسبها العقد`}
                />
                <Stat
                  label="الإجمالي المطلوب"
                  value={price.data === undefined ? "—" : <Price wei={price.data} />}
                  hint="registrar.priceOf(label, years)"
                />
                <Stat
                  label="تاريخ الانتهاء المتوقع"
                  value={
                    data === undefined || price.data === undefined
                      ? "—"
                      : formatDate(projectedExpiry(data.now, data.now, BigInt(years)))
                  }
                  hint="من وقت السلسلة الحالي"
                />
                <Stat
                  label="الـ resolver"
                  value={resolver === zeroAddress ? "بدون resolver" : <span className="mono">{shortAddress(resolver)}</span>}
                  hint={resolver === zeroAddress ? "يمكن ضبطه لاحقًا من إعدادات الاسم" : "registry.resolverContract()"}
                />
              </div>
            )}

            {data === undefined ? null : !registrable ? (
              <Alert tone="warning" title="لا يمكن تسجيل هذا الاسم الآن">
                {state === "active"
                  ? `الاسم نشط ومملوك لـ ${shortAddress(data.owner ?? zeroAddress)} حتى ${formatDate(data.expiry)}.`
                  : `الاسم في فترة السماح حتى ${formatDate(data.expiry + data.gracePeriod)}، والتجديد متاح للمالك فقط.`}{" "}
                <Link href={`/domain?name=${encodeURIComponent(input.parsed.name)}`}>تفاصيل الاسم</Link>
              </Alert>
            ) : null}

            <div className="panel">
              <ol className="stack" style={{ gap: 14, margin: 0, paddingInlineStart: 0, listStyle: "none" }}>
                <li className="step">
                  <span className="step-num">1</span>
                  <div>
                    <strong>الاسم قياسي</strong>
                    <p className="small muted">
                      <span className="mono" dir="ltr">
                        {input.parsed.label}
                      </span>{" "}
                      · labelhash{" "}
                      <span className="mono" dir="ltr">
                        {input.parsed.labelhash.slice(0, 14)}…
                      </span>
                    </p>
                  </div>
                </li>
                <li className="step">
                  <span className="step-num">2</span>
                  <div>
                    <strong>التوفّر</strong>
                    <p className="small muted">
                      {registrable ? "السجل يقول إن الاسم متاح للتسجيل." : "غير متاح — راجع التنبيه أعلاه."}
                    </p>
                  </div>
                </li>
                <li className="step">
                  <span className="step-num">3</span>
                  <div>
                    <strong>السعر</strong>
                    <p className="small muted">
                      {price.data === undefined ? "جارٍ قراءة السعر…" : `${formatEth(price.data)} ETH لـ ${years} سنة`}
                    </p>
                  </div>
                </li>
                <li className="step">
                  <span className="step-num">4</span>
                  <div>
                    <strong>المحفظة</strong>
                    <p className="small muted">
                      {isConnected && address !== undefined ? (
                        <span className="mono" dir="ltr">
                          {address}
                        </span>
                      ) : (
                        "غير مربوطة — اربطها بالأسفل."
                      )}
                    </p>
                  </div>
                </li>
              </ol>
            </div>

            <RequireWallet>
              <button
                type="button"
                className="btn btn-primary btn-block"
                disabled={!canSend}
                onClick={() => {
                  if (deployment === null || address === undefined || input.parsed === null || price.data === undefined)
                    return;
                  void flow.send({
                    address: deployment.registrar,
                    abi: registrarAbi,
                    functionName: "register",
                    args: [input.parsed.label, address, resolver, BigInt(years)],
                    value: price.data,
                  });
                }}
              >
                {flow.busy ? (
                  "جارٍ التنفيذ…"
                ) : price.data === undefined ? (
                  "ادفع وسجّل"
                ) : (
                  <>
                    ادفع{" "}
                    <span dir="ltr">
                      {formatEth(price.data)} ETH
                    </span>{" "}
                    وسجّل
                  </>
                )}
              </button>
            </RequireWallet>

            <TxStatus flow={flow} explorerUrl={deployment?.explorerUrl ?? null} />

            {flow.phase === "confirmed" ? (
              <div className="stack" style={{ gap: 12 }}>
                {stillChecking ? (
                  <Alert tone="info" title="جارٍ التحقق من الملكية">
                    نقرأ <span className="mono">ownerOf</span> بعد الإيصال للتأكد من أن الـ NFT وصل فعليًا.
                  </Alert>
                ) : ownerMatches ? (
                  <Alert tone="success" title="تم تأكيد الملكية من عقد الـ NFT">
                    <span className="mono">{input.parsed.name}</span> مملوك لـ <span className="mono">{address}</span>.
                    {status.data === undefined ? null : (
                      <>
                        {" "}
                        ينتهي في {formatDate(status.data.status.expiry)} (
                        {formatRelative(Number(status.data.status.expiry - status.data.status.now))}).
                      </>
                    )}
                  </Alert>
                ) : confirmedOwner === null ? (
                  <Alert tone="info" title="لم تُقرأ الملكية بعد">
                    أعد تحميل الصفحة لقراءة <span className="mono">ownerOf</span> لهذا الاسم.
                  </Alert>
                ) : (
                  <Alert tone="warning" title="الإيصال وصل، لكن الملكية لم تُؤكَّد بعد">
                    <span className="mono">ownerOf</span> أعاد <span className="mono">{confirmedOwner}</span> بدل{" "}
                    <span className="mono">{address}</span>. أعد تحميل الصفحة أو راجع المعاملة قبل الاعتماد على النتيجة.
                  </Alert>
                )}
                <div className="row">
                  <Link className="btn" href={`/domain?name=${encodeURIComponent(input.parsed.name)}`}>
                    صفحة الاسم
                  </Link>
                  <Link className="btn btn-ghost" href="/dashboard">
                    أسماءي
                  </Link>
                  <Link
                    className="btn btn-ghost"
                    href={`/domain/resolver?name=${encodeURIComponent(input.parsed.name)}`}
                  >
                    إعداد السجلات
                  </Link>
                </div>
              </div>
            ) : null}
          </div>

          <p className="tiny muted">
            توكن الاسم: <span className="mono" dir="ltr">{shortTokenId(input.parsed.tokenId)}</span>، وهو labelhash
            للاسم القياسي. أي دفع زائد عن السعر المطلوب يُرد في نفس المعاملة.
          </p>
        </>
      )}
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={5} />}>
      <RegisterView />
    </Suspense>
  );
}
