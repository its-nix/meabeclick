"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import { Switch } from "radix-ui";
import { THEME_COOKIE, themeColor, type Theme } from "@/lib/theme";

const ThemeContext = createContext<{ theme: Theme; setTheme: (theme: Theme) => void }>({
  theme: "light",
  setTheme: () => {},
});

export function ThemeProvider({ initialTheme, children }: { initialTheme: Theme; children: ReactNode }) {
  const [theme, updateTheme] = useState(initialTheme);

  function setTheme(next: Theme) {
    document.documentElement.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColor[next]);
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${THEME_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    updateTheme(next);
  }

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function ThemeToggle() {
  const { theme, setTheme } = useContext(ThemeContext);

  return (
    <Switch.Root
      dir="ltr"
      checked={theme === "dark"}
      onCheckedChange={(checked) => setTheme(checked ? "dark" : "light")}
      aria-label="מצב כהה"
      className="group relative grid h-11 w-[66px] shrink-0 place-items-center rounded-full"
    >
      <span aria-hidden="true" className="relative h-8 w-full rounded-full border border-input bg-muted text-muted-foreground">
        <Sun className="absolute top-1/2 left-[9px] size-4 -translate-y-1/2" />
        <Moon className="absolute top-1/2 right-[9px] size-4 -translate-y-1/2" />
        <Switch.Thumb asChild>
          <span className="absolute top-0.5 left-0.5 grid size-[26px] place-items-center rounded-full bg-foreground text-background shadow-sm group-data-[state=checked]:translate-x-[34px] motion-safe:transition-transform">
            <Sun className="size-4 group-data-[state=checked]:hidden" />
            <Moon className="hidden size-4 group-data-[state=checked]:block" />
          </span>
        </Switch.Thumb>
      </span>
    </Switch.Root>
  );
}
