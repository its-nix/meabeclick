import type { Metadata } from "next";
import { connection } from "next/server";
import "@fontsource-variable/heebo";
import "./globals.css";
import { StyleNonce } from "@/components/style-nonce";

export const metadata: Metadata = {
  title: { default: "מאה בקליק", template: "%s · מאה בקליק" },
  description: "שיעורים פרטיים במתמטיקה וכל מה שצריך כדי להתקדם בין השיעורים.",
  icons: { icon: "/images/favicon.svg" },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return <html lang="he" dir="rtl"><body><StyleNonce />{children}</body></html>;
}
