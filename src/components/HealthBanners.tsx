import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bluetooth,
  ChevronDown,
  ChevronUp,
  Info,
  Play,
  Search,
  ShieldAlert,
  Wrench,
  X,
} from "lucide-react";
import type { AppConfig, BridgeState, ShiftProfile } from "../types/ipc";
import { profileUsesMainPaddles } from "../lib/helpers";

interface HealthBannersProps {
  bridgeState: BridgeState;
  config: AppConfig;
  activeProfile: ShiftProfile;
  outdoorBannerDismissed: boolean;
  onDismissOutdoorBanner: () => void;
  onRelaunchAsAdmin: () => void;
  onOpenBluetoothSettings: () => void;
  onOpenTroubleshooting: () => void;
  onToggleFocusGuard: (enabled: boolean) => void;
  onSwitchToHoodButtons: () => void;
  onClearEchoOnlyMode: () => void;
}

/**
 * Renders AT MOST ONE highest-priority plain-English banner when rider action
 * is genuinely needed. Never stacks multiple noisy alert bars on the Ride view.
 */
export default function HealthBanners({
  bridgeState,
  config,
  activeProfile,
  outdoorBannerDismissed,
  onDismissOutdoorBanner,
  onRelaunchAsAdmin,
  onOpenBluetoothSettings,
  onOpenTroubleshooting,
  onToggleFocusGuard,
  onSwitchToHoodButtons,
  onClearEchoOnlyMode,
}: HealthBannersProps) {
  const [showRunNormalGuide, setShowRunNormalGuide] = useState(false);

  const { status, paused, echoOnlyMode, connection, targetHealth } = bridgeState;

  useEffect(() => {
    if (!targetHealth.uipiMismatch && showRunNormalGuide) {
      setShowRunNormalGuide(false);
    }
  }, [targetHealth.uipiMismatch, showRunNormalGuide]);

  const isStaleBond =
    connection.pairingState === "staleBond" ||
    (status === "connected" && !connection.characteristicUuid) ||
    Boolean(connection.lastError?.toLowerCase().includes("2ac2"));

  const isSearchingOrAsleep =
    status === "scanning" ||
    status === "connecting" ||
    status === "reconnecting" ||
    (status === "idle" && !connection.address) ||
    (status === "error" && !isStaleBond);

  const isRouvyUnfocused =
    status === "connected" &&
    !paused &&
    !echoOnlyMode &&
    !targetHealth.uipiMismatch &&
    !targetHealth.rouvyFocused;

  const showOutdoorBanner =
    profileUsesMainPaddles(activeProfile) && !outdoorBannerDismissed;

  // Priority 1: ROUVY running as Administrator
  if (targetHealth.uipiMismatch) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-[var(--status-error-border)] bg-[var(--status-error-bg)] px-4 py-3.5 text-sm text-[var(--status-error-text)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-error)]" />
            <div>
              <p className="font-semibold text-[var(--text-primary)]">
                ROUVY is running as Administrator
              </p>
              <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
                Windows blocks shifting until both apps match permission level.
                Relaunch as Administrator or start ROUVY normally.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRelaunchAsAdmin}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--status-error)] px-3.5 text-sm font-semibold text-white hover:opacity-95"
            >
              Relaunch as Admin
            </button>
            <button
              type="button"
              onClick={() => setShowRunNormalGuide((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--status-error-border)] bg-[var(--bg-card)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              Run ROUVY Normally
              {showRunNormalGuide ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {showRunNormalGuide && (
          <ol className="mt-3 list-decimal space-y-1 border-t border-[var(--status-error-border)] pt-3 pl-5 text-sm text-[var(--text-secondary)]">
            <li>Close ROUVY completely.</li>
            <li>
              Right-click your ROUVY shortcut, open{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                Properties
              </strong>
              , and open the{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                Compatibility
              </strong>{" "}
              tab.
            </li>
            <li>
              Uncheck &ldquo;Run this program as an administrator&rdquo; and
              click OK, then open ROUVY normally.
            </li>
          </ol>
        )}
      </div>
    );
  }

  // Priority 2: Echo-only test mode active (never silently eat shifts!)
  if (echoOnlyMode) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3.5 text-sm"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-warning)]" />
          <div>
            <p className="font-semibold text-[var(--text-primary)]">
              Button Test Mode is active — shifts are not being sent to ROUVY
            </p>
            <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
              Button presses are being captured locally for setup or binding.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClearEchoOnlyMode}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
        >
          <Play className="h-4 w-4" />
          Resume Shifting
        </button>
      </div>
    );
  }

  // Priority 3: Stale Bluetooth pairing
  if (isStaleBond) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3.5 text-sm"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-warning)]" />
          <div>
            <p className="font-semibold text-[var(--text-primary)]">
              Di2 Bluetooth pairing needs a refresh
            </p>
            <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
              Remove your Di2 bike in Windows Bluetooth Settings, close Shimano
              E-Tube on your phone, and pair again with PIN{" "}
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                000000
              </span>
              .
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenBluetoothSettings}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--accent)] px-3.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            <Bluetooth className="h-4 w-4" />
            Bluetooth Settings
          </button>
          <button
            type="button"
            onClick={onOpenTroubleshooting}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
          >
            <Wrench className="h-4 w-4" />
            Troubleshoot
          </button>
        </div>
      </div>
    );
  }

  // Priority 4: Di2 asleep or searching
  if (isSearchingOrAsleep) {
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3.5 text-sm"
      >
        <div className="flex items-start gap-3">
          <Search className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-warning)]" />
          <div>
            <p className="font-semibold text-[var(--text-primary)]">
              {status === "error"
                ? "Di2 connection interrupted"
                : "Waiting for your Di2 bike to wake up"}
            </p>
            <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
              Press any shift lever on your bike to wake Di2, and make sure
              Shimano E-Tube is closed on your phone.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenTroubleshooting}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
          >
            <Search className="h-4 w-4" />
            Scan for Bike
          </button>
          <button
            type="button"
            onClick={onOpenBluetoothSettings}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
          >
            <Bluetooth className="h-4 w-4" />
            Bluetooth Settings
          </button>
        </div>
      </div>
    );
  }

  // Priority 5: ROUVY not focused
  if (isRouvyUnfocused) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 text-sm text-[var(--text-secondary)]">
        <div className="flex items-center gap-2.5">
          <Info className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <span>
            {config.rouvyFocusGuard ? (
              <>
                <strong className="font-semibold text-[var(--text-primary)]">
                  Switch to ROUVY to shift.
                </strong>{" "}
                Focus Guard is protecting other apps from accidental keystrokes.
              </>
            ) : (
              <>
                <strong className="font-semibold text-[var(--text-primary)]">
                  ROUVY Focus Guard is off.
                </strong>{" "}
                Shifter clicks will send keys to whichever window is active.
              </>
            )}
          </span>
        </div>
        {!config.rouvyFocusGuard && (
          <button
            type="button"
            onClick={() => onToggleFocusGuard(true)}
            className="min-h-[40px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--border-subtle)]"
          >
            Turn Focus Guard On
          </button>
        )}
      </div>
    );
  }

  // Priority 6: Outdoor safety reminder when using Main Paddles Indoor profile
  if (showOutdoorBanner) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-sm"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <AlertTriangle className="h-5 w-5 shrink-0 text-[var(--status-warning)]" />
          <p className="text-sm text-[var(--text-secondary)]">
            <strong className="font-semibold text-[var(--text-primary)]">
              Indoor Paddles mode active:
            </strong>{" "}
            Restore derailleur shifting in Shimano E-Tube before riding outdoors.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {activeProfile.id !== "hood-buttons" && (
            <button
              type="button"
              onClick={onSwitchToHoodButtons}
              className="min-h-[40px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              Switch to Hood Buttons
            </button>
          )}
          <button
            type="button"
            onClick={onDismissOutdoorBanner}
            aria-label="Dismiss reminder"
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-2.5 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)]"
          >
            Dismiss
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return null;
}
