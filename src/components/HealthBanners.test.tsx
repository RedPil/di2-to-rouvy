import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppConfig, BridgeState, ShiftProfile } from "../types/ipc";
import HealthBanners from "./HealthBanners";

function makeProfile(overrides?: Partial<ShiftProfile>): ShiftProfile {
  return {
    id: "hood-buttons",
    name: "ROUVY: Hood Buttons",
    isBuiltIn: true,
    isIndoorPaddleMode: false,
    swap: false,
    shiftDownKey: ",",
    shiftUpKey: ".",
    channels: [
      {
        channel: 1,
        label: "Left Top Hood (A)",
        positions: ["leftHood"],
        short: { kind: "shiftDown", steps: 1 },
        double: { kind: "shiftDown", steps: 2 },
        long: { kind: "shiftDown", steps: 3 },
      },
    ],
    ...overrides,
  };
}

function makeConfig(profile: ShiftProfile): AppConfig {
  return {
    configVersion: 1,
    onboardingCompleted: true,
    activeProfileId: profile.id,
    profiles: [profile],
    pinnedAddress: null,
    pinnedDeviceName: null,
    nameFilter: null,
    scanTimeoutSecs: 8,
    repeatOnSameState: false,
    autoConnect: true,
    idleDisconnectMins: 10,
    holdMs: 35,
    gapMs: 35,
    useScancodeMode: false,
    rouvyFocusGuard: true,
    targetProcessName: "ROUVY.exe",
    theme: "dark",
    hudEnabled: false,
    hudScale: 1,
    hudOpacity: 0.92,
    hudClickThrough: false,
    hudPosition: null,
    launchAtStartup: false,
    startMinimizedToTray: false,
    minimizeToTrayOnClose: true,
    outdoorRestoreReminder: true,
    showSprintShifters: false,
    debugPacketStream: false,
  };
}

function makeState(overrides?: Partial<BridgeState>): BridgeState {
  return {
    status: "connected",
    paused: false,
    echoOnlyMode: false,
    connection: {
      address: "E4:5F:01:92:50:12",
      deviceName: "Shimano Di2",
      characteristicUuid: "00002ac2-0000-1000-8000-00805f9b34fb",
      pairingState: "paired",
      batteryPercent: 80,
      firmwareRevision: null,
      modelNumber: null,
      lastScanRssi: -55,
      connectedAtMs: 1000,
      lastError: null,
    },
    targetHealth: {
      rouvyRunning: true,
      rouvyFocused: true,
      foregroundProcessName: "ROUVY.exe",
      foregroundWindowTitle: "ROUVY",
      bridgeElevated: false,
      rouvyElevated: false,
      uipiMismatch: false,
      focusGuardActive: true,
      canInject: true,
      statusMessage: "ROUVY is focused",
    },
    channelSnapshot: null,
    activeProfileId: "hood-buttons",
    swap: false,
    lastShift: null,
    shiftsThisSession: 0,
    ...overrides,
  };
}

function renderBanners(state: BridgeState, profile: ShiftProfile, outdoorBannerDismissed = false) {
  return render(
    <HealthBanners
      bridgeState={state}
      config={makeConfig(profile)}
      activeProfile={profile}
      outdoorBannerDismissed={outdoorBannerDismissed}
      onDismissOutdoorBanner={vi.fn()}
      onRelaunchAsAdmin={vi.fn()}
      onOpenBluetoothSettings={vi.fn()}
      onOpenTroubleshooting={vi.fn()}
      onToggleFocusGuard={vi.fn()}
      onSwitchToHoodButtons={vi.fn()}
      onClearEchoOnlyMode={vi.fn()}
    />
  );
}

