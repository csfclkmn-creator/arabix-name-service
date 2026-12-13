"use client";

import Link from "next/link";

import { ACTIVITY_LABELS, ACTIVITY_TONES, type ActivityItem } from "../lib/activity";
import { formatDateTime, shortAddress } from "../lib/format";
import { Badge, Empty } from "./ui";

export function ActivityList({
  items,
  explorerUrl,
  namesByTokenId,
  emptyTitle,
  emptyBody,
  limit,
}: {
  items: readonly ActivityItem[];
  explorerUrl: string | null;
  namesByTokenId?: ReadonlyMap<string, string>;
  emptyTitle: string;
  emptyBody: string;
  limit?: number;
}) {
  const rows = limit === undefined ? items : items.slice(0, limit);

  if (rows.length === 0) {
    return <Empty title={emptyTitle}>{emptyBody}</Empty>;
  }

  return (
    <div className="timeline">
      {rows.map((item) => {
        const name = item.name ?? (item.tokenId === null ? null : (namesByTokenId?.get(item.tokenId.toString()) ?? null));
        return (
          <article key={item.id} className="timeline-item">
            <div className="stack" style={{ gap: 4 }}>
              <Badge tone={ACTIVITY_TONES[item.kind]}>{ACTIVITY_LABELS[item.kind]}</Badge>
              <span className="tiny muted">
                {item.timestamp === null ? `كتلة ${item.blockNumber.toString()}` : formatDateTime(item.timestamp)}
              </span>
            </div>
            <div className="stack" style={{ gap: 4 }}>
              <div className="row" style={{ gap: 8 }}>
                <strong style={{ fontWeight: 500 }}>{item.title}</strong>
                {name === null ? null : (
                  <Link className="domain-name small" href={`/domain?name=${encodeURIComponent(name)}`}>
                    {name}
                  </Link>
                )}
              </div>
              {item.detail === null ? null : (
                <span className="tiny muted">
                  {item.detail.startsWith("0x") ? <span className="mono">{shortAddress(item.detail, 6)}</span> : item.detail}
                </span>
              )}
              <span className="tiny" style={{ color: "var(--muted-2)" }}>
                {explorerUrl === null ? (
                  <span className="mono">{item.txHash}</span>
                ) : (
                  <a className="mono" href={`${explorerUrl}/tx/${item.txHash}`} target="_blank" rel="noreferrer">
                    {item.txHash.slice(0, 22)}…
                  </a>
                )}
              </span>
            </div>
          </article>
        );
      })}
    </div>
  );
}
