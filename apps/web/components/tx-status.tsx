"use client";

import type { WriteFlow } from "../lib/write";
import { ErrorNote, Spinner } from "./ui";

/** The four transaction states, plus the receipt link when an explorer is configured. */
export function TxStatus({ flow, explorerUrl }: { flow: WriteFlow; explorerUrl: string | null }) {
  if (flow.phase === "idle") return null;

  return (
    <div className="stack" style={{ gap: 10 }}>
      {flow.phase === "signing" ? (
        <div className="alert alert-info">
          <span className="alert-icon" aria-hidden="true">
            i
          </span>
          <div className="small">بانتظار الموافقة في المحفظة…</div>
        </div>
      ) : null}

      {flow.phase === "pending" ? (
        <div className="alert alert-info">
          <span className="alert-icon" aria-hidden="true">
            <Spinner />
          </span>
          <div className="small">
            أُرسلت المعاملة وتنتظر الإيصال.{" "}
            {flow.hash === null ? null : <span className="mono">{flow.hash.slice(0, 18)}…</span>}
          </div>
        </div>
      ) : null}

      {flow.phase === "confirmed" && flow.receipt !== null ? (
        <div className="alert alert-success">
          <span className="alert-icon" aria-hidden="true">
            ✓
          </span>
          <div className="small">
            <strong style={{ display: "block", color: "var(--text)" }}>تم التأكيد على السلسلة</strong>
            الكتلة <span className="mono">{flow.receipt.blockNumber.toString()}</span> · الغاز المستخدم{" "}
            <span className="mono">{flow.receipt.gasUsed.toString()}</span>
            {flow.hash === null ? null : (
              <>
                {" "}
                ·{" "}
                {explorerUrl === null ? (
                  <span className="mono">{flow.hash}</span>
                ) : (
                  <a className="mono" href={`${explorerUrl}/tx/${flow.hash}`} target="_blank" rel="noreferrer">
                    عرض المعاملة
                  </a>
                )}
              </>
            )}
          </div>
        </div>
      ) : null}

      {flow.error === null ? null : <ErrorNote error={flow.error} />}
    </div>
  );
}
