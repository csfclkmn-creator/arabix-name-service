"use client";

import { useState, type ReactNode } from "react";

import type { DescribedError } from "../lib/errors";

export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`badge badge-${tone}`}>
      <span className="dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function Alert({
  tone = "info",
  title,
  children,
}: {
  tone?: Tone;
  title?: string;
  children: ReactNode;
}) {
  const icon = tone === "danger" ? "!" : tone === "warning" ? "!" : tone === "success" ? "✓" : "i";
  return (
    <div className={`alert alert-${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <span className="alert-icon" aria-hidden="true">
        {icon}
      </span>
      <div>
        {title === undefined ? null : <strong style={{ display: "block", marginBottom: 4 }}>{title}</strong>}
        <div className="small" style={{ color: "var(--muted)" }}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function ErrorNote({ error }: { error: DescribedError }) {
  return (
    <Alert tone={error.rejected ? "warning" : "danger"} title={error.title}>
      <span className="mono" style={{ wordBreak: "break-word" }}>
        {error.detail}
      </span>
    </Alert>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="row" style={{ gap: 8 }}>
      <span className="spinner" aria-hidden="true" />
      {label === undefined ? <span className="sr-only">جارٍ التحميل</span> : <span className="small muted">{label}</span>}
    </span>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-title">{title}</span>
      {children === undefined ? null : <div className="small">{children}</div>}
      {action}
    </div>
  );
}

export function CopyButton({ value, label = "نسخ" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="copy-btn"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      aria-label={`${label}: ${value}`}
    >
      {copied ? "تم النسخ" : label}
    </button>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="stack" style={{ gap: 12, paddingBlock: "32px 8px" }}>
      {eyebrow === undefined ? null : <span className="eyebrow">{eyebrow}</span>}
      <div className="between">
        <h1 style={{ fontSize: "clamp(1.7rem, 3vw, 2.4rem)" }}>{title}</h1>
        {actions === undefined ? null : <div className="row">{actions}</div>}
      </div>
      {description === undefined ? null : <p className="lead">{description}</p>}
    </header>
  );
}

export function SkeletonRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="stack" style={{ gap: 10 }}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="skeleton" style={{ width: `${90 - index * 12}%` }} />
      ))}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string | undefined }) {
  return (
    <div className="stack" style={{ gap: 2 }}>
      <span className="tiny muted">{label}</span>
      <span style={{ fontWeight: 600, fontSize: "1.05rem" }}>{value}</span>
      {hint === undefined ? null : <span className="tiny" style={{ color: "var(--muted-2)" }}>{hint}</span>}
    </div>
  );
}
