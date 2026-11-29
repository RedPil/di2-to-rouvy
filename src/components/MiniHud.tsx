import { useEffect, useRef, useState } from "react";
import { Lock, Pause, Play, X } from "lucide-react";
import {
  EVENTS,
  type BridgeState,
  type HudSettingsPayload,
  type ShiftEventPayload,
} from "../types/ipc";
import * as tauri from "../lib/tauri";
import { ROUVY_SHORTCUTS, formatKeycap } from "../lib/helpers";
import { applyTheme } from "../lib/theme";

interface HudPulse {
  direction: ShiftEventPayload["direction"];
  steps: number;
  keyName: string;
  animKey: number;
}

export default function MiniHud() {
  const [bridgeState, setBridgeState] = useState<BridgeState | null>(null);
  const [hudSettings, setHudSettings] = useState<HudSettingsPayload>({
    visible: true,
    scale: 1.0,
    opacity: 0.94,
    clickThrough: false,
  });
  const [pulse, setPulse] = useState<HudPulse | null>(null);

  const lastShiftTsRef = useRef<number>(0);
  const pulseTimerRef = useRef<number | null>(null);
  const themeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    document.documentElement.classList.add("hud-window");

    let unlistenList: Array<() => void> = [];
    let cancelled = false;

    const attachAndHydrate = async () => {
      // Subscribe first so no events are missed during hydration
      const results = await Promise.allSettled([
        tauri.listenEvent(EVENTS.BRIDGE_STATE_CHANGED, (st) => {
          setBridgeState(st);
        }),
        tauri.listenEvent(EVENTS.TARGET_HEALTH_CHANGED, (health) => {
          setBridgeState((prev) =>
            prev ? { ...prev, targetHealth: health } : prev
          );
        }),
        tauri.listenEvent(EVENTS.HUD_SETTINGS_CHANGED, (settings) => {
          setHudSettings(settings);
        }),
        tauri.listenEvent(EVENTS.CONFIG_CHANGED, (cfg) => {
          themeCleanupRef.current?.();
          themeCleanupRef.current = applyTheme(cfg.theme);
          setHudSettings({
            visible: cfg.hudEnabled,
            scale: cfg.hudScale,
            opacity: cfg.hudOpacity,
            clickThrough: cfg.hudClickThrough,
          });
        }),
        tauri.listenEvent(EVENTS.SHIFT_EVENT, (ev) => {
          // Only animate shift pulses when the shift was actually dispatched
          if (!ev.dispatched || ev.direction === "none") return;

          const delta = ev.timestampMs - lastShiftTsRef.current;
          lastShiftTsRef.current = ev.timestampMs;

          setPulse((prev) => {
            const combo =
              prev !== null &&
              delta <= 600 &&
              prev.direction === ev.direction &&
              (ev.direction === "down" || ev.direction === "up");
            return {
              direction: ev.direction,
              steps: combo ? prev.steps + ev.steps : ev.steps,
              keyName: ev.keyName,
              animKey: (prev?.animKey ?? 0) + 1,
            };
          });

          if (pulseTimerRef.current !== null) {
            window.clearTimeout(pulseTimerRef.current);
          }
          pulseTimerRef.current = window.setTimeout(() => {
            setPulse(null);
          }, 1500);
        }),
      ]);

      const resolvedFns: Array<() => void> = [];
      for (const res of results) {
        if (res.status === "fulfilled") {
          resolvedFns.push(res.value);
        }
      }

      if (cancelled) {
        for (const fn of resolvedFns) fn();
        return;
      }
      unlistenList = resolvedFns;

      // Hydrate initial state after listeners are attached
      const [stateRes, cfgRes] = await Promise.allSettled([
        tauri.getBridgeState(),
        tauri.getConfig(),
      ]);
      if (cancelled) return;

      if (stateRes.status === "fulfilled") {
        setBridgeState((prev) => prev ?? stateRes.value);
      }
      if (cfgRes.status === "fulfilled") {
        const cfg = cfgRes.value;
        themeCleanupRef.current?.();
        themeCleanupRef.current = applyTheme(cfg.theme);
        setHudSettings({
          visible: cfg.hudEnabled,
          scale: cfg.hudScale,
          opacity: cfg.hudOpacity,
          clickThrough: cfg.hudClickThrough,
        });
      }
    };

    void attachAndHydrate();

    return () => {
      cancelled = true;
      for (const fn of unlistenList) fn();
      themeCleanupRef.current?.();
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
    };
  }, []);

  const status = bridgeState?.status ?? "idle";
  const paused = bridgeState?.paused ?? false;
  const echoOnlyMode = bridgeState?.echoOnlyMode ?? false;
  const uipiMismatch = bridgeState?.targetHealth.uipiMismatch ?? false;
  const rouvyFocused = bridgeState?.targetHealth.rouvyFocused ?? false;

  const isConnecting =
    status === "connecting" || status === "scanning" || status === "reconnecting";
  const isDisconnected = status === "idle" || status === "error";
  const isWarning = isConnecting || isDisconnected;

  const borderClass = pulse
    ? pulse.direction === "down"
      ? "border-[var(--shift-down)]"
      : pulse.direction === "up"
        ? "border-[var(--shift-up)]"
        : "border-[var(--accent)]"
    : uipiMismatch
      ? "border-[var(--status-error)]"
      : isWarning || paused || echoOnlyMode
        ? "border-[var(--status-warning)]"
        : "border-[var(--border-strong)]";

  const leftDotClass =
    status === "connected" && !paused && !echoOnlyMode
      ? "bg-[var(--status-connected)]"
      : uipiMismatch || status === "error"
        ? "bg-[var(--status-error)]"
        : "bg-[var(--status-warning)]";

  const scale = Math.max(1, Math.min(1.6, hudSettings.scale || 1));
  const baseFontPx = Math.round(13 * scale);

  const renderCenterText = () => {
    if (pulse) {
      if (pulse.direction === "down") {
        return (
          <span
            key={pulse.animKey}
            className="pointer-events-none animate-shift-down font-mono text-[1.05em] font-bold tabular-nums text-[var(--shift-down)]"
          >
            Down -{pulse.steps}
          </span>
        );
      }
      if (pulse.direction === "up") {
        return (
          <span
            key={pulse.animKey}
            className="pointer-events-none animate-shift-up font-mono text-[1.05em] font-bold tabular-nums text-[var(--shift-up)]"
          >
            Up +{pulse.steps}
          </span>
        );
      }
      const sc = ROUVY_SHORTCUTS.find(
        (s) => s.key.toLowerCase() === pulse.keyName.toLowerCase()
      );
      return (
        <span
          key={pulse.animKey}
          className="pointer-events-none text-[0.95em] font-bold text-[var(--text-primary)]"
        >
          {sc ? sc.shortLabel : formatKeycap(pulse.keyName)}
        </span>
      );
    }

    if (uipiMismatch) {
      return (
        <span className="pointer-events-none text-[0.92em] font-semibold text-[var(--status-error)]">
          Admin Fix
        </span>
      );
    }
    if (echoOnlyMode) {
      return (
        <span className="pointer-events-none text-[0.92em] font-semibold text-[var(--status-warning)]">
          Test Mode
        </span>
      );
    }
    if (paused) {
      return (
        <span className="pointer-events-none text-[0.92em] font-semibold text-[var(--status-warning)]">
          Paused
        </span>
      );
    }
    if (isConnecting) {
      return (
        <span className="pointer-events-none text-[0.92em] font-medium text-[var(--text-secondary)]">
          Connecting
        </span>
      );
    }
    if (isDisconnected) {
      return (
        <span className="pointer-events-none text-[0.92em] font-medium text-[var(--status-warning)]">
          Wake Di2
        </span>
      );
    }
    return (
      <span className="pointer-events-none text-[0.92em] font-semibold text-[var(--text-secondary)]">
        Ready
      </span>
    );
  };

  return (
    <div
      className="flex h-full w-full items-center justify-center bg-transparent p-0.5"
      style={{
        opacity: Math.max(0.4, Math.min(1, hudSettings.opacity)),
        fontSize: `${baseFontPx}px`,
      }}
    >
      <div
        data-tauri-drag-region
        className={`group relative flex h-full w-full cursor-move items-center justify-between gap-[0.55em] rounded-full border bg-[var(--bg-card)] px-[0.9em] transition-colors duration-150 ${borderClass}`}
      >
        {/* Left: Di2 indicator */}
        <div className="pointer-events-none flex shrink-0 items-center gap-[0.45em]">
          <span
            className={`h-[0.62em] w-[0.62em] rounded-full ${leftDotClass}`}
          />
          <span className="text-[0.92em] font-semibold tracking-tight text-[var(--text-primary)]">
            Di2
          </span>
        </div>

        {/* Center: Shift Pulse or State */}
        <div className="pointer-events-none flex min-w-0 flex-1 items-center justify-center truncate">
          {renderCenterText()}
        </div>

        {/* Right: ROUVY Focus Status / Lock */}
        <div className="pointer-events-none flex shrink-0 items-center gap-[0.35em] text-[0.88em] font-semibold">
          {hudSettings.clickThrough && (
            <Lock className="h-[0.95em] w-[0.95em] text-[var(--text-muted)]" />
          )}
          <span
            className={
              uipiMismatch
                ? "text-[var(--status-error)]"
                : rouvyFocused
                  ? "text-[var(--status-connected)]"
                  : "text-[var(--text-muted)]"
            }
          >
            ROUVY
          </span>
        </div>

        {/* Hover-only quick Pause & Hide controls (disabled when click-through locked) */}
        {!hudSettings.clickThrough && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="pointer-events-none absolute inset-y-0 right-[0.35em] flex items-center gap-[0.3em] rounded-full bg-[var(--bg-card)] pl-[0.5em] pr-[0.2em] opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100"
          >
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void tauri.setPaused(!paused).catch(() => {});
              }}
              title={paused ? "Resume Shifting" : "Pause Shifting"}
              aria-label={paused ? "Resume Shifting" : "Pause Shifting"}
              className="flex h-[1.85em] w-[1.85em] items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              {paused ? (
                <Play className="h-[0.9em] w-[0.9em] text-[var(--status-connected)]" />
              ) : (
                <Pause className="h-[0.9em] w-[0.9em] text-[var(--status-warning)]" />
              )}
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void tauri.setHudVisible(false).catch(() => {});
              }}
              title="Hide Mini-HUD"
              aria-label="Hide Mini-HUD"
              className="flex h-[1.85em] w-[1.85em] items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--status-error)] hover:border-[var(--status-error)] hover:bg-[var(--status-error)] hover:text-white"
            >
              <X className="h-[0.9em] w-[0.9em]" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
