export const THEME_COOKIE = "mbc_theme";
export const themeColor = { light: "#ffffff", dark: "#191919" } as const;
export type Theme = keyof typeof themeColor;
