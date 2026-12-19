import { useSyncExternalStore } from "react";

/**
 * Light or dark theme of the dashboard. The choice is saved on this device; without one, the system setting wins and
 * is followed while the app is open. Applied as the .dark class on <html> (app.css swaps the colour tokens), and
 * before the first paint by public/theme.js, which uses the same key.
 */
export type Theme = "light" | "dark";

const KEY = "rdvia.theme";
const listeners = new Set<() => void>();

function saved(): Theme | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null; // storage blocked (private mode): follow the system
  }
}

const systemQuery = (): MediaQueryList | null =>
  typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

export function currentTheme(): Theme {
  return saved() ?? (systemQuery()?.matches ? "dark" : "light");
}

function apply(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  for (const listener of listeners) listener();
}

/** Shows `theme` and keeps it; choosing the system's own theme goes back to following the system. */
export function setTheme(theme: Theme): void {
  const system: Theme = systemQuery()?.matches ? "dark" : "light";
  try {
    if (theme === system) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // not saved: still applied for this visit
  }
  apply(theme);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const query = systemQuery();
  const onSystem = () => {
    if (!saved()) apply(currentTheme());
  };
  query?.addEventListener("change", onSystem);
  return () => {
    listeners.delete(listener);
    query?.removeEventListener("change", onSystem);
  };
}

const snapshot = (): Theme => (document.documentElement.classList.contains("dark") ? "dark" : "light");

/** The theme shown now, and the way to change it. Every caller updates together. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  return [useSyncExternalStore(subscribe, snapshot), setTheme];
}

/** Puts the page in the saved or system theme (public/theme.js does it earlier in the browser). */
export function initTheme(): void {
  apply(currentTheme());
}
