import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyCachedTheme, applyTheme } from "./theme";

const STORAGE_KEY = "di2-theme-preference";

function mockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(ev: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return matches;
    },
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addEventListener: vi.fn((event: string, fn: EventListenerOrEventListenerObject) => {
      if (event === "change" && typeof fn === "function") {
        listeners.add(fn as (ev: MediaQueryListEvent) => void);
      }
    }),
    removeEventListener: vi.fn((event: string, fn: EventListenerOrEventListenerObject) => {
      if (event === "change" && typeof fn === "function") {
        listeners.delete(fn as (ev: MediaQueryListEvent) => void);
      }
    }),
    dispatchEvent: vi.fn(),
  };

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn(() => mql),
  });

  return {
    mql,
    listenerCount: () => listeners.size,
    setSystemDark(next: boolean) {
      matches = next;
      const ev = { matches: next } as MediaQueryListEvent;
      for (const fn of [...listeners]) {
        fn(ev);
      }
    },
  };
}

describe("theme utilities", () => {
  beforeEach(() => {
    document.documentElement.className = "";
    window.localStorage.clear();
  });

  afterEach(() => {
    // Ensure any active system media listener is cleaned up between tests
    applyTheme("light", { persist: false });
    document.documentElement.className = "";
    window.localStorage.clear();
  });

  it("toggles light, dark, and system classes and persists preference", () => {
    const media = mockMatchMedia(true);

    applyTheme("light");
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("light");

    applyTheme("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("dark");

    applyTheme("system");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("system");

    media.setSystemDark(false);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("applyCachedTheme falls back to system without writing empty storage and honors cached values", () => {
    mockMatchMedia(true);

    applyCachedTheme();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

    window.localStorage.setItem(STORAGE_KEY, "light");
    applyCachedTheme();
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("detaches earlier system matchMedia listeners when switching to explicit light or dark", () => {
    const media = mockMatchMedia(false);

    // Simulates src/main.tsx discarding the return value of applyCachedTheme()
    applyCachedTheme();
    expect(media.listenerCount()).toBe(1);

    // Switching to explicit light must remove the earlier listener
    applyTheme("light");
    expect(media.listenerCount()).toBe(0);
    media.setSystemDark(true);
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    // Switching back to system, then explicit dark must also not leak
    applyTheme("system");
    expect(media.listenerCount()).toBe(1);
    applyTheme("dark");
    expect(media.listenerCount()).toBe(0);
    media.setSystemDark(false);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);
  });
});
