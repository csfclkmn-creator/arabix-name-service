"use client";

import Link from "next/link";
import { useMemo } from "react";

import { AdminGate, DiagnosticsCard, GovernanceFooter, IdentityChip, Provenance } from "../../components/admin";
import { Alert, Badge, Empty, PageHeader, SkeletonRows, Stat } from "../../components/ui";
import { useWallet } from "../../components/wallet";
import {
  collapseNames,
  reconcile,
  summarizeMarketplace,
  summarizeNames,
  summarizeRenewals,
  summarizeRevenue,
} from "../../lib/admin";
import {
  useAdminIdentity,
  useConfirmedNames,
  useProtocolEvents,
  useTreasuryState,
} from "../../lib/admin-hooks";
import { isConfigured } from "../../lib/config";
import { formatDateTime, formatEth, formatToken, shortAddress } from "../../lib/format";
import { useListings, useWiring } from "../../lib/hooks";

const EVENT_LABELS: Readonly<Record<string, string>> = {
  registered: "تسجيل",
  renewed: "تجديد",
  reclaimed: "استعادة",
  listed: "عرض للبيع",
  sold: "بيع",
  delisted: "إلغاء عرض",
  pruned: "تنظيف عرض",
};

export default function AdminOverviewPage() {
  const { address } = useWallet();
  const identity = useAdminIdentity(address);
  const events = useProtocolEvents();
  const treasury = useTreasuryState();
  const listings = useListings();

  const names = useMemo(() => collapseNames(events.data?.lifecycle ?? []), [events.data]);
  const sample = useMemo(() => names.slice(0, 12), [names]);
  const confirmed = useConfirmedNames(sample);

  // The grace window is a registry parameter, not an event field: without it the split between
  // "in grace" and "reclaimable" cannot be computed, so it is read from the contract.
  const wiring = useWiring();
  const gracePeriod = wiring.wiring?.gracePeriod ?? 0n;

  const summary = events.data === undefined ? null : summarizeNames(names, events.data.now, gracePeriod);
  const renewals =
    events.data === undefined ? null : summarizeRenewals(events.data.lifecycle, events.data.blockTimes, events.data.now);
  const revenue = events.data === undefined ? null : summarizeRevenue(events.data.lifecycle, events.data.payments);
  const market = events.data === undefined ? null : summarizeMarketplace(events.data.marketplace);
  const reconciliation =
    confirmed.data === undefined
      ? null
      : reconcile(
          sample.map((row) => ({ tokenId: row.tokenId, label: row.label, expiry: row.expiry })),
          confirmed.data,
        );

  const recent = useMemo(() => {
    if (events.data === undefined) return [];
    const rows = [
      ...events.data.lifecycle.map((event) => ({
        block: event.blockNumber,
        kind: event.kind,
        label: event.label.length === 0 ? `#${event.tokenId}` : `${event.label}.arabix`,
        amount: null as bigint | null,
      })),
      ...events.data.marketplace.map((event) => ({
        block: event.blockNumber,
        kind: event.kind,
        label: `#${event.tokenId}`,
        amount: event.price > 0n ? event.price : null,
      })),
    ];
    rows.sort((a, b) => (a.block < b.block ? 1 : a.block > b.block ? -1 : 0));
    return rows.slice(0, 10);
  }, [events.data]);

  const confirmations =
    events.data === undefined ? undefined : Number(events.data.headBlock - events.data.toBlock);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="الإدارة"
        title="لوحة تحكم Arabix"
        description="أرقام حقيقية من العقود: كل بطاقة تقول من أين جاء رقمها، ومن سجلات العقود ومن قراءة مباشرة. الصلاحيات على السلسلة، واللوحة للقراءة فقط."
        actions={identity.identity === "none" ? undefined : <IdentityChip identity={identity.identity} />}
      />

      {!isConfigured ? (
        <Alert tone="warning" title="لا توجد عقود في هذا البناء">
          اضبط عنواني السجل والمسجّل في متغيرات البيئة لتقرأ اللوحة من السلسلة.
        </Alert>
      ) : null}

      <AdminGate>
        {events.isPending || treasury.isPending ? (
          <div className="card">
            <SkeletonRows rows={5} />
          </div>
        ) : events.isError ? (
          <Alert tone="danger" title="تعذّرت قراءة سجلات العقود">
            <span className="mono">
              {events.error instanceof Error ? events.error.message : String(events.error)}
            </span>
            <p className="small" style={{ marginTop: 8 }}>
              الأرقام المجمّعة تحتاج مسح سجلات العقود من كتلة النشر. إذا كان مزوّد RPC يحدّ نطاق الكتل،
              اضبط <span className="mono">NEXT_PUBLIC_DEPLOY_BLOCK</span> قريبًا من كتلة النشر.
            </p>
          </Alert>
        ) : events.data === undefined || summary === null || revenue === null || market === null || renewals === null ? (
          <Empty title="لا توجد بيانات بعد">لم تُقرأ أي أحداث من العقود في هذا النطاق بعد.</Empty>
        ) : (
          <>
            <section className="stack" style={{ gap: 10 }}>
              <div className="between">
                <h2 style={{ fontSize: "1.1rem", margin: 0 }}>الأسماء</h2>
                <Provenance
                  source="indexed"
                  block={events.data.toBlock}
                  confirmations={confirmations}
                  note={`من ${events.data.fromBlock.toString()} إلى ${events.data.toBlock.toString()}`}
                />
              </div>

              <div className="grid-3">
                <div className="card card-tight">
                  <Stat label="إجمالي الأسماء المسجّلة" value={summary.total.toString()} hint="أسماء لها سجل حالي" />
                </div>
                <div className="card card-tight">
                  <Stat label="نشطة" value={summary.active.toString()} hint="قبل تاريخ الانتهاء" />
                </div>
                <div className="card card-tight">
                  <Stat
                    label="منتهية (فترة السماح + قابلة للاستعادة)"
                    value={summary.expired.toString()}
                    hint="تجاوزت تاريخ الانتهاء"
                  />
                </div>
                <div className="card card-tight">
                  <Stat label="في فترة السماح" value={summary.grace.toString()} hint="منتهية ويمكن تجديدها" />
                </div>
                <div className="card card-tight">
                  <Stat
                    label="قابلة للاستعادة"
                    value={summary.reclaimable.toString()}
                    hint="بعد انتهاء + فترة السماح (وهذا معنى expired في العقد)"
                  />
                </div>
                <div className="card card-tight">
                  <Stat label="تنتهي خلال ٣٠ يومًا" value={summary.expiringSoon.toString()} />
                </div>
                <div className="card card-tight">
                  <Stat label="عمليات تجديد" value={renewals.total.toString()} hint={`${renewals.recent} في آخر ٣٠ يومًا`} />
                </div>
                <div className="card card-tight">
                  <Stat label="أسماء جُدِّدت" value={renewals.uniqueNames.toString()} hint="أسماء مختلفة لا عمليات" />
                </div>
              </div>

              <div className="card stack" style={{ gap: 10 }}>
                <div className="between">
                  <strong>مطابقة العيّنة مع القراءة المباشرة</strong>
                  <Provenance source="chain" block={confirmed.data === undefined ? null : events.data.toBlock} />
                </div>
                {confirmed.isPending ? (
                  <SkeletonRows rows={2} />
                ) : reconciliation === null ? (
                  <span className="small muted">لا توجد عيّنة بعد.</span>
                ) : reconciliation.ok ? (
                  <p className="small" style={{ margin: 0 }}>
                    أُعيد قراءة <strong>{reconciliation.checked}</strong> اسمًا مباشرةً من{" "}
                    <span className="mono" dir="ltr">
                      record() / labelOf() / ownerOf()
                    </span>{" "}
                    وطابقت السجلات بلا اختلاف. هذا يثبت أن الأعداد المجمّعة ما زالت تصف السلسلة، ولا يجعلها
                    قراءة مباشرة.
                  </p>
                ) : (
                  <Alert tone="warning" title="اختلاف بين السجلات والقراءة المباشرة">
                    <span className="mono" dir="ltr">
                      {reconciliation.mismatches.map((row) => `${row.tokenId.toString()}:${row.reason}`).join(", ")}
                    </span>
                  </Alert>
                )}
              </div>
            </section>

            <section className="stack" style={{ gap: 10 }}>
              <div className="between">
                <h2 style={{ fontSize: "1.1rem", margin: 0 }}>الإيرادات والخزنة</h2>
                <Provenance source="indexed" block={events.data.toBlock} note="من أحداث الدفع في المسجّل" />
              </div>

              <div className="grid-3">
                <div className="card card-tight">
                  <Stat
                    label="رسوم التسجيل (ETH)"
                    value={`${formatEth(revenue.registrations.native, 5)} ETH`}
                    hint={`${revenue.nativePayments} دفعة على مسار ETH`}
                  />
                </div>
                <div className="card card-tight">
                  <Stat
                    label={`رسوم التسجيل (${treasury.data?.tokenSymbol || "TOKEN"})`}
                    value={formatToken(
                      revenue.registrations.token,
                      treasury.data?.tokenDecimals ?? 6,
                      2,
                    )}
                    hint={`${revenue.tokenPayments} دفعة على مسار الرمز`}
                  />
                </div>
                <div className="card card-tight">
                  <Stat
                    label="رسوم التجديد"
                    value={`${formatEth(revenue.renewals.native, 5)} ETH`}
                    hint={`و${formatToken(revenue.renewals.token, treasury.data?.tokenDecimals ?? 6, 2)} على مسار الرمز`}
                  />
                </div>
              </div>

              <div className="card stack" style={{ gap: 10 }}>
                <div className="between">
                  <strong>أرصدة الخزنة</strong>
                  <Provenance source="chain" block={treasury.data?.blockNumber ?? null} />
                </div>
                {treasury.isPending ? (
                  <SkeletonRows rows={2} />
                ) : treasury.isError || treasury.data === undefined ? (
                  <Alert tone="danger" title="تعذّرت قراءة أرصدة الخزنة">
                    <span className="mono">
                      {treasury.error instanceof Error ? treasury.error.message : "قراءة غير متاحة"}
                    </span>
                  </Alert>
                ) : (
                  <div className="grid-3">
                    <Stat label="الخزنة الأصلية" value={`${formatEth(treasury.data.nativeBalance, 6)} ETH`} />
                    <Stat
                      label={`خزنة ${treasury.data.tokenSymbol || "الرمز"}`}
                      value={`${formatToken(treasury.data.tokenAccounted, treasury.data.tokenDecimals, 2)} ${treasury.data.tokenSymbol}`}
                      hint={`محتفَظ به فعليًا: ${formatToken(treasury.data.tokenHeld, treasury.data.tokenDecimals, 2)}`}
                    />
                    <Stat
                      label="عمولة السوق"
                      value={`${(treasury.data.feeBps / 100).toFixed(2)}%`}
                      hint={`الحد الأقصى ${(treasury.data.maxFeeBps / 100).toFixed(2)}%`}
                    />
                  </div>
                )}
                <p className="tiny muted" style={{ margin: 0 }}>
                  الإيرادات محسوبة من أحداث الدفع في المسجّل لا من حقل <span className="mono">paid</span> في حدث
                  التسجيل، لأن ذلك الحقل يحمل وحدات المسار الذي دفع به المستخدم.
                </p>
              </div>
            </section>

            <section className="stack" style={{ gap: 10 }}>
              <div className="between">
                <h2 style={{ fontSize: "1.1rem", margin: 0 }}>نشاط السوق</h2>
                <Provenance source="indexed" block={events.data.toBlock} note="من أحداث السوق" />
              </div>
              <div className="grid-3">
                <div className="card card-tight">
                  <Stat
                    label="عروض قائمة"
                    value={listings.data === undefined ? "—" : listings.data.rows.length.toString()}
                    hint="مؤكَّدة بـ isListingLive"
                  />
                </div>
                <div className="card card-tight">
                  <Stat label="عمليات بيع" value={market.sales.toString()} hint={`${market.listings} عرضًا أُنشئ`} />
                </div>
                <div className="card card-tight">
                  <Stat
                    label="حجم المبيعات"
                    value={`${formatToken(market.volume, treasury.data?.tokenDecimals ?? 6, 2)} ${treasury.data?.tokenSymbol || ""}`}
                    hint={`عمولات ${formatToken(market.fees, treasury.data?.tokenDecimals ?? 6, 2)}`}
                  />
                </div>
              </div>
            </section>

            <section className="stack" style={{ gap: 10 }}>
              <div className="between">
                <h2 style={{ fontSize: "1.1rem", margin: 0 }}>مراقبة أحداث العقود</h2>
                <Provenance
                  source="indexed"
                  block={events.data.toBlock}
                  confirmations={confirmations}
                  note={`رأس السلسلة ${events.data.headBlock.toString()} · حركات الخزنة ${events.data.treasuryMovements}`}
                />
              </div>
              <div className="card" style={{ padding: 0, overflow: "hidden" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>الكتلة</th>
                      <th>الحدث</th>
                      <th>الاسم</th>
                      <th>المبلغ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="small muted">
                          لا أحداث في هذا النطاق.
                        </td>
                      </tr>
                    ) : (
                      recent.map((row) => (
                        <tr key={`${row.block}-${row.kind}-${row.label}`}>
                          <td className="mono tiny">{row.block.toString()}</td>
                          <td>
                            <Badge tone={row.kind === "sold" || row.kind === "registered" ? "success" : "neutral"}>
                              {EVENT_LABELS[row.kind] ?? row.kind}
                            </Badge>
                          </td>
                          <td className="small" dir="ltr">
                            {row.label}
                          </td>
                          <td className="small mono" dir="ltr">
                            {row.amount === null ? "—" : formatToken(row.amount, treasury.data?.tokenDecimals ?? 6, 2)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <p className="tiny muted">
                آخر قراءة: {formatDateTime(events.data.now)} · يُعاد المسح كل ٢٠ ثانية. هذه الأحداث تأتي من
                سجلات العقود وليست قراءة حالة.
              </p>
            </section>

            <section className="stack" style={{ gap: 10 }}>
              <div className="between">
                <h2 style={{ fontSize: "1.1rem", margin: 0 }}>حالة النظام</h2>
                <Provenance source="chain" block={treasury.data?.blockNumber ?? null} note="عبر واجهة محميّة على الخادم" />
              </div>
              <DiagnosticsCard identity={identity.identity} />
            </section>

            <div className="between">
              <p className="small muted" style={{ margin: 0 }}>
                المسؤول عن اللوحة: {address === undefined ? "—" : shortAddress(address)} ·{" "}
                <Link href="/admin/access">الأدوار والحوكمة</Link> · <Link href="/admin/names">بحث الأسماء</Link>
              </p>
              <GovernanceFooter />
            </div>
          </>
        )}
      </AdminGate>
    </div>
  );
}
