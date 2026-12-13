"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { isAdminConfigured } from "../lib/admin-config";
import { isConfigured } from "../lib/config";
import { WalletChip } from "./wallet";

const LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/search", label: "بحث" },
  { href: "/dashboard", label: "أسماءي" },
  { href: "/marketplace", label: "السوق" },
  { href: "/activity", label: "السجل" },
  // Only shown when this build has a role record and a timelock to read: a link to a panel that
  // cannot answer anything would be noise on every other deployment.
  ...(isAdminConfigured ? [{ href: "/admin", label: "الإدارة" }] : []),
];

export function SiteHeader() {
  const pathname = usePathname();

  return (
    <header className="site-header">
      <div className="container">
        <Link className="brand" href="/">
          <span className="brand-mark" aria-hidden="true">
            A
          </span>
          <span>
            Arabix
            <span className="tiny muted" style={{ display: "block", lineHeight: 1, fontWeight: 400 }}>
              Name Service
            </span>
          </span>
        </Link>

        <nav className="nav" aria-label="التنقل الرئيسي">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              data-active={pathname === link.href || (link.href === "/admin" && pathname.startsWith("/admin"))}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="header-actions">
          <WalletChip />
        </div>
      </div>
      {isConfigured ? null : (
        <div className="container" style={{ paddingBlock: 8 }}>
          <span className="badge badge-warning">لا توجد عقود مُهيّأة في هذا البناء — القراءات معطّلة</span>
        </div>
      )}
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container">
        <div style={{ maxWidth: "60ch" }}>
          <strong style={{ color: "var(--muted)" }}>.arabix مساحة أسماء خاصة بمشروع Arabix</strong>، وليست نطاقًا
          معتمدًا من ICANN. لا يفتحها المتصفح بدون بوابة Arabix. هذه الواجهة تعمل على Base Sepolia فقط، ولا تُجري
          أي نشر أو دفع حقيقي.
        </div>
        <div className="row" style={{ gap: 16 }}>
          <Link href="/marketplace">حالة السوق</Link>
          <Link href="/connect">المحفظة</Link>
        </div>
      </div>
    </footer>
  );
}
