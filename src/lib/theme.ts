import type { ThemePreference } from "../types/ipc";

/**
 * Applies the user's theme preference ("system" | "light" | "dark") to
 * `document.documentElement` by toggling the `dark` class.
 * Returns a cleanup callback for the system media-query listener.
 */
export function applyTheme(preference: ThemePreference | undefined): () => void {
  if (typeof document === "undefined") return () => {};

  const pref: ThemePreference =
    preference === "light" || preference === "dark" || preference === "system"
      ? preference
      : "system";

  if (pref === "light") {
    document.documentElement.classList.remove("dark");
    return () => {};
  }

  if (pref === "dark") {
    document.documentElement.classList.add("dark");
    return () => {};
  }

  const mql =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;

  const sync = (matches: boolean) => {
    document.documentElement.classList.toggle("dark", matches);
  };

  sync(mql ? mql.matches : false);

  if (!mql) return () => {};
  const listener = (ev: MediaQueryListEvent) => sync(ev.matches);
  mql.addEventListener("change", listener);
  return () => mql.removeEventListener("change", listener);
}
