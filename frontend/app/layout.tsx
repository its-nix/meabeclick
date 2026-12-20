import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Direction } from "radix-ui";
import "@fontsource-variable/heebo";
import "./globals.css";
import { StyleNonce } from "@/components/style-nonce";
import { NotebookBackground } from "@/components/notebook-background";
import { ThemeProvider } from "@/components/theme-toggle";
import { THEME_COOKIE, themeColor } from "@/lib/theme";

export const metadata: Metadata = {
  title: { default: "מאה בקליק", template: "%s · מאה בקליק" },
  description: "שיעורים פרטיים במתמטיקה, תרגול בין השיעורים ודף אישי לכל משפחה.",
  // Same cache version as BRAND_LOGO_SRC (frontend/lib/shared/brand.ts); tests/unit/shared/brand-tokens.test.mjs keeps them equal.
  icons: { icon: "/images/favicon.svg?v=blue-20261025" },
};

async function currentTheme() {
  return (await cookies()).get(THEME_COOKIE)?.value === "dark" ? "dark" : "light";
}

export async function generateViewport(): Promise<Viewport> {
  return { viewportFit: "cover", themeColor: themeColor[await currentTheme()] };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = await currentTheme();
  return (
    <html lang="he" dir="rtl" data-theme={theme}>
      <body>
        <StyleNonce />
        <NotebookBackground />
        <Direction.Provider dir="rtl">
          <ThemeProvider initialTheme={theme}>{children}</ThemeProvider>
        </Direction.Provider>
      </body>
    </html>
  );
}
