import type { ThemePreference } from "../types/ipc";

const THEME_STORAGE_KEY = "di2-theme-preference";

let activeMediaCleanup: (() => void) | null = null;

function clearActiveMediaListener() {
  if (activeMediaCleanup) {
    activeMediaCleanup();
    activeMediaCleanup = null;
  }
}

/**
 * Applies the user's theme preference ("system" | "light" | "dark") to
 * `document.documentElement` by toggling the `dark` / `light` classes, and
 * optionally caches it in `localStorage` so subsequent launches paint in the
 * right theme before async config hydration completes.
 * Returns a cleanup callback for the system media-query listener.
 */
export function applyTheme(
  preference: ThemePreference | undefined,
  options?: { persist?: boolean }
): () => void {
  clearActiveMediaListener();

  if (typeof document === "undefined") return () => {};

  const pref: ThemePreference =
    preference === "light" || preference === "dark" || preference === "system"
      ? preference
      : "system";

  const shouldPersist = options?.persist ?? true;
  if (
    shouldPersist &&
    (preference === "light" || preference === "dark" || preference === "system")
  ) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      // Ignore storage access errors (e.g. restricted contexts)
    }
  }

  if (pref === "light") {
    document.documentElement.classList.remove("dark");
    document.documentElement.classList.add("light");
    return () => {};
  }

  if (pref === "dark") {
    document.documentElement.classList.remove("light");
    document.documentElement.classList.add("dark");
    return () => {};
  }

  document.documentElement.classList.remove("light");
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

  const cleanup = () => {
    mql.removeEventListener("change", listener);
    if (activeMediaCleanup === cleanup) {
      activeMediaCleanup = null;
    }
  };
  activeMediaCleanup = cleanup;
  return cleanup;
}

/**
 * Synchronously applies the last cached theme preference (or `"system"` if none)
 * without overwriting `localStorage`.
 */
export function applyCachedTheme(): () => void {
  let cached: ThemePreference = "system";
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (raw === "light" || raw === "dark" || raw === "system") {
        cached = raw;
      }
    } catch {
      // Ignore storage access errors
    }
  }
  return applyTheme(cached, { persist: false });
}
