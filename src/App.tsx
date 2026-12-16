import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  Bike,
  BookOpen,
  RefreshCw,
  Settings,
  Sliders,
  X,
} from "lucide-react";
import {
  EVENTS,
  type AppConfig,
  type BridgeState,
  type CloseBehavior,
  type RawPacketPayload,
} from "./types/ipc";
import * as tauri from "./lib/tauri";
import {
  FALLBACK_SUPPORTED_KEYS,
  cloneConfig,
  getActiveProfile,
} from "./lib/helpers";
import { applyCachedTheme, applyTheme } from "./lib/theme";
import MiniHud from "./components/MiniHud";
import RideView, { type SequencedShiftEvent } from "./components/RideView";
import HandlebarMapper, {
  type SequencedButtonEvent,
} from "./components/HandlebarMapper";
import SettingsView from "./components/SettingsView";
import TroubleshootingView, {
  type TroubleshootingSubTab,
} from "./components/TroubleshootingView";
import OnboardingWizard from "./components/OnboardingWizard";
import {
  OutdoorExitModal,
  OutdoorSafetyInfoModal,
} from "./components/OutdoorModals";
import { CloseBehaviorModal } from "./components/CloseBehaviorModal";

type NavTab = "ride" | "buttons" | "settings";

function getInitialPreviewTab(): NavTab {
  if (tauri.isTauriRuntime() || typeof window === "undefined") return "ride";
  try {
    const view = new URLSearchParams(window.location.search).get("view");
    if (view === "buttons" || view === "settings" || view === "ride") {
      return view;
    }
  } catch {
    // Ignore invalid query string
  }
  return "ride";
}

export default function App() {
  const isHudRoute =
    typeof window !== "undefined" &&
    window.location.hash.startsWith("#/hud");

  if (isHudRoute) {
    return <MiniHud />;
  }

  return <MainApp />;
}

