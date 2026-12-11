import { createPersistentStore } from "./persist";

export type Theme = "light" | "dark";

function systemTheme(): Theme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export const themeStore = createPersistentStore<Theme>({
  key: "symphoria.theme.v2",
  version: 1,
  fallback: () => {
    if (typeof window === "undefined") return "light";
    const legacy = window.localStorage.getItem("symphoria.theme");
    if (legacy === "light" || legacy === "dark") return legacy;
    return systemTheme();
  },
  migrate: (raw) => (raw === "light" || raw === "dark" ? raw : null),
  validate: (value): value is Theme => value === "light" || value === "dark",
});
