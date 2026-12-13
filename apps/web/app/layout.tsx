import type { Metadata } from "next";
import type { ReactNode } from "react";

import { SiteFooter, SiteHeader } from "../components/shell";
import { ChainNotice } from "../components/wallet";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Arabix — سجل أسماء .arabix",
  description:
    "سجّل اسمًا مثل doctor.arabix على Base. .arabix مساحة أسماء خاصة بمشروع Arabix وليست نطاقًا معتمدًا من ICANN.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <Providers>
          <SiteHeader />
          <div className="container" style={{ marginTop: 16 }}>
            <ChainNotice />
          </div>
          <main className="container" style={{ paddingBottom: 24 }}>
            {children}
          </main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
