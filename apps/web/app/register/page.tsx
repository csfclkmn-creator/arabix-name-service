"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { zeroAddress } from "viem";

import { TxStatus } from "../../components/tx-status";
import { Price } from "../../components/price";
import { TokenPrice } from "../../components/token-price";
import { Alert, Badge, PageHeader, SkeletonRows, Stat } from "../../components/ui";
import { RequireWallet, useWallet } from "../../components/wallet";
import { erc20Abi, registrarAbi } from "../../lib/abi";
import { deployment } from "../../lib/config";
import { formatDate, formatEth, formatRelative, formatToken, shortAddress, shortTokenId } from "../../lib/format";
import {
  parseInput,
  useNameStatus,
  usePrice,
  useTokenAllowance,
  useTokenBalance,
  useTokenPrice,
  useTokenRail,
  useWiring,
} from "../../lib/hooks";
import { STATE_LABELS, STATE_TONES, isRegistrable, projectedExpiry } from "../../lib/state";
import { useTwoStepWrite } from "../../lib/two-step";
import { useWriteFlow } from "../../lib/write";

type Rail = "token" | "eth";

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
  const rail = useTokenRail();
  const tokenPrice = useTokenPrice(input.parsed?.label ?? null, years);
  const balance = useTokenBalance(rail.data?.token ?? null, address);
  const allowance = useTokenAllowance(rail.data?.token ?? null, address, rail.data?.treasury ?? null);

  // Two rails, one lifecycle writer. USDC is the default when the deployment has the rail wired.
  const [selected, setSelected] = useState<Rail | null>(null);
  // While the rail is still loading, stay on the token rail with the button disabled: falling
  // back to ETH on `undefined` would let a click go to the wrong rail for a frame.
  const activeRail: Rail = selected ?? (rail.data === null ? "eth" : "token");

  const ethFlow = useWriteFlow();
  const tokenPayment = useTwoStepWrite();
  const flow = activeRail === "token" ? tokenPayment.action : ethFlow;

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

  const tokenAmount = tokenPrice.data?.amount ?? null;
  const needsApproval =
    tokenAmount !== null && allowance.data !== undefined && allowance.data < tokenAmount;
  const tokenReady = rail.data !== null && rail.data !== undefined && tokenAmount !== null;

  const canSendEth =
    isConnected &&
    address !== undefined &&
    deployment !== null &&
    input.parsed !== null &&
    price.data !== undefined &&
    registrable &&
    !ethFlow.busy;

  const canSendToken =
    isConnected &&
    address !== undefined &&
    deployment !== null &&
    input.parsed !== null &&
    tokenReady &&
    registrable &&
    !tokenPayment.busy;

  function payWithToken() {
    if (deployment === null || address === undefined || input.parsed === null) return;
    if (rail.data === null || rail.data === undefined || tokenAmount === null) return;

    const approveRequest = needsApproval
      ? {
          address: rail.data.token,
          abi: erc20Abi,
          functionName: "approve",
          args: [rail.data.treasury, tokenAmount] as const,
        }
      : null;

    void tokenPayment.run(approveRequest, {
      address: deployment.registrar,
      abi: registrarAbi,
      functionName: "registerWithToken",
      args: [input.parsed.label, address, resolver, BigInt(years), tokenAmount] as const,
    });
  }

  function payWithEth() {
    if (deployment === null || address === undefined || input.parsed === null || price.data === undefined) return;
    void ethFlow.send({
      address: deployment.registrar,
      abi: registrarAbi,
      functionName: "register",
      args: [input.parsed.label, address, resolver, BigInt(years)],
      value: price.data,
    });
  }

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
                <Stat label="المدة" value={`${years} سنة`} hint={`${years} × 365 يومًا، كما يحسبها العقد`} />
                <Stat
                  label="الإجمالي بالـ USDC"
                  value={
                    tokenAmount === null || rail.data === null || rail.data === undefined ? (
                      "—"
                    ) : (
                      <TokenPrice amount={tokenAmount} decimals={rail.data.decimals} symbol={rail.data.symbol} />
                    )
                  }
                  hint="registrar.tokenPriceOf(label, years)"
                />
                <Stat
                  label="الإجمالي بالـ ETH"
                  value={price.data === undefined ? "—" : <Price wei={price.data} />}
                  hint="registrar.priceOf(label, years)"
                />
                <Stat
                  label="تاريخ الانتهاء المتوقع"
                  value={
                    data === undefined ? "—" : formatDate(projectedExpiry(data.now, data.now, BigInt(years)))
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
                    <strong>طريقة الدفع</strong>
                    <p className="small muted">
                      {activeRail === "token"
                        ? `USDC على الشبكة، بسعر ${years} سنة من الـ oracle بالدولار.`
                        : `العملة الأصلية للشبكة بسعر ${years} سنة من الـ oracle.`}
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

            {rail.data === null || rail.data === undefined ? (
              <Alert tone="info" title="الدفع بالـ USDC غير مهيّأ في هذا النشر">
                عقد التسجيل لم يُضبط على رمز دفع، فالدفع هنا بالعملة الأصلية للشبكة فقط. المسار بالـ USDC
                يعمل عندما يُضبط <span className="mono">registrar.setTokenRail</span>.
              </Alert>
            ) : (
              <div className="card card-flat stack" style={{ gap: 14 }}>
                <div className="between">
                  <h3 style={{ fontSize: "1rem" }}>طريقة الدفع</h3>
                  <div className="row" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${activeRail === "token" ? "btn-primary" : ""}`}
                      onClick={() => setSelected("token")}
                    >
                      {rail.data.symbol}
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${activeRail === "eth" ? "btn-primary" : ""}`}
                      onClick={() => setSelected("eth")}
                    >
                      ETH
                    </button>
                  </div>
                </div>

                {activeRail === "token" ? (
                  <dl className="kv">
                    <dt>السعر السنوي</dt>
                    <dd>
                      {tokenAmount === null ? (
                        "—"
                      ) : (
                        <TokenPrice
                          amount={tokenAmount / BigInt(years)}
                          decimals={rail.data.decimals}
                          symbol={rail.data.symbol}
                          suffix="سنة"
                        />
                      )}
                    </dd>
                    <dt>الإجمالي</dt>
                    <dd>
                      {tokenAmount === null ? (
                        "—"
                      ) : (
                        <TokenPrice amount={tokenAmount} decimals={rail.data.decimals} symbol={rail.data.symbol} />
                      )}
                    </dd>
                    <dt>رصيد المحفظة</dt>
                    <dd>
                      {balance.data === undefined
                        ? "—"
                        : `${formatToken(balance.data, rail.data.decimals)} ${rail.data.symbol}`}
                    </dd>
                    <dt>التفويض</dt>
                    <dd>
                      {allowance.data === undefined
                        ? "—"
                        : needsApproval
                          ? "غير كافٍ — ستوقّع تفويضًا بالمبلغ ثم الدفع"
                          : "كافٍ للمبلغ المطلوب"}
                    </dd>
                    <dt>الخزنة</dt>
                    <dd className="mono" dir="ltr">
                      {rail.data.treasury}
                    </dd>
                  </dl>
                ) : (
                  <p className="small muted">
                    الدفع بعملة الشبكة الأصلية. أي مبلغ زائد عن السعر يُرد في نفس المعاملة.
                  </p>
                )}
              </div>
            )}

            <RequireWallet>
              {activeRail === "token" ? (
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  disabled={!canSendToken}
                  onClick={payWithToken}
                >
                  {tokenPayment.busy ? (
                    "جارٍ التنفيذ…"
                  ) : tokenAmount === null || rail.data === null || rail.data === undefined ? (
                    "ادفع وسجّل"
                  ) : (
                    <>
                      {needsApproval ? "اعتمد ثم " : ""}
                      ادفع{" "}
                      <span dir="ltr">
                        {formatToken(tokenAmount, rail.data.decimals)} {rail.data.symbol}
                      </span>{" "}
                      وسجّل
                    </>
                  )}
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-block" disabled={!canSendEth} onClick={payWithEth}>
                  {ethFlow.busy ? (
                    "جارٍ التنفيذ…"
                  ) : price.data === undefined ? (
                    "ادفع وسجّل"
                  ) : (
                    <>
                      ادفع <span dir="ltr">{formatEth(price.data)} ETH</span> وسجّل
                    </>
                  )}
                </button>
              )}
            </RequireWallet>

            {activeRail === "token" ? (
              <div className="stack" style={{ gap: 10 }}>
                {tokenPayment.prerequisite.phase === "idle" ? null : (
                  <p className="tiny muted">
                    الخطوة ١ — تفويض <span className="mono">approve</span> بمبلغ التسجيل فقط:
                  </p>
                )}
                <TxStatus flow={tokenPayment.prerequisite} explorerUrl={deployment?.explorerUrl ?? null} />
                <TxStatus flow={tokenPayment.action} explorerUrl={deployment?.explorerUrl ?? null} />
              </div>
            ) : (
              <TxStatus flow={ethFlow} explorerUrl={deployment?.explorerUrl ?? null} />
            )}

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
                  <Link className="btn btn-ghost" href={`/marketplace?name=${encodeURIComponent(input.parsed.name)}`}>
                    عرضه للبيع
                  </Link>
                </div>
              </div>
            ) : null}
          </div>

          <p className="tiny muted">
            توكن الاسم: <span className="mono" dir="ltr">{shortTokenId(input.parsed.tokenId)}</span>، وهو labelhash
            للاسم القياسي. {activeRail === "token" ? "الدفع بالـ USDC يسحب المبلغ المطلوب فقط، بعد تفويض صريح بالمبلغ." : "أي دفع زائد عن السعر المطلوب يُرد في نفس المعاملة."}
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