describe("HealthBanners", () => {
  it("renders at most one highest-priority banner across UIPI, Echo-Only, Stale Bond, Asleep, Focus Guard, and Outdoor Safety", () => {
    const indoorProfile = makeProfile({
      id: "main-paddles-indoor",
      isIndoorPaddleMode: true,
    });

    // Priority 1 (UIPI) beats Echo-Only, Stale Bond, Focus Guard, and Outdoor Reminder
    const uipiState = makeState({
      echoOnlyMode: true,
      connection: { ...makeState().connection, pairingState: "staleBond" },
      targetHealth: {
        ...makeState().targetHealth,
        uipiMismatch: true,
        rouvyFocused: false,
      },
    });
    const { rerender } = renderBanners(uipiState, indoorProfile);
    expect(screen.getByText(/ROUVY is running as Administrator/i)).toBeInTheDocument();
    expect(screen.queryByText(/Button Test Mode/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Indoor Paddles mode active/i)).not.toBeInTheDocument();

    // Priority 2 (Echo-Only) beats Stale Bond & Outdoor
    const echoState = makeState({
      echoOnlyMode: true,
      connection: { ...makeState().connection, pairingState: "staleBond" },
    });
    rerender(
      <HealthBanners
        bridgeState={echoState}
        config={makeConfig(indoorProfile)}
        activeProfile={indoorProfile}
        outdoorBannerDismissed={false}
        onDismissOutdoorBanner={vi.fn()}
        onRelaunchAsAdmin={vi.fn()}
        onOpenBluetoothSettings={vi.fn()}
        onOpenTroubleshooting={vi.fn()}
        onToggleFocusGuard={vi.fn()}
        onSwitchToHoodButtons={vi.fn()}
        onClearEchoOnlyMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Button Test Mode is active/i)).toBeInTheDocument();
    expect(screen.queryByText(/pairing needs a refresh/i)).not.toBeInTheDocument();

    // Priority 3 (Stale Bond) beats Searching/Asleep & Focus Guard
    const staleState = makeState({
      status: "error",
      connection: { ...makeState().connection, pairingState: "staleBond" },
    });
    rerender(
      <HealthBanners
        bridgeState={staleState}
        config={makeConfig(indoorProfile)}
        activeProfile={indoorProfile}
        outdoorBannerDismissed={false}
        onDismissOutdoorBanner={vi.fn()}
        onRelaunchAsAdmin={vi.fn()}
        onOpenBluetoothSettings={vi.fn()}
        onOpenTroubleshooting={vi.fn()}
        onToggleFocusGuard={vi.fn()}
        onSwitchToHoodButtons={vi.fn()}
        onClearEchoOnlyMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Di2 Bluetooth pairing needs a refresh/i)).toBeInTheDocument();

    // Priority 4 (Asleep/Searching) beats Focus Guard (stays steady across scanning & connecting)
    const searchingState = makeState({ status: "scanning" });
    rerender(
      <HealthBanners
        bridgeState={searchingState}
        config={makeConfig(indoorProfile)}
        activeProfile={indoorProfile}
        outdoorBannerDismissed={false}
        onDismissOutdoorBanner={vi.fn()}
        onRelaunchAsAdmin={vi.fn()}
        onOpenBluetoothSettings={vi.fn()}
        onOpenTroubleshooting={vi.fn()}
        onToggleFocusGuard={vi.fn()}
        onSwitchToHoodButtons={vi.fn()}
        onClearEchoOnlyMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Waiting for your Di2 bike to wake up/i)).toBeInTheDocument();

    const connectingState = makeState({ status: "connecting" });
    rerender(
      <HealthBanners
        bridgeState={connectingState}
        config={makeConfig(indoorProfile)}
        activeProfile={indoorProfile}
        outdoorBannerDismissed={false}
        onDismissOutdoorBanner={vi.fn()}
        onRelaunchAsAdmin={vi.fn()}
        onOpenBluetoothSettings={vi.fn()}
        onOpenTroubleshooting={vi.fn()}
        onToggleFocusGuard={vi.fn()}
        onSwitchToHoodButtons={vi.fn()}
        onClearEchoOnlyMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Waiting for your Di2 bike to wake up/i)).toBeInTheDocument();
    expect(screen.queryByText(/Indoor Paddles mode active/i)).not.toBeInTheDocument();

    // Priority 5 (Focus Guard) beats Outdoor Safety
    const unfocusedState = makeState({
      targetHealth: { ...makeState().targetHealth, rouvyFocused: false },
    });
    rerender(
      <HealthBanners
        bridgeState={unfocusedState}
        config={makeConfig(indoorProfile)}
        activeProfile={indoorProfile}
        outdoorBannerDismissed={false}
        onDismissOutdoorBanner={vi.fn()}
        onRelaunchAsAdmin={vi.fn()}
        onOpenBluetoothSettings={vi.fn()}
        onOpenTroubleshooting={vi.fn()}
        onToggleFocusGuard={vi.fn()}
        onSwitchToHoodButtons={vi.fn()}
        onClearEchoOnlyMode={vi.fn()}
      />
    );
    expect(screen.getByText(/Switch to ROUVY to shift/i)).toBeInTheDocument();
  });

  it("shows Outdoor Safety Reminder when a main paddle is mapped under Hood Buttons and hides Switch button on hood-buttons", () => {
    const hoodWithPaddle = makeProfile({
      id: "hood-buttons",
      isIndoorPaddleMode: false,
      channels: [
        {
          channel: 1,
          label: "Right Inner Paddle (Y)",
          positions: ["rightPaddleY"],
          short: { kind: "shiftDown", steps: 1 },
          double: { kind: "shiftDown", steps: 2 },
          long: { kind: "shiftDown", steps: 3 },
        },
      ],
    });

    const { rerender } = renderBanners(makeState(), hoodWithPaddle);
    expect(screen.getByText(/Indoor Paddles mode active:/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Switch to Hood Buttons/i })
    ).not.toBeInTheDocument();

    // On main-paddles-indoor, Switch to Hood Buttons IS shown
    const indoorProfile = makeProfile({
      id: "main-paddles-indoor",
      isIndoorPaddleMode: true,
    });
    rerender(
      <HealthBanners
        bridgeState={makeState()}
        config={makeConfig(indoorProfile)}
        activeProfile={indoorProfile}
        outdoorBannerDismissed={false}
        onDismissOutdoorBanner={vi.fn()}
        onRelaunchAsAdmin={vi.fn()}
        onOpenBluetoothSettings={vi.fn()}
        onOpenTroubleshooting={vi.fn()}
        onToggleFocusGuard={vi.fn()}
        onSwitchToHoodButtons={vi.fn()}
        onClearEchoOnlyMode={vi.fn()}
      />
    );
    expect(
      screen.getByRole("button", { name: /Switch to Hood Buttons/i })
    ).toBeInTheDocument();
  });
});
