import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "@fontsource-variable/heebo";
import "./globals.css";
import { StyleNonce } from "@/components/style-nonce";
import { ProductAnalytics } from "@/components/product-analytics";
import { backendFetch } from "@/lib/backend";
import { analyticsPath } from "../../src/lib/product-analytics";
import type { AnalyticsAccess } from "../../src/lib/frontend-auth-contract";

export const metadata: Metadata = {
  title: { default: "מאה בקליק", template: "%s · מאה בקליק" },
  description: "שיעורים פרטיים במתמטיקה וכל מה שצריך כדי להתקדם בין השיעורים.",
  icons: { icon: "/images/favicon.svg" },
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: "#f8fafc",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const path = (await headers()).get("x-meabeclick-page-path");
  let websiteId: string | null = null;
  if (path && analyticsPath(path)) {
    try {
      const response = await backendFetch("/api/frontend/auth?view=analytics", { signal: AbortSignal.timeout(1500) });
      if (response.ok) websiteId = (await response.json() as AnalyticsAccess).websiteId;
    } catch {
      // Analytics must not prevent the application from rendering.
    }
  }
  return <html lang="he" dir="rtl"><body><StyleNonce />{children}{websiteId && <ProductAnalytics websiteId={websiteId} />}</body></html>;
}