function MainApp() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [bridgeState, setBridgeState] = useState<BridgeState | null>(null);
  const [supportedKeys, setSupportedKeys] = useState<string[]>(
    FALLBACK_SUPPORTED_KEYS
  );
  const [startupError, setStartupError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>(getInitialPreviewTab);
  const [troubleshootingOpen, setTroubleshootingOpen] = useState(false);
  const [troubleshootingSubTab, setTroubleshootingSubTab] =
    useState<TroubleshootingSubTab>("ble");
  const [showWizard, setShowWizard] = useState<boolean>(false);

  const [outdoorBannerDismissed, setOutdoorBannerDismissed] = useState(false);
  const [outdoorInfoOpen, setOutdoorInfoOpen] = useState(false);
  const [outdoorExitOpen, setOutdoorExitOpen] = useState(false);
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [closePromptNeedsOutdoorExit, setClosePromptNeedsOutdoorExit] =
    useState(false);

  const [latestButton, setLatestButton] =
    useState<SequencedButtonEvent | null>(null);
  const [latestShift, setLatestShift] = useState<SequencedShiftEvent | null>(
    null
  );
  const [rawPackets, setRawPackets] = useState<RawPacketPayload[]>([]);
  const [packetsPaused, setPacketsPaused] = useState(false);

  const configRef = useRef<AppConfig | null>(null);
  const packetsPausedRef = useRef<boolean>(false);
  const troubleshootingOpenRef = useRef<boolean>(false);
  const outdoorExitOpenRef = useRef<boolean>(false);
  const closeActionInFlightRef = useRef<boolean>(false);
  const canRenderMainViewRef = useRef<boolean>(false);
  const buttonSeqRef = useRef<number>(0);
  const shiftSeqRef = useRef<number>(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    packetsPausedRef.current = packetsPaused;
  }, [packetsPaused]);

  useEffect(() => {
    troubleshootingOpenRef.current = troubleshootingOpen;
  }, [troubleshootingOpen]);

  const updateOutdoorExitOpen = useCallback((open: boolean) => {
    outdoorExitOpenRef.current = open;
    setOutdoorExitOpen(open);
  }, []);

  // Apply Light / Dark / System theme synchronously before paint whenever config.theme changes
  const themePref = config?.theme;
  useLayoutEffect(() => {
    if (!themePref) return applyCachedTheme();
    return applyTheme(themePref);
  }, [themePref]);

  // Hydrate initial config + bridge state (callable on Retry)
  const loadInitialState = useCallback(async (isCancelled?: () => boolean) => {
    setStartupError(null);
    try {
      const [cfg, state, keys] = await Promise.all([
        tauri.getConfig(),
        tauri.getBridgeState(),
        tauri.getSupportedKeys().catch(() => FALLBACK_SUPPORTED_KEYS),
      ]);
      if (isCancelled?.()) return;
      setConfig(cfg);
      setBridgeState(state);
      setSupportedKeys(keys);
      setShowWizard(!cfg.onboardingCompleted);
    } catch (err) {
      if (isCancelled?.()) return;
      setStartupError(
        err instanceof Error
          ? err.message
          : "Could not connect to the Di2 to ROUVY backend."
      );
    }
  }, []);

  // StrictMode-safe async subscription & initial hydration
  useEffect(() => {
    let cancelled = false;
    let unlistenFns: Array<() => void> = [];

    const setup = async () => {
      const results = await Promise.allSettled([
        tauri.listenEvent(EVENTS.BRIDGE_STATE_CHANGED, (st) => {
          setBridgeState(st);
        }),
        tauri.listenEvent(EVENTS.CONFIG_CHANGED, (cfg) => {
          setConfig(cfg);
        }),
        tauri.listenEvent(EVENTS.BUTTON_EVENT, (ev) => {
          buttonSeqRef.current += 1;
          setLatestButton({ seq: buttonSeqRef.current, event: ev });
        }),
        tauri.listenEvent(EVENTS.SHIFT_EVENT, (ev) => {
          shiftSeqRef.current += 1;
          setLatestShift({ seq: shiftSeqRef.current, event: ev });
        }),
        tauri.listenEvent(EVENTS.RAW_PACKET, (pkt) => {
          if (packetsPausedRef.current) return;
          // Only trigger React state updates when packet logging or Troubleshooting is active
          if (
            !configRef.current?.debugPacketStream &&
            !troubleshootingOpenRef.current
          ) {
            return;
          }
          setRawPackets((prev) => [pkt, ...prev].slice(0, 250));
        }),
        tauri.listenEvent(EVENTS.CHANNEL_SNAPSHOT, (snap) => {
          setBridgeState((prev) =>
            prev ? { ...prev, channelSnapshot: snap } : prev
          );
        }),
        tauri.listenEvent(EVENTS.TARGET_HEALTH_CHANGED, (health) => {
          setBridgeState((prev) =>
            prev ? { ...prev, targetHealth: health } : prev
          );
        }),
        tauri.listenEvent(EVENTS.HUD_SETTINGS_CHANGED, (hud) => {
          setConfig((prev) =>
            prev
              ? {
                  ...prev,
                  hudEnabled: hud.visible,
                  hudScale: hud.scale,
                  hudOpacity: hud.opacity,
                  hudClickThrough: hud.clickThrough,
                }
              : prev
          );
        }),
        tauri.listenEvent(EVENTS.CONFIRM_EXIT_OUTDOOR, () => {
          setClosePromptOpen(false);
          setOutdoorInfoOpen(false);
          if (!canRenderMainViewRef.current) return;
          setShowWizard(false);
          updateOutdoorExitOpen(true);
        }),
        tauri.listenEvent(EVENTS.CONFIRM_CLOSE_BEHAVIOR, (payload) => {
          if (outdoorExitOpenRef.current || closeActionInFlightRef.current) {
            return;
          }
          setOutdoorInfoOpen(false);
          setClosePromptNeedsOutdoorExit(
            Boolean(payload?.shouldPromptOutdoorExit)
          );
          setClosePromptOpen(true);
        }),
      ]);

      const resolved: Array<() => void> = [];
      for (const r of results) {
        if (r.status === "fulfilled") {
          resolved.push(r.value);
        }
      }

      if (cancelled) {
        for (const fn of resolved) fn();
        return;
      }
      unlistenFns = resolved;

      await loadInitialState(() => cancelled);
    };

    void setup();

    return () => {
      cancelled = true;
      for (const fn of unlistenFns) fn();
    };
  }, [loadInitialState, updateOutdoorExitOpen]);

  const activeProfile = useMemo(() => {
    if (!config) return null;
    return getActiveProfile(config);
  }, [config]);

  const canRenderMainView = Boolean(
    !startupError && config && bridgeState && activeProfile
  );
  canRenderMainViewRef.current = canRenderMainView;

  // Serialized config save queue so rapid concurrent edits never overwrite each other
  const handleSaveConfig = useCallback((next: AppConfig): Promise<void> => {
    const previous = configRef.current;
    setConfig(next);
    configRef.current = next;

    const task = saveQueueRef.current.then(async () => {
      try {
        const saved = await tauri.saveConfig(next);
        setConfig(saved);
        configRef.current = saved;
      } catch (err) {
        if (previous) {
          setConfig(previous);
          configRef.current = previous;
        }
        setActionError(
          err instanceof Error ? err.message : "Could not save settings."
        );
      }
    });

    saveQueueRef.current = task.catch(() => {});
    return task;
  }, []);

  // Automatically clear echoOnlyMode on tab change so it can never get stuck
  const handleSwitchTab = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    if (tab !== "settings") {
      setTroubleshootingOpen(false);
    }
    void tauri.setEchoOnlyMode(false).catch(() => {});
  }, []);

  const handleOpenTroubleshooting = useCallback(
    (subTab: TroubleshootingSubTab = "ble") => {
      setActiveTab("settings");
      setTroubleshootingSubTab(subTab);
      setTroubleshootingOpen(true);
      void tauri.setEchoOnlyMode(false).catch(() => {});
    },
    []
  );

  const handleSelectProfile = useCallback(async (profileId: string) => {
    setOutdoorBannerDismissed(false);
    try {
      const updated = await tauri.setActiveProfile(profileId);
      setConfig(updated);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not switch profile."
      );
    }
  }, []);

  const handleTogglePause = useCallback(async () => {
    if (!bridgeState) return;
    try {
      const updated = await tauri.setPaused(!bridgeState.paused);
      setBridgeState(updated);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not update pause state."
      );
    }
  }, [bridgeState]);

  const handleToggleSwap = useCallback(async () => {
    try {
      const updated = await tauri.toggleSwap();
      setConfig(updated);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not swap shift direction."
      );
    }
  }, []);

  const handleToggleFocusGuard = useCallback(
    (enabled: boolean) => {
      const current = configRef.current;
      if (!current) return;
      const next = cloneConfig(current);
      next.rouvyFocusGuard = enabled;
      void handleSaveConfig(next);
    },
    [handleSaveConfig]
  );

  const handleToggleHud = useCallback(async () => {
    const current = configRef.current;
    if (!current) return;
    const targetVisible = !current.hudEnabled;
    try {
      await tauri.setHudVisible(targetVisible);
      setConfig((prev) => {
        if (!prev) return prev;
        const updated = { ...prev, hudEnabled: targetVisible };
        configRef.current = updated;
        return updated;
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not toggle Mini-HUD."
      );
    }
  }, []);

  const handleSetHudVisible = useCallback(async (visible: boolean) => {
    try {
      await tauri.setHudVisible(visible);
      setConfig((prev) => {
        if (!prev) return prev;
        const updated = { ...prev, hudEnabled: visible };
        configRef.current = updated;
        return updated;
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not update Mini-HUD."
      );
    }
  }, []);

  const handleSetHudClickThrough = useCallback(async (enabled: boolean) => {
    try {
      await tauri.setHudClickThrough(enabled);
      setConfig((prev) => {
        if (!prev) return prev;
        const updated = { ...prev, hudClickThrough: enabled };
        configRef.current = updated;
        return updated;
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not update HUD lock."
      );
    }
  }, []);

  const handleUpdateHudAppearance = useCallback(
    async (scale: number, opacity: number) => {
      try {
        await tauri.updateHudAppearance(scale, opacity);
        setConfig((prev) => {
          if (!prev) return prev;
          const updated = { ...prev, hudScale: scale, hudOpacity: opacity };
          configRef.current = updated;
          return updated;
        });
      } catch (err) {
        setActionError(
          err instanceof Error
            ? err.message
            : "Could not update Mini-HUD appearance."
        );
      }
    },
    []
  );

  const handleCompleteOnboarding = useCallback(async () => {
    const current = configRef.current;
    if (current) {
      const next = cloneConfig(current);
      next.onboardingCompleted = true;
      await handleSaveConfig(next);
    }
    setShowWizard(false);
  }, [handleSaveConfig]);

  const handleResetDefaults = useCallback(async () => {
    try {
      const fresh = await tauri.resetConfigDefaults();
      setConfig(fresh);
      configRef.current = fresh;
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not reset defaults."
      );
    }
  }, []);

  const handleRelaunchAsAdmin = useCallback(async () => {
    try {
      await tauri.relaunchAsAdmin();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Administrator relaunch was cancelled or failed."
      );
    }
  }, []);

  const handleClearEchoOnlyMode = useCallback(async () => {
    try {
      const updated = await tauri.setEchoOnlyMode(false);
      setBridgeState(updated);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not exit test mode."
      );
    }
  }, []);

  const rememberCloseBehavior = useCallback(
    async (behavior: CloseBehavior) => {
      if (!configRef.current) return;
      const next = cloneConfig(configRef.current);
      next.closeBehavior = behavior;
      await handleSaveConfig(next);
    },
    [handleSaveConfig]
  );

  const flushAndQuit = useCallback(async () => {
    // Ensure any pending config changes (e.g. closeBehavior or outdoor reminder) are persisted before exiting
    await saveQueueRef.current;
    try {
      await tauri.quitApp();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not quit cleanly."
      );
    }
  }, []);

  const handleConfirmQuit = useCallback(async () => {
    updateOutdoorExitOpen(false);
    await flushAndQuit();
  }, [flushAndQuit, updateOutdoorExitOpen]);

  const handleClosePromptMinimize = useCallback(
    async (remember: boolean) => {
      if (closeActionInFlightRef.current) return;
      closeActionInFlightRef.current = true;
      setClosePromptOpen(false);
      try {
        if (remember) {
          await rememberCloseBehavior("minimizeToTray");
        }
        await tauri.hideMainWindowToTray();
      } catch (err) {
        setActionError(
          err instanceof Error
            ? err.message
            : "Could not minimize window to tray."
        );
      } finally {
        closeActionInFlightRef.current = false;
      }
    },
    [rememberCloseBehavior]
  );

  const handleClosePromptQuit = useCallback(
    async (remember: boolean) => {
      if (closeActionInFlightRef.current) return;
      closeActionInFlightRef.current = true;
      setClosePromptOpen(false);
      try {
        if (remember) {
          await rememberCloseBehavior("quit");
        }
        if (
          canRenderMainView &&
          closePromptNeedsOutdoorExit &&
          (configRef.current?.outdoorRestoreReminder ?? true)
        ) {
          setClosePromptOpen(false);
          setOutdoorInfoOpen(false);
          setShowWizard(false);
          updateOutdoorExitOpen(true);
          return;
        }
        await flushAndQuit();
      } finally {
        closeActionInFlightRef.current = false;
      }
    },
    [
      canRenderMainView,
      closePromptNeedsOutdoorExit,
      flushAndQuit,
      rememberCloseBehavior,
      updateOutdoorExitOpen,
    ]
  );

  const handleClosePromptCancel = useCallback(() => {
    setClosePromptOpen(false);
  }, []);

  let content: ReactNode;

  // Startup Error Recovery View (never locked on "Loading...")
  if (startupError) {
    content = (
      <main className="flex h-full items-center justify-center bg-[var(--bg-canvas)] p-6">
        <div className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-[var(--status-error)]" />
            <div>
              <h1 className="text-lg font-semibold text-[var(--text-primary)]">
                Could not start Di2 to ROUVY
              </h1>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                {startupError}
              </p>
            </div>
          </div>
          <div className="mt-5 flex justify-end">
            <button
              type="button"
              onClick={() => void loadInitialState()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
          </div>
        </div>
      </main>
    );
  } else if (!config || !bridgeState || !activeProfile) {
    content = (
      <main className="flex h-full items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        Starting Di2 to ROUVY...
      </main>
    );
  } else if (showWizard) {
    content = (
      <OnboardingWizard
        config={config}
        bridgeState={bridgeState}
        activeProfile={activeProfile}
        latestButton={latestButton}
        latestShift={latestShift}
        onSaveConfig={(next) => void handleSaveConfig(next)}
        onSelectProfile={(id) => void handleSelectProfile(id)}
        onComplete={handleCompleteOnboarding}
        onSkip={handleCompleteOnboarding}
      />
    );
  } else {
    const navItems: Array<{
      id: NavTab;
      label: string;
      icon: typeof Bike;
    }> = [
      { id: "ride", label: "Ride", icon: Bike },
      { id: "buttons", label: "Buttons", icon: Sliders },
      { id: "settings", label: "Settings", icon: Settings },
    ];

    const isConnected = bridgeState.status === "connected";

    content = (
      <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {/* Slim Native Left Navigation Sidebar (196px) */}
        <aside className="flex w-[196px] shrink-0 flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-4">
          <div>
            {/* App Brand */}
            <div className="flex items-center gap-2.5 px-2.5 pb-5">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  isConnected && !bridgeState.paused
                    ? "bg-[var(--status-connected)]"
                    : bridgeState.status === "error"
                      ? "bg-[var(--status-error)]"
                      : "bg-[var(--status-warning)]"
                }`}
              />
              <span className="truncate text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                Di2 to ROUVY
              </span>
            </div>

            {/* 3 Primary Views */}
            <nav aria-label="Main navigation" className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSwitchTab(item.id)}
                    aria-current={active ? "page" : undefined}
                    className={`relative flex min-h-[42px] w-full items-center gap-3 rounded-lg px-3 text-[15px] font-medium transition ${
                      active
                        ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-[var(--accent)]"
                      />
                    )}
                    <Icon className="h-[18px] w-[18px] shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Quiet Sidebar Footer */}
          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            {bridgeState.echoOnlyMode && (
              <button
                type="button"
                onClick={() => void handleClearEchoOnlyMode()}
                className="flex min-h-[36px] w-full items-center justify-center rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-2.5 text-[13px] font-semibold text-[var(--status-warning-text)]"
              >
                Exit Test Mode
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowWizard(true)}
              className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 text-sm font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <BookOpen className="h-4 w-4 shrink-0" />
              <span>Setup Guide</span>
            </button>
          </div>
        </aside>

        {/* Active Workspace View */}
        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          {actionError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 border-b border-[var(--status-error-border)] bg-[var(--status-error-bg)] px-5 py-2.5 text-sm text-[var(--status-error-text)]"
            >
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                aria-label="Dismiss error"
                className="rounded-md p-1 hover:bg-[var(--bg-card)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-hidden">
            {activeTab === "ride" && (
              <RideView
                config={config}
                activeProfile={activeProfile}
                bridgeState={bridgeState}
                latestShift={latestShift}
                outdoorBannerDismissed={outdoorBannerDismissed}
                onDismissOutdoorBanner={() => setOutdoorBannerDismissed(true)}
                onOpenOutdoorInfo={() => setOutdoorInfoOpen(true)}
                onTogglePause={() => void handleTogglePause()}
                onToggleSwap={() => void handleToggleSwap()}
                onToggleHud={() => void handleToggleHud()}
                onStartBridge={() => void tauri.startBridge().catch(() => {})}
                onRelaunchAsAdmin={() => void handleRelaunchAsAdmin()}
                onOpenBluetoothSettings={() =>
                  void tauri.openBluetoothSettings().catch(() => {})
                }
                onOpenTroubleshooting={() => handleOpenTroubleshooting("ble")}
                onToggleFocusGuard={handleToggleFocusGuard}
                onSwitchToHoodButtons={() =>
                  void handleSelectProfile("hood-buttons")
                }
                onClearEchoOnlyMode={() => void handleClearEchoOnlyMode()}
              />
            )}

            {activeTab === "buttons" && (
              <HandlebarMapper
                config={config}
                activeProfile={activeProfile}
                channelSnapshot={bridgeState.channelSnapshot}
                latestButton={latestButton}
                supportedKeys={supportedKeys}
                onSelectProfile={(id) => void handleSelectProfile(id)}
                onSaveConfig={(next) => void handleSaveConfig(next)}
                onSetEchoOnlyMode={(en) =>
                  void tauri.setEchoOnlyMode(en).catch(() => {})
                }
              />
            )}

            {activeTab === "settings" && !troubleshootingOpen && (
              <SettingsView
                config={config}
                activeProfile={activeProfile}
                supportedKeys={supportedKeys}
                onSaveConfig={(next) => void handleSaveConfig(next)}
                onSetHudVisible={(v) => void handleSetHudVisible(v)}
                onSetHudClickThrough={(en) => void handleSetHudClickThrough(en)}
                onUpdateHudAppearance={(sc, op) =>
                  void handleUpdateHudAppearance(sc, op)
                }
                onRunTestShift={() => tauri.runTestShift(3, false)}
                onOpenSetupGuide={() => setShowWizard(true)}
                onOpenTroubleshooting={() => handleOpenTroubleshooting("ble")}
              />
            )}

            {activeTab === "settings" && troubleshootingOpen && (
              <TroubleshootingView
                config={config}
                bridgeState={bridgeState}
                rawPackets={rawPackets}
                packetsPaused={packetsPaused}
                initialSubTab={troubleshootingSubTab}
                onBack={() => setTroubleshootingOpen(false)}
                onSaveConfig={(next) => void handleSaveConfig(next)}
                onResetDefaults={handleResetDefaults}
                onTogglePacketsPaused={() => setPacketsPaused((p) => !p)}
                onClearPackets={() => setRawPackets([])}
              />
            )}
          </div>
        </main>

        {/* Modals */}
        <OutdoorSafetyInfoModal
          open={outdoorInfoOpen}
          showSwitchToHoodButtons={activeProfile.id !== "hood-buttons"}
          onClose={() => setOutdoorInfoOpen(false)}
          onSwitchToHoodButtons={() => void handleSelectProfile("hood-buttons")}
        />

        <OutdoorExitModal
          open={outdoorExitOpen}
          reminderEnabled={config.outdoorRestoreReminder}
          showSwitchToHoodButtons={activeProfile.id !== "hood-buttons"}
          onToggleReminder={(enabled) => {
            const next = cloneConfig(config);
            next.outdoorRestoreReminder = enabled;
            void handleSaveConfig(next);
          }}
          onSwitchToHoodButtons={() => void handleSelectProfile("hood-buttons")}
          onConfirmQuit={() => void handleConfirmQuit()}
          onCancel={() => updateOutdoorExitOpen(false)}
        />
      </div>
    );
  }

  return (
    <>
      {content}
      <CloseBehaviorModal
        open={closePromptOpen}
        canRemember={config !== null}
        onMinimizeToTray={(remember) => void handleClosePromptMinimize(remember)}
        onQuit={(remember) => void handleClosePromptQuit(remember)}
        onCancel={handleClosePromptCancel}
      />
    </>
  );
}
