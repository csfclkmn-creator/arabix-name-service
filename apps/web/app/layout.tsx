import type { ReactNode } from "react";

import { Providers } from "./providers";

export const metadata = {
  title: "Arabix Name Service",
  description:
    "Register a .arabix name on Base. .arabix is a proprietary namespace inside the Arabix protocol, not an ICANN top-level domain.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
