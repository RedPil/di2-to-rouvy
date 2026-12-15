import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Monitor,
  Moon,
  Play,
  Sun,
  Wrench,
  XCircle,
} from "lucide-react";
import type {
  AppConfig,
  CloseBehavior,
  ShiftProfile,
  TestShiftResult,
  ThemePreference,
} from "../types/ipc";
import {
  FALLBACK_SUPPORTED_KEYS,
  cloneConfig,
  formatKeycap,
} from "../lib/helpers";

interface SettingsViewProps {
  config: AppConfig;
  activeProfile: ShiftProfile;
  supportedKeys: string[];
  onSaveConfig: (next: AppConfig) => void;
  onSetHudVisible: (visible: boolean) => void;
  onSetHudClickThrough: (enabled: boolean) => void;
  onUpdateHudAppearance: (scale: number, opacity: number) => void;
  onRunTestShift: () => Promise<TestShiftResult>;
  onOpenSetupGuide: () => void;
  onOpenTroubleshooting: () => void;
}

export default function SettingsView({
  config,
  activeProfile,
  supportedKeys,
  onSaveConfig,
  onSetHudVisible,
  onSetHudClickThrough,
  onUpdateHudAppearance,
  onRunTestShift,
  onOpenSetupGuide,
  onOpenTroubleshooting,
}: SettingsViewProps) {
  const [opacityDraft, setOpacityDraft] = useState<number>(config.hudOpacity);
  const [testCountdown, setTestCountdown] = useState<number | null>(null);
  const [testResult, setTestResult] = useState<TestShiftResult | null>(null);

  const configRef = useRef<AppConfig>(config);
  configRef.current = config;
  const hudScaleRef = useRef<number>(config.hudScale);
  hudScaleRef.current = config.hudScale;

  const opacityTimerRef = useRef<number | null>(null);
  const testIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    setOpacityDraft(config.hudOpacity);
  }, [config.hudOpacity]);

  useEffect(() => {
    return () => {
      if (opacityTimerRef.current !== null) {
        window.clearTimeout(opacityTimerRef.current);
      }
      if (testIntervalRef.current !== null) {
        window.clearInterval(testIntervalRef.current);
      }
    };
  }, []);

  const keyOptions =
    supportedKeys.length > 0 ? supportedKeys : FALLBACK_SUPPORTED_KEYS;

  const updateConfig = (mutator: (draft: AppConfig) => void) => {
    const next = cloneConfig(configRef.current);
    mutator(next);
    configRef.current = next;
    onSaveConfig(next);
  };

  const updateProfileKey = (
    field: "shiftDownKey" | "shiftUpKey",
    val: string
  ) => {
    updateConfig((draft) => {
      const prof = draft.profiles.find((p) => p.id === activeProfile.id);
      if (prof) prof[field] = val;
    });
  };

  const handleThemeChange = (theme: ThemePreference) => {
    updateConfig((draft) => {
      draft.theme = theme;
    });
  };

  const handleOpacityChange = (val: number) => {
    setOpacityDraft(val);
    if (opacityTimerRef.current !== null) {
      window.clearTimeout(opacityTimerRef.current);
    }
    opacityTimerRef.current = window.setTimeout(() => {
      onUpdateHudAppearance(hudScaleRef.current, val);
    }, 180);
  };

  const handleRunTestShift = async () => {
    if (testCountdown !== null) return;
    setTestResult(null);
    setTestCountdown(3);

    testIntervalRef.current = window.setInterval(() => {
      setTestCountdown((c) => (c !== null && c > 1 ? c - 1 : c));
    }, 1000);

    try {
      const res = await onRunTestShift();
      setTestResult(res);
    } catch (err) {
      setTestResult({
        success: false,
        targetWindowTitle: null,
        targetProcessName: null,
        uipiBlocked: false,
        message: err instanceof Error ? err.message : "Test shift failed.",
      });
    } finally {
      if (testIntervalRef.current !== null) {
        window.clearInterval(testIntervalRef.current);
        testIntervalRef.current = null;
      }
      setTestCountdown(null);
    }
  };

  const themeOptions: Array<{
    value: ThemePreference;
    label: string;
    icon: typeof Monitor;
  }> = [
    { value: "system", label: "System", icon: Monitor },
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
  ];

  return (
    <div className="h-full overflow-y-auto px-7 py-6">
      <div className="mx-auto max-w-2xl space-y-7">
        <header>
          <h1 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
            Settings
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Appearance, shifting preferences, Mini-HUD, and desktop behavior.
          </p>
        </header>

        {/* Appearance */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Appearance
          </h2>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Theme
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Match Windows or pick Light or Dark mode.
                </p>
              </div>
              <div
                role="radiogroup"
                aria-label="Theme preference"
                className="inline-flex rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1"
              >
                {themeOptions.map((opt) => {
                  const Icon = opt.icon;
                  const active = config.theme === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => handleThemeChange(opt.value)}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3.5 text-sm font-medium transition ${
                        active
                          ? "bg-[var(--bg-card)] font-semibold text-[var(--accent)] shadow-xs"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Shifting & Keyboard */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Shifting &amp; Keyboard
          </h2>
          <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-5">
            {/* Focus Guard */}
            <label className="flex cursor-pointer items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  ROUVY Focus Guard
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Only send shift keys when ROUVY is the active window.
                </p>
              </div>
              <input
                type="checkbox"
                checked={config.rouvyFocusGuard}
                onChange={(e) =>
                  updateConfig((d) => {
                    d.rouvyFocusGuard = e.target.checked;
                  })
                }
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>

            {/* Primary Shift Keys */}
            <div className="py-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    Primary Shift Keys ({activeProfile.name})
                  </p>
                  <p className="mt-0.5 max-w-[44ch] text-[13px] text-[var(--text-muted)]">
                    ROUVY uses comma and period by default. On non-US or AZERTY
                    keyboards, match the keys bound in ROUVY settings or try
                    Scancode mode under Troubleshooting.
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex flex-col gap-1 text-[13px] font-medium text-[var(--text-secondary)]">
                    Shift Down
                    <select
                      value={activeProfile.shiftDownKey}
                      onChange={(e) =>
                        updateProfileKey("shiftDownKey", e.target.value)
                      }
                      className="min-h-[40px] min-w-[92px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 font-mono text-sm font-semibold text-[var(--text-primary)]"
                    >
                      {keyOptions.map((k) => (
                        <option key={k} value={k}>
                          {formatKeycap(k)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-[13px] font-medium text-[var(--text-secondary)]">
                    Shift Up
                    <select
                      value={activeProfile.shiftUpKey}
                      onChange={(e) =>
                        updateProfileKey("shiftUpKey", e.target.value)
                      }
                      className="min-h-[40px] min-w-[92px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 font-mono text-sm font-semibold text-[var(--text-primary)]"
                    >
                      {keyOptions.map((k) => (
                        <option key={k} value={k}>
                          {formatKeycap(k)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            </div>

            {/* 3s Test Shift */}
            <div className="py-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    Test Shift in ROUVY
                  </p>
                  <p className="text-[13px] text-[var(--text-muted)]">
                    Starts a 3-second countdown so you can click into ROUVY and
                    verify shifting works.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRunTestShift()}
                  disabled={testCountdown !== null}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--border-subtle)] disabled:opacity-60"
                >
                  <Play className="h-4 w-4 text-[var(--accent)]" />
                  {testCountdown !== null
                    ? `Click ROUVY (${testCountdown}s)...`
                    : "Test Shift (3s)"}
                </button>
              </div>
              {testResult && (
                <div
                  className={`mt-3 flex items-center gap-2 rounded-lg px-3.5 py-2.5 text-sm ${
                    testResult.success
                      ? "bg-[var(--status-connected-bg)] text-[var(--status-connected-text)]"
                      : "bg-[var(--status-error-bg)] text-[var(--status-error-text)]"
                  }`}
                >
                  {testResult.success ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-connected)]" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0 text-[var(--status-error)]" />
                  )}
                  <span>{testResult.message}</span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Mini-HUD & Desktop */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Mini-HUD &amp; Desktop
          </h2>
          <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-5">
            <label className="flex cursor-pointer items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Show floating Mini-HUD
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Small always-on-top pill showing live shifts over ROUVY.
                </p>
              </div>
              <input
                type="checkbox"
                checked={config.hudEnabled}
                onChange={(e) => onSetHudVisible(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Mini-HUD size
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Larger scale improves readability across the room.
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1">
                {[1.0, 1.25, 1.5].map((sc) => {
                  const active = Math.abs(config.hudScale - sc) < 0.05;
                  return (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => onUpdateHudAppearance(sc, opacityDraft)}
                      className={`min-h-[34px] rounded-md px-3 text-sm font-medium transition ${
                        active
                          ? "bg-[var(--bg-card)] font-semibold text-[var(--accent)] shadow-xs"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {sc}x
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Mini-HUD opacity
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Current opacity: {Math.round(opacityDraft * 100)}%
                </p>
              </div>
              <input
                type="range"
                min={0.5}
                max={1.0}
                step={0.05}
                value={opacityDraft}
                onChange={(e) => handleOpacityChange(Number(e.target.value))}
                aria-label="Mini-HUD opacity"
                className="w-44 accent-[var(--accent)]"
              />
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Lock Mini-HUD clicks (click-through)
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Mouse clicks pass through the pill into ROUVY. Unlock anytime
                  here or from the Windows system tray.
                </p>
              </div>
              <input
                type="checkbox"
                checked={config.hudClickThrough}
                onChange={(e) => onSetHudClickThrough(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Start with Windows
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Launch Di2 to ROUVY automatically when you sign in.
                </p>
              </div>
              <input
                type="checkbox"
                checked={config.launchAtStartup}
                onChange={(e) =>
                  updateConfig((d) => {
                    d.launchAtStartup = e.target.checked;
                  })
                }
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  When closing the window
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Choose whether closing the window asks, minimizes to the
                  system tray, or quits the app.
                </p>
              </div>
              <select
                aria-label="When closing the window"
                value={config.closeBehavior}
                onChange={(e) =>
                  updateConfig((d) => {
                    d.closeBehavior = e.target.value as CloseBehavior;
                  })
                }
                className="min-h-[40px] min-w-[200px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-sm font-medium text-[var(--text-primary)]"
              >
                <option value="ask">Ask every time (Default)</option>
                <option value="minimizeToTray">Minimize to system tray</option>
                <option value="quit">Quit app</option>
              </select>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Start minimized to tray
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Open quietly in the notification area instead of showing the
                  window.
                </p>
              </div>
              <input
                type="checkbox"
                checked={config.startMinimizedToTray}
                onChange={(e) =>
                  updateConfig((d) => {
                    d.startMinimizedToTray = e.target.checked;
                  })
                }
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Auto-disconnect Di2 when idle
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Disconnect and stop polling when ROUVY is closed and no shifts
                  occur, so your Di2 can sleep.
                </p>
              </div>
              <select
                aria-label="Auto-disconnect Di2 when idle"
                value={config.idleDisconnectMins}
                onChange={(e) =>
                  updateConfig((d) => {
                    d.idleDisconnectMins = Number(e.target.value);
                  })
                }
                className="min-h-[40px] min-w-[156px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-sm font-medium text-[var(--text-primary)]"
              >
                <option value={0}>Off</option>
                <option value={5}>5 min</option>
                <option value={10}>10 min (Default)</option>
                <option value={15}>15 min</option>
                <option value={30}>30 min</option>
                {![0, 5, 10, 15, 30].includes(config.idleDisconnectMins) && (
                  <option value={config.idleDisconnectMins}>
                    {config.idleDisconnectMins} min
                  </option>
                )}
              </select>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-4 py-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Outdoor paddle restore reminder
                </p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Remind me to restore physical derailleur shifting when quitting
                  after Indoor Paddles mode.
                </p>
              </div>
              <input
                type="checkbox"
                checked={config.outdoorRestoreReminder}
                onChange={(e) =>
                  updateConfig((d) => {
                    d.outdoorRestoreReminder = e.target.checked;
                  })
                }
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>
          </div>
        </section>

        {/* Setup & Troubleshooting */}
        <section className="space-y-3 pb-4">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Setup &amp; Support
          </h2>
          <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
            <button
              type="button"
              onClick={onOpenSetupGuide}
              className="flex min-h-[60px] w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition hover:bg-[var(--bg-elevated)]"
            >
              <div className="flex items-center gap-3.5">
                <BookOpen className="h-5 w-5 text-[var(--accent)]" />
                <div>
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    Open Setup Guide
                  </p>
                  <p className="text-[13px] text-[var(--text-muted)]">
                    Walk through pairing Di2, detecting buttons, and testing
                    ROUVY.
                  </p>
                </div>
              </div>
              <ChevronRight className="h-5 w-5 text-[var(--text-muted)]" />
            </button>

            <button
              type="button"
              onClick={onOpenTroubleshooting}
              className="flex min-h-[60px] w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition hover:bg-[var(--bg-elevated)]"
            >
              <div className="flex items-center gap-3.5">
                <Wrench className="h-5 w-5 text-[var(--text-secondary)]" />
                <div>
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    Troubleshooting &amp; Logs
                  </p>
                  <p className="text-[13px] text-[var(--text-muted)]">
                    Bluetooth scanner, GATT inspector, key timing, packet log,
                    and reset defaults.
                  </p>
                </div>
              </div>
              <ChevronRight className="h-5 w-5 text-[var(--text-muted)]" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
