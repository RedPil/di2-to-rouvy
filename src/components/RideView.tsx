import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  BatteryMedium,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
} from "lucide-react";
import type {
  AppConfig,
  BridgeState,
  ShiftEventPayload,
  ShiftProfile,
} from "../types/ipc";
import {
  ROUVY_SHORTCUTS,
  formatKeycap,
  formatTime,
  profileUsesMainPaddles,
} from "../lib/helpers";
import HealthBanners from "./HealthBanners";

export interface SequencedShiftEvent {
  seq: number;
  event: ShiftEventPayload;
}

interface RideViewProps {
  config: AppConfig;
  activeProfile: ShiftProfile;
  bridgeState: BridgeState;
  latestShift: SequencedShiftEvent | null;
  outdoorBannerDismissed: boolean;
  onDismissOutdoorBanner: () => void;
  onOpenOutdoorInfo: () => void;
  onTogglePause: () => void;
  onToggleSwap: () => void;
  onToggleHud: () => void;
  onStartBridge: () => void;
  onRelaunchAsAdmin: () => void;
  onOpenBluetoothSettings: () => void;
  onOpenTroubleshooting: () => void;
  onToggleFocusGuard: (enabled: boolean) => void;
  onSwitchToHoodButtons: () => void;
  onClearEchoOnlyMode: () => void;
}

interface ActiveShiftDisplay {
  direction: ShiftEventPayload["direction"];
  steps: number;
  keyName: string;
  label: string;
  timestampMs: number;
  dispatched: boolean;
  suppressedReason: string | null;
  animKey: number;
}

