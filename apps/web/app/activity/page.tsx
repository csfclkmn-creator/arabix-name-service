"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { ActivityList } from "../../components/activity-list";
import { Alert, Badge, PageHeader, SkeletonRows } from "../../components/ui";
import { RequireWallet, useWallet } from "../../components/wallet";
import { ACTIVITY_LABELS, type ActivityKind } from "../../lib/activity";
import { deployment, isConfigured } from "../../lib/config";
import { useActivity, useMyDomains } from "../../lib/hooks";

const FILTERS: ReadonlyArray<ActivityKind | "all"> = [
  "all",
  "registered",
  "renewed",
  "record-updated",
  "payment",
  "transferred",
  "reclaimed",
  "resolver-changed",
];

export default function ActivityPage() {
  const { address } = useWallet();
  const domains = useMyDomains(address);
  const [filter, setFilter] = useState<ActivityKind | "all">("all");

  const tokenIds = useMemo(() => (domains.data?.domains ?? []).map((domain) => domain.tokenId), [domains.data]);
  const namesByTokenId = useMemo(() => {
    const map = new Map<string, string>();
    for (const domain of domains.data?.domains ?? []) map.set(domain.tokenId.toString(), domain.name);
    return map;
  }, [domains.data]);

  const activity = useActivity({ tokenIds, address });
  const items = activity.data ?? [];
  const filtered = filter === "all" ? items : items.filter((item) => item.kind === filter);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="السجل"
        title="سجل المعاملات"
        description="أحداث العقود للأسماء التي تملكها محفظتك، مقروءة من السجل والمسجّل والـ resolver والـ NFT مباشرة."
      />

      {!isConfigured ? (
        <Alert tone="warning" title="لا توجد عقود في هذا البناء">
          بدون عنواني السجل والمسجّل لا يوجد ما يُقرأ.
        </Alert>
      ) : null}

      <RequireWallet>
        {domains.isPending ? (
          <div className="card">
            <SkeletonRows rows={4} />
          </div>
        ) : domains.isError ? (
          <Alert tone="danger" title="تعذّرت قراءة أسماء المحفظة">
            <span className="mono">
              {domains.error instanceof Error ? domains.error.message : String(domains.error)}
            </span>
          </Alert>
        ) : (
          <>
            <div className="row" style={{ gap: 8 }}>
              {FILTERS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className={`btn btn-sm ${filter === kind ? "btn-primary" : "btn-ghost"}`}
                  onClick={() => setFilter(kind)}
                >
                  {kind === "all" ? "الكل" : ACTIVITY_LABELS[kind]}
                </button>
              ))}
            </div>

            <div className="card">
              {activity.isPending ? (
                <SkeletonRows rows={5} />
              ) : activity.isError ? (
                <Alert tone="danger" title="تعذّرت قراءة السجل">
                  <span className="mono">
                    {activity.error instanceof Error ? activity.error.message : String(activity.error)}
                  </span>
                </Alert>
              ) : (
                <ActivityList
                  items={filtered}
                  explorerUrl={deployment?.explorerUrl ?? null}
                  namesByTokenId={namesByTokenId}
                  emptyTitle={tokenIds.length === 0 ? "لا أسماء في هذه المحفظة" : "لا أحداث مطابقة"}
                  emptyBody={
                    tokenIds.length === 0
                      ? "السجل يُبنى من أسماء محفظتك. سجّل اسمًا أولًا."
                      : `نطاق المسح يبدأ من الكتلة ${deployment?.fromBlock.toString() ?? "0"} — إن كان النشر أقدم، اضبط NEXT_PUBLIC_DEPLOY_BLOCK.`
                  }
                />
              )}
            </div>

            <div className="row between">
              <Badge tone="neutral">{filtered.length} حدث</Badge>
              <Link className="btn btn-ghost btn-sm" href="/dashboard">
                أسماءي
              </Link>
            </div>
          </>
        )}
      </RequireWallet>
    </div>
  );
}
