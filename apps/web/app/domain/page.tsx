"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { decodeContenthash } from "@arabix/resolution";
import { isAddress, zeroAddress, type Address, type Hex } from "viem";

import { ActivityList } from "../../components/activity-list";
import { Price } from "../../components/price";
import { TokenPrice } from "../../components/token-price";
import { TxStatus } from "../../components/tx-status";
import { Alert, Badge, PageHeader, SkeletonRows, Stat } from "../../components/ui";
import { useWallet } from "../../components/wallet";
import { nftAbi, TEXT_RECORD_KEYS } from "../../lib/abi";
import { deployment } from "../../lib/config";
import { formatDate, formatRelative, shortAddress, shortTokenId } from "../../lib/format";
import {
  parseInput,
  useActivity,
  useDomainRecords,
  useListing,
  useNameStatus,
  usePrice,
  useTokenRail,
  useWiring,
} from "../../lib/hooks";
import { STATE_LABELS, STATE_TONES, graceEndsAt } from "../../lib/state";
import { useWriteFlow } from "../../lib/write";

const TEXT_LABELS: Readonly<Record<string, string>> = {
  url: "الموقع",
  email: "البريد",
  avatar: "الصورة",
  description: "الوصف",
};

function DomainView() {
  const params = useSearchParams();
  const name = params.get("name") ?? "";
  const input = parseInput(name);
  const wiring = useWiring().wiring;
  const { address } = useWallet();

  const status = useNameStatus(input, wiring?.nft ?? null);
  const data = status.data?.status;
  const resolver = data?.resolver ?? wiring?.resolver ?? null;
  const labelhash = (input.parsed?.labelhash ?? null) as Hex | null;

  const records = useDomainRecords(labelhash, resolver);
  const price = usePrice(input.parsed?.label ?? null, 1);
  const listing = useListing(input.parsed?.tokenId ?? null);
  const rail = useTokenRail();
  const marketplace = deployment?.marketplace ?? null;
  const tokenIds = useMemo(() => (input.parsed === null ? [] : [input.parsed.tokenId]), [input.parsed]);
  const activity = useActivity({ tokenIds, address });

  const [recipient, setRecipient] = useState("");
  const [transferError, setTransferError] = useState<string | null>(null);
  const transfer = useWriteFlow();

  const isOwner = address !== undefined && data?.owner !== null && data?.owner?.toLowerCase() === address.toLowerCase();

  const contenthash = records.data?.contenthash ?? null;
  const content = useMemo(() => {
    if (contenthash === null) return null;
    try {
      return decodeContenthash(contenthash);
    } catch {
      return null;
    }
  }, [contenthash]);

  if (input.error !== null) {
    return (
      <div className="stack" style={{ gap: 16 }}>
        <PageHeader eyebrow="الاسم" title="اسم غير صالح" />
        <Alert tone="danger" title="تعذّر تحليل الاسم">
          {input.error}
        </Alert>
      </div>
    );
  }

  if (input.parsed === null) {
    return (
      <div className="stack" style={{ gap: 16 }}>
        <PageHeader eyebrow="الاسم" title="لا يوجد اسم" />
        <Alert tone="info" title="مرّر اسمًا في الرابط">
          مثال: <span className="mono">/domain?name=doctor.arabix</span>
        </Alert>
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="تفاصيل الاسم"
        title={input.parsed.name}
        description="كل ما في هذه الصفحة مقروء من السلسلة الآن: الملكية من الـ NFT، والحالة من السجل، والسجلات من الـ resolver."
        actions={
          <>
            <Link className="btn btn-sm" href={`/domain/renew?name=${encodeURIComponent(input.parsed.name)}`}>
              تجديد
            </Link>
            <Link className="btn btn-sm btn-ghost" href={`/domain/resolver?name=${encodeURIComponent(input.parsed.name)}`}>
              إدارة السجلات
            </Link>
          </>
        }
      />

      {status.isPending ? (
        <div className="card">
          <SkeletonRows rows={5} />
        </div>
      ) : status.isError ? (
        <Alert tone="danger" title="تعذّرت قراءة الاسم">
          <span className="mono">{status.error instanceof Error ? status.error.message : String(status.error)}</span>
        </Alert>
      ) : data === undefined ? null : !data.exists ? (
        <div className="stack" style={{ gap: 16 }}>
          <Alert tone="success" title="الاسم غير مسجّل">
            لا يوجد NFT لهذا الاسم، والسجل يعتبره متاحًا للتسجيل.
          </Alert>
          <Link className="btn btn-primary" href={`/register?name=${encodeURIComponent(input.parsed.name)}`}>
            سجّل {input.parsed.name}
          </Link>
        </div>
      ) : (
        <>
          <div className="card stack" style={{ gap: 18 }}>
            <div className="between">
              <div className="row">
                <Badge tone={STATE_TONES[data.state]}>{STATE_LABELS[data.state]}</Badge>
                {isOwner ? <Badge tone="info">محفظتك</Badge> : null}
              </div>
              <span className="tiny muted">
                {data.active ? "الـ resolver يقدّم السجلات الآن" : "الـ resolver لا يقدّم أي سجل في هذه الحالة"}
              </span>
            </div>

            <dl className="kv">
              <dt>المالك</dt>
              <dd className="mono">{data.owner}</dd>
              <dt>tokenId</dt>
              <dd className="mono">{data.parsed.tokenId.toString()}</dd>
              <dt>labelhash</dt>
              <dd className="mono">{data.parsed.labelhash}</dd>
              <dt>ينتهي في</dt>
              <dd>
                {formatDate(data.expiry)}{" "}
                <span className="tiny muted">({formatRelative(Number(data.expiry - data.now))})</span>
              </dd>
              <dt>نهاية فترة السماح</dt>
              <dd>{formatDate(graceEndsAt(data.expiry, data.gracePeriod))}</dd>
              <dt>الـ resolver</dt>
              <dd className="mono">{data.resolver ?? "غير مضبوط"}</dd>
              <dt>سعر السنة</dt>
              <dd>{price.data === undefined ? "—" : <Price wei={price.data} />}</dd>
            </dl>
          </div>

          <section className="card stack" style={{ gap: 16 }}>
            <div className="between">
              <h2 style={{ fontSize: "1.1rem" }}>إلى ماذا يشير الاسم؟</h2>
              <span className="tiny muted">قراءة مباشرة من الـ resolver</span>
            </div>

            {records.isPending ? (
              <SkeletonRows rows={3} />
            ) : records.isError ? (
              <Alert tone="danger" title="تعذّرت قراءة السجلات">
                <span className="mono">
                  {records.error instanceof Error ? records.error.message : String(records.error)}
                </span>
              </Alert>
            ) : !data.active ? (
              <Alert tone="warning" title="لا سجلات لأن الاسم غير نشط">
                عقد الـ resolver يرفض القراءة بمجرد تجاوز تاريخ الانتهاء، حتى لو بقيت القيم في التخزين. جدّد الاسم
                لتستعيد القراءة.
              </Alert>
            ) : (
              <div className="grid-3">
                <Stat
                  label="محفظة"
                  value={
                    records.data?.address === null || records.data?.address === undefined ? (
                      "لا سجل"
                    ) : (
                      <span className="mono">{shortAddress(records.data.address, 6)}</span>
                    )
                  }
                  hint={records.data?.address === null ? undefined : "addr(labelhash)"}
                />
                <Stat
                  label="موقع تقليدي"
                  value={
                    records.data?.text["url"] === undefined ? (
                      "لا سجل"
                    ) : (
                      <span className="mono small">{records.data.text["url"]}</span>
                    )
                  }
                  hint="text(labelhash, 'url')"
                />
                <Stat
                  label="محتوى IPFS"
                  value={
                    content?.cid === null || content === null ? (
                      "لا سجل"
                    ) : (
                      <span className="mono small">{content.cid.slice(0, 18)}…</span>
                    )
                  }
                  hint={content === null ? undefined : `codec: ${content.codec}`}
                />
              </div>
            )}

            {records.data === undefined || !data.active ? null : (
              <div className="stack" style={{ gap: 8 }}>
                <h3 style={{ fontSize: "0.95rem" }}>سجلات النص</h3>
                <dl className="kv">
                  {TEXT_RECORD_KEYS.map((key) => (
                    <div key={key} style={{ display: "contents" }}>
                      <dt>{TEXT_LABELS[key] ?? key}</dt>
                      <dd className="mono">{records.data?.text[key] ?? "—"}</dd>
                    </div>
                  ))}
                </dl>
                <p className="tiny" style={{ color: "var(--muted-2)" }}>
                  الـ metadata المخصّصة لا تُعدَّد من العقد: اقرأها بمفتاح من صفحة إعدادات السجلات.
                </p>
              </div>
            )}
          </section>

          <section className="card stack" style={{ gap: 16 }} id="marketplace">
            <div className="between">
              <h2 style={{ fontSize: "1.1rem" }}>البيع في السوق</h2>
              <Badge tone="neutral">{rail.data?.symbol ?? "USDC"}</Badge>
            </div>

            {marketplace === null ? (
              <Alert tone="info" title="لا يوجد عقد سوق في هذا البناء">
                اضبط <span className="mono">NEXT_PUBLIC_MARKETPLACE_ADDRESS</span> لعرض حالة البيع. بدون ذلك يبقى
                النقل المباشر هو الطريق المتاح.
              </Alert>
            ) : listing.data === undefined ? (
              <SkeletonRows rows={2} />
            ) : !listing.data.listed ? (
              <p className="small muted">
                هذا الاسم غير معروض للبيع.{" "}
                {isOwner ? (
                  <Link href={`/marketplace?name=${encodeURIComponent(input.parsed.name)}`}>اعرضه للبيع</Link>
                ) : (
                  "لا يمكن شراؤه من السوق الآن."
                )}
              </p>
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                <dl className="kv">
                  <dt>السعر</dt>
                  <dd>
                    <TokenPrice
                      amount={listing.data.price}
                      decimals={rail.data?.decimals ?? 6}
                      symbol={rail.data?.symbol ?? "USDC"}
                    />
                  </dd>
                  <dt>البائع</dt>
                  <dd className="mono">{shortAddress(listing.data.seller)}</dd>
                  <dt>ينتهي العرض</dt>
                  <dd>{formatDate(listing.data.expiresAt)}</dd>
                  <dt>قابل للتنفيذ الآن</dt>
                  <dd>{listing.data.live ? "نعم — الملكية والتفويض والاسم كلها سليمة" : "لا — راجع السوق"}</dd>
                  <dt>حصة البائع بعد الرسوم</dt>
                  <dd>
                    <TokenPrice
                      amount={listing.data.quote.sellerProceeds}
                      decimals={rail.data?.decimals ?? 6}
                      symbol={rail.data?.symbol ?? "USDC"}
                    />
                  </dd>
                </dl>
                <Link className="btn btn-sm" href={`/marketplace?name=${encodeURIComponent(input.parsed.name)}`}>
                  {isOwner ? "إدارة العرض في السوق" : "اذهب للسوق للشراء"}
                </Link>
              </div>
            )}
          </section>

          <section className="card stack" style={{ gap: 16 }} id="transfer">
            <div className="between">
              <h2 style={{ fontSize: "1.1rem" }}>نقل الملكية</h2>
              <Badge tone="neutral">ERC-721</Badge>
            </div>
            <p className="small muted">
              النقل ينقل حق تعديل السجلات فورًا، ويسقط أي عرض بيع قائم لأن التفويض يُمسح. البيع عبر السوق يمر
              بنفس النقل، لكنه يدفع الثمن في المعاملة نفسها.
            </p>

            {!isOwner ? (
              <Alert tone="info" title="النقل متاح للمالك الحالي فقط">
                المحفظة المربوطة ليست مالك هذا الاسم، لذلك سيرفض العقد المعاملة.
              </Alert>
            ) : (
              <form
                className="stack"
                style={{ gap: 10 }}
                onSubmit={(event) => {
                  event.preventDefault();
                  const to = recipient.trim();
                  if (!isAddress(to, { strict: false })) {
                    setTransferError("العنوان غير صالح.");
                    return;
                  }
                  if (to.toLowerCase() === address?.toLowerCase()) {
                    setTransferError("العنوان هو محفظتك نفسها.");
                    return;
                  }
                  setTransferError(null);
                  void transfer.send({
                    address: wiring?.nft ?? zeroAddress,
                    abi: nftAbi,
                    functionName: "safeTransferFrom",
                    args: [address as Address, to as Address, data.parsed.tokenId],
                  });
                }}
              >
                <label className="field">
                  <span className="field-label">محفظة المستلم</span>
                  <input
                    className="input mono"
                    dir="ltr"
                    value={recipient}
                    onChange={(event) => setRecipient(event.target.value)}
                    placeholder="0x…"
                    spellCheck={false}
                  />
                </label>
                {transferError === null ? null : <span className="field-error">{transferError}</span>}
                <button className="btn btn-primary btn-sm" type="submit" disabled={transfer.busy}>
                  نقل الاسم
                </button>
                <TxStatus flow={transfer} explorerUrl={deployment?.explorerUrl ?? null} />
              </form>
            )}
          </section>

          <section className="card stack" style={{ gap: 16 }}>
            <div className="between">
              <h2 style={{ fontSize: "1.1rem" }}>سجل هذا الاسم</h2>
              <span className="tiny muted">من أحداث العقود</span>
            </div>
            {activity.isPending ? (
              <SkeletonRows rows={3} />
            ) : activity.isError ? (
              <Alert tone="danger" title="تعذّرت قراءة السجل">
                <span className="mono">
                  {activity.error instanceof Error ? activity.error.message : String(activity.error)}
                </span>
              </Alert>
            ) : (
              <ActivityList
                items={activity.data ?? []}
                explorerUrl={deployment?.explorerUrl ?? null}
                emptyTitle="لا أحداث في نطاق المسح"
                emptyBody="لم نجد أحداثًا لهذا الاسم بين كتلة النشر وآخر كتلة. السجل يُقرأ من أحداث العقود مباشرة، بدون indexer."
              />
            )}
          </section>

          <p className="tiny muted">
            <span className="mono">{shortTokenId(data.parsed.tokenId)}</span> ·{" "}
            <Link href={`/domain/resolver?name=${encodeURIComponent(input.parsed.name)}`}>
              إعدادات السجلات
            </Link>{" "}
            ·{" "}
            <Link href={`/activity`}>كل نشاط المحفظة</Link>
          </p>
        </>
      )}
    </div>
  );
}

export default function DomainPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} />}>
      <DomainView />
    </Suspense>
  );
}