const RideView = React.memo(function RideView({
  config,
  activeProfile,
  bridgeState,
  latestShift,
  outdoorBannerDismissed,
  onDismissOutdoorBanner,
  onOpenOutdoorInfo,
  onTogglePause,
  onToggleSwap,
  onToggleHud,
  onStartBridge,
  onRelaunchAsAdmin,
  onOpenBluetoothSettings,
  onOpenTroubleshooting,
  onToggleFocusGuard,
  onSwitchToHoodButtons,
  onClearEchoOnlyMode,
}: RideViewProps) {
  const [activeDisplay, setActiveDisplay] = useState<ActiveShiftDisplay | null>(
    null
  );
  const lastSeqRef = useRef<number>(latestShift?.seq ?? 0);
  const lastShiftTsRef = useRef<number>(0);
  const fadeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!latestShift || latestShift.seq === lastSeqRef.current) return;
    lastSeqRef.current = latestShift.seq;
    const ev = latestShift.event;
    if (ev.direction === "none") return;

    const delta = ev.timestampMs - lastShiftTsRef.current;
    lastShiftTsRef.current = ev.timestampMs;

    setActiveDisplay((prev) => {
      const canCombo =
        ev.dispatched &&
        prev !== null &&
        prev.dispatched &&
        delta <= 600 &&
        prev.direction === ev.direction &&
        (ev.direction === "down" || ev.direction === "up");

      return {
        direction: ev.direction,
        steps: canCombo ? prev.steps + ev.steps : ev.steps,
        keyName: ev.keyName,
        label: ev.label,
        timestampMs: ev.timestampMs,
        dispatched: ev.dispatched,
        suppressedReason: ev.suppressedReason,
        animKey: latestShift.seq,
      };
    });

    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
    }
    fadeTimerRef.current = window.setTimeout(() => {
      setActiveDisplay(null);
    }, 3500);
  }, [latestShift]);

  useEffect(() => {
    return () => {
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
      }
    };
  }, []);

  const { status, paused, echoOnlyMode, connection, targetHealth } = bridgeState;

  const isConnected = status === "connected" || status === "paused";
  const isConnecting =
    status === "scanning" || status === "connecting" || status === "reconnecting";

  const di2DotColor =
    status === "connected" && !paused
      ? "bg-[var(--status-connected)]"
      : status === "error"
        ? "bg-[var(--status-error)]"
        : "bg-[var(--status-warning)]";

  const di2StatusLabel =
    status === "connected"
      ? connection.deviceName ?? "Di2 Connected"
      : status === "paused"
        ? `${connection.deviceName ?? "Di2"} (Paused)`
        : status === "connecting"
          ? "Connecting to Di2..."
          : status === "scanning" || status === "reconnecting"
            ? "Searching for Di2..."
            : status === "error"
              ? "Di2 Error"
              : "Di2 Disconnected";

  const rouvyDotColor = targetHealth.uipiMismatch
    ? "bg-[var(--status-error)]"
    : targetHealth.rouvyFocused
      ? "bg-[var(--status-connected)]"
      : "bg-[var(--status-warning)]";

  const rouvyStatusLabel = targetHealth.uipiMismatch
    ? "Admin Fix Needed"
    : targetHealth.rouvyFocused
      ? "ROUVY Ready"
      : targetHealth.rouvyRunning
        ? "ROUVY in Background"
        : "ROUVY Not Open";

  const renderHeroContent = () => {
    if (activeDisplay) {
      if (!activeDisplay.dispatched) {
        return (
          <div className="text-center">
            <p className="text-[36px] font-bold tracking-tight text-[var(--text-secondary)]">
              Shift Held
            </p>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              {activeDisplay.label} —{" "}
              {activeDisplay.suppressedReason ?? "Not sent to ROUVY"}
            </p>
          </div>
        );
      }

      if (activeDisplay.direction === "down") {
        return (
          <div key={activeDisplay.animKey} className="animate-shift-down text-center">
            <div className="inline-flex items-center gap-3 text-[44px] font-bold leading-none tracking-tight tabular-nums text-[var(--shift-down)]">
              <ArrowDown className="h-10 w-10 stroke-[2.5]" />
              <span>Shift Down -{activeDisplay.steps}</span>
            </div>
            <p className="mt-3 text-sm text-[var(--text-secondary)]">
              {activeDisplay.label} · {formatTime(activeDisplay.timestampMs)}
            </p>
          </div>
        );
      }

      if (activeDisplay.direction === "up") {
        return (
          <div key={activeDisplay.animKey} className="animate-shift-up text-center">
            <div className="inline-flex items-center gap-3 text-[44px] font-bold leading-none tracking-tight tabular-nums text-[var(--shift-up)]">
              <ArrowUp className="h-10 w-10 stroke-[2.5]" />
              <span>Shift Up +{activeDisplay.steps}</span>
            </div>
            <p className="mt-3 text-sm text-[var(--text-secondary)]">
              {activeDisplay.label} · {formatTime(activeDisplay.timestampMs)}
            </p>
          </div>
        );
      }

      const shortcut = ROUVY_SHORTCUTS.find(
        (s) => s.key.toLowerCase() === activeDisplay.keyName.toLowerCase()
      );
      return (
        <div key={activeDisplay.animKey} className="text-center">
          <div className="text-[40px] font-bold leading-none tracking-tight text-[var(--text-primary)]">
            {shortcut ? shortcut.shortLabel : `Key ${formatKeycap(activeDisplay.keyName)}`}
          </div>
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            {activeDisplay.label} · {formatTime(activeDisplay.timestampMs)}
          </p>
        </div>
      );
    }

    // Calm ready / status state
    if (echoOnlyMode) {
      return (
        <div className="text-center">
          <p className="text-[40px] font-bold leading-tight tracking-tight text-[var(--status-warning)]">
            Test Mode Active
          </p>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Button presses are currently captured locally and not sent to ROUVY.
          </p>
        </div>
      );
    }

    if (paused) {
      return (
        <div className="text-center">
          <p className="text-[40px] font-bold leading-tight tracking-tight text-[var(--status-warning)]">
            Shifting Paused
          </p>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Select Resume Shifting when you are ready to change gears again.
          </p>
        </div>
      );
    }

    if (!isConnected) {
      return (
        <div className="text-center">
          <p className="text-[38px] font-bold leading-tight tracking-tight text-[var(--text-secondary)]">
            {isConnecting ? "Searching for Di2" : "Bike Not Connected"}
          </p>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            {!isConnecting && connection.lastError
              ? connection.lastError
              : "Press any shift button on your bike to wake Shimano Di2."}
          </p>
        </div>
      );
    }

    const lastRecorded = bridgeState.lastShift;
    return (
      <div className="text-center">
        <p className="text-[42px] font-bold leading-tight tracking-tight text-[var(--text-primary)]">
          Ready to Shift
        </p>
        <p className="mt-2.5 text-sm text-[var(--text-secondary)]">
          {lastRecorded && lastRecorded.dispatched
            ? `Last button: ${lastRecorded.label} at ${formatTime(lastRecorded.timestampMs)}`
            : "Press any button on your handlebars to shift in ROUVY."}
        </p>
      </div>
    );
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col justify-between gap-5 px-7 py-6">
      {/* Top Status Strip */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <span className={`h-2.5 w-2.5 rounded-full ${di2DotColor}`} />
            <span>{di2StatusLabel}</span>
          </div>

          {isConnected && connection.batteryPercent != null && (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium tabular-nums text-[var(--text-secondary)]">
              <BatteryMedium className="h-4 w-4 text-[var(--text-muted)]" />
              {connection.batteryPercent}%
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-secondary)]">
            <span className={`h-2.5 w-2.5 rounded-full ${rouvyDotColor}`} />
            <span>{rouvyStatusLabel}</span>
          </div>

          <span className="text-[var(--border-strong)]" aria-hidden="true">
            |
          </span>

          <span className="text-sm font-medium text-[var(--text-primary)]">
            {activeProfile.name}
          </span>

          {profileUsesMainPaddles(activeProfile) && (
            <button
              type="button"
              onClick={onOpenOutdoorInfo}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-2.5 text-[13px] font-semibold text-[var(--status-warning-text)] hover:opacity-90"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-[var(--status-warning)]" />
              Indoor Paddles Active
            </button>
          )}
        </div>
      </header>

      {/* Single Highest-Priority Alert Banner (only shown if action needed) */}
      <HealthBanners
        bridgeState={bridgeState}
        config={config}
        activeProfile={activeProfile}
        outdoorBannerDismissed={outdoorBannerDismissed}
        onDismissOutdoorBanner={onDismissOutdoorBanner}
        onRelaunchAsAdmin={onRelaunchAsAdmin}
        onOpenBluetoothSettings={onOpenBluetoothSettings}
        onOpenTroubleshooting={onOpenTroubleshooting}
        onToggleFocusGuard={onToggleFocusGuard}
        onSwitchToHoodButtons={onSwitchToHoodButtons}
        onClearEchoOnlyMode={onClearEchoOnlyMode}
      />

      {/* Spacious Centered Live Shift Readout */}
      <section
        aria-live="polite"
        className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-8 py-10"
      >
        {renderHeroContent()}

        <div className="mt-6 flex flex-wrap items-center justify-center gap-5 text-[13px] text-[var(--text-muted)]">
          <span>
            Down key:{" "}
            <span className="keycap ml-1">{formatKeycap(activeProfile.shiftDownKey)}</span>
          </span>
          <span>
            Up key:{" "}
            <span className="keycap ml-1">{formatKeycap(activeProfile.shiftUpKey)}</span>
          </span>
          {bridgeState.shiftsThisSession > 0 && (
            <span className="tabular-nums">
              {bridgeState.shiftsThisSession}{" "}
              {bridgeState.shiftsThisSession === 1 ? "shift" : "shifts"} this ride
            </span>
          )}
        </div>
      </section>

      {/* Primary Ride Action Row */}
      <footer className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onTogglePause}
            className={`inline-flex min-h-[46px] items-center gap-2 rounded-xl px-4 text-[15px] font-semibold transition ${
              paused
                ? "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                : "border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            }`}
          >
            {paused ? (
              <>
                <Play className="h-4 w-4" />
                Resume Shifting
              </>
            ) : (
              <>
                <Pause className="h-4 w-4" />
                Pause Shifting
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleSwap}
            aria-pressed={activeProfile.swap}
            className={`inline-flex min-h-[46px] items-center gap-2 rounded-xl border px-4 text-[15px] font-medium transition ${
              activeProfile.swap
                ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            }`}
          >
            <ArrowLeftRight className="h-4 w-4" />
            <span>Swap Left / Right</span>
            {activeProfile.swap && (
              <span className="rounded-md bg-[var(--accent)] px-2 py-0.5 text-[13px] font-semibold text-white">
                On
              </span>
            )}
          </button>

          {!isConnected && (
            <button
              type="button"
              onClick={onStartBridge}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              <RefreshCw className="h-4 w-4" />
              Reconnect
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleHud}
          aria-pressed={config.hudEnabled}
          className={`inline-flex min-h-[46px] items-center gap-2 rounded-xl border px-4 text-[15px] font-medium transition ${
            config.hudEnabled
              ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]"
              : "border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          }`}
        >
          <PictureInPicture2 className="h-4 w-4" />
          <span>Mini-HUD</span>
          <span
            className={`inline-block h-2.5 w-2.5 rounded-full ${
              config.hudEnabled
                ? "bg-[var(--accent)]"
                : "bg-[var(--border-strong)]"
            }`}
          />
        </button>
      </footer>
    </div>
  );
});

export default RideView;
