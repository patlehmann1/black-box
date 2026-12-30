export const THEME_COOKIE = "theme";

export type Theme = "system" | "light" | "dark";

/** The page's outer color, for the browser's own bars. Matches --ground. */
export const GROUND = { light: "#eceef0", dark: "#08090a" };

export const parseTheme = (value: string | undefined): Theme => (value === "light" || value === "dark" ? value : "system");
