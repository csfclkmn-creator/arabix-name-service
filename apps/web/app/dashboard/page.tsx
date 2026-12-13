"use client";

import Link from "next/link";

import { Alert, Badge, Empty, PageHeader, SkeletonRows, Stat } from "../../components/ui";
import { RequireWallet, useWallet } from "../../components/wallet";
import { isConfigured } from "../../lib/config";
import { formatDate, formatRelative, shortAddress, shortTokenId } from "../../lib/format";
import { useMyDomains } from "../../lib/hooks";
import { STATE_LABELS, STATE_TONES } from "../../lib/state";

export default function DashboardPage() {
  const { address, isConnected } = useWallet();
  const query = useMyDomains(address);

  const domains = query.data?.domains ?? [];
  const now = query.data?.now ?? 0n;
  const active = domains.filter((domain) => domain.state === "active");
  const grace = domains.filter((domain) => domain.state === "grace");
  const expiringSoon = active.filter((domain) => domain.expiry - now <= 30n * 86400n);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="لوحة التحكم"
        title="أسماءي"
        description="كل اسم هنا مؤكَّد بقراءة ownerOf من عقد الـ NFT. الأسماء التي نُقلت إلى محفظة أخرى لا تظهر."
        actions={
          <Link className="btn btn-primary btn-sm" href="/search">
            اسم جديد
          </Link>
        }
      />

      {!isConfigured ? (
        <Alert tone="warning" title="لا توجد عقود في هذا البناء">
          اضبط عنواني السجل والمسجّل في متغيرات البيئة لتقرأ أسماء المحفظة من السلسلة.
        </Alert>
      ) : null}

      <RequireWallet>
        {query.isPending ? (
          <div className="card">
            <SkeletonRows rows={4} />
          </div>
        ) : query.isError ? (
          <Alert tone="danger" title="تعذّرت قراءة أسماء المحفظة">
            <span className="mono">{query.error instanceof Error ? query.error.message : String(query.error)}</span>
            <p className="small" style={{ marginTop: 8 }}>
              القراءة تعتمد على مسح أحداث العقود (Registered وReclaimed وTransfer) من كتلة النشر. إذا كان مزوّد
              RPC يحدّ نطاق الكتل، اضبط <span className="mono">NEXT_PUBLIC_DEPLOY_BLOCK</span> قريبًا من كتلة النشر.
            </p>
          </Alert>
        ) : (
          <>
            <div className="grid-3">
              <div className="card card-tight">
                <Stat label="إجمالي الأسماء" value={domains.length.toString()} />
              </div>
              <div className="card card-tight">
                <Stat label="نشطة" value={active.length.toString()} hint={`${grace.length} في فترة السماح`} />
              </div>
              <div className="card card-tight">
                <Stat label="تنتهي خلال 30 يومًا" value={expiringSoon.length.toString()} />
              </div>
            </div>

            {domains.length === 0 ? (
              <Empty
                title="لا توجد أسماء في هذه المحفظة"
                action={
                  <Link className="btn btn-primary btn-sm" href="/search">
                    ابحث عن اسم
                  </Link>
                }
              >
                مسحنا أحداث التسجيل والاستعادة والنقل من كتلة النشر حتى الآن، ولم نجد اسمًا مملوكًا لـ{" "}
                <span className="mono">{address === undefined ? "" : shortAddress(address)}</span>.
              </Empty>
            ) : (
              <div className="card" style={{ padding: 0, overflow: "hidden" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>الاسم</th>
                      <th>الحالة</th>
                      <th>ينتهي في</th>
                      <th>tokenId</th>
                      <th>الـ resolver</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {domains.map((domain) => (
                      <tr key={domain.tokenId.toString()}>
                        <td>
                          <Link className="domain-name" href={`/domain?name=${encodeURIComponent(domain.name)}`}>
                            {domain.name}
                          </Link>
                        </td>
                        <td>
                          <Badge tone={STATE_TONES[domain.state]}>{STATE_LABELS[domain.state]}</Badge>
                        </td>
                        <td>
                          <span className="nowrap">{formatDate(domain.expiry)}</span>
                          <span className="tiny muted" style={{ display: "block" }}>
                            {formatRelative(Number(domain.expiry - domain.now))}
                          </span>
                        </td>
                        <td className="mono">{shortTokenId(domain.tokenId)}</td>
                        <td className="mono">
                          {domain.resolver === null ? "—" : shortAddress(domain.resolver)}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                            <Link className="btn btn-sm" href={`/domain/renew?name=${encodeURIComponent(domain.name)}`}>
                              تجديد
                            </Link>
                            <Link
                              className="btn btn-sm btn-ghost"
                              href={`/domain/resolver?name=${encodeURIComponent(domain.name)}`}
                            >
                              السجلات
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {isConnected && address !== undefined ? (
              <p className="tiny muted">
                المحفظة:{" "}
                <span className="mono" dir="ltr">
                  {address}
                </span>{" "}
                · وقت السلسلة:{" "}
                <span className="mono" dir="ltr">
                  {now.toString()}
                </span>
              </p>
            ) : null}
          </>
        )}
      </RequireWallet>
    </div>
  );
}
