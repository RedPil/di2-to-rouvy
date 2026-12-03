import type { UnlistenFn } from "@tauri-apps/api/event";
import { version as appVersion } from "../../package.json";
import {
  DEFAULT_TARGET_PROCESS,
  DI2_BUTTON_CHAR_UUIDS,
  DI2_SERVICE_UUID,
  EVENTS,
  type AppConfig,
  type BleDeviceInfo,
  type BridgeState,
  type ButtonEventPayload,
  type ChannelSnapshotPayload,
  type DiagnosticBundle,
  type EventName,
  type EventPayloadMap,
  type GattServiceDump,
  type HudSettingsPayload,
  type PairDeviceResult,
  type PressType,
  type RawPacketPayload,
  type SelfTestReport,
  type ShiftDirection,
  type ShiftEventPayload,
  type ShiftProfile,
  type TargetWindowHealth,
  type TestShiftResult,
  type ThemePreference,
} from "../types/ipc";
import {
  FALLBACK_SUPPORTED_KEYS,
  cloneConfig,
  getActiveProfile,
  getEffectiveDirection,
  resolveGestureKey,
} from "./helpers";

// ---------------------------------------------------------------------------
// Stateful In-Memory Mock Bridge (dev-only browser preview)
// ---------------------------------------------------------------------------

type ListenerSet = Set<(payload: unknown) => void>;

function createDefaultProfiles(): ShiftProfile[] {
  return [
    {
      id: "hood-buttons",
      name: "Hood Buttons",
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
        {
          channel: 2,
          label: "Right Top Hood (A)",
          positions: ["rightHood"],
          short: { kind: "shiftUp", steps: 1 },
          double: { kind: "shiftUp", steps: 2 },
          long: { kind: "shiftUp", steps: 3 },
        },
        {
          channel: 3,
          label: "Left Sprint Button",
          positions: ["leftSprint"],
          short: { kind: "shiftDown", steps: 3 },
          double: { kind: "shiftDown", steps: 3 },
          long: { kind: "key", key: "space", count: 1 },
        },
        {
          channel: 4,
          label: "Right Sprint Button",
          positions: ["rightSprint"],
          short: { kind: "shiftUp", steps: 3 },
          double: { kind: "shiftUp", steps: 3 },
          long: { kind: "key", key: "k", count: 1 },
        },
      ],
    },
    {
      id: "main-paddles-indoor",
      name: "Main Paddles (Indoor)",
      isBuiltIn: true,
      isIndoorPaddleMode: true,
      swap: false,
      shiftDownKey: ",",
      shiftUpKey: ".",
      channels: [
        {
          channel: 1,
          label: "Left Outer Paddle (X)",
          positions: ["leftPaddleX"],
          short: { kind: "shiftDown", steps: 1 },
          double: { kind: "shiftDown", steps: 2 },
          long: { kind: "shiftDown", steps: 3 },
        },
        {
          channel: 2,
          label: "Right Outer Paddle (X)",
          positions: ["rightPaddleX"],
          short: { kind: "shiftUp", steps: 1 },
          double: { kind: "shiftUp", steps: 2 },
          long: { kind: "shiftUp", steps: 3 },
        },
        {
          channel: 3,
          label: "Left Top Hood (A)",
          positions: ["leftHood"],
          short: { kind: "shiftDown", steps: 3 },
          double: { kind: "shiftDown", steps: 3 },
          long: { kind: "key", key: "space", count: 1 },
        },
        {
          channel: 4,
          label: "Right Top Hood (A)",
          positions: ["rightHood"],
          short: { kind: "shiftUp", steps: 3 },
          double: { kind: "shiftUp", steps: 3 },
          long: { kind: "key", key: "k", count: 1 },
        },
      ],
    },
  ];
}

function getPreviewQueryParam(name: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

function createDefaultConfig(): AppConfig {
  const queryTheme = getPreviewQueryParam("theme");
  const theme: ThemePreference =
    queryTheme === "dark" || queryTheme === "light" || queryTheme === "system"
      ? queryTheme
      : "light";
  const wantWizard = getPreviewQueryParam("view") === "wizard";

  return {
    configVersion: 1,
    onboardingCompleted: !wantWizard,
    activeProfileId: "hood-buttons",
    profiles: createDefaultProfiles(),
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
    targetProcessName: DEFAULT_TARGET_PROCESS,
    theme,
    hudEnabled: false,
    hudScale: 1.0,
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

export class MockBridge {
  private listeners = new Map<EventName, ListenerSet>();
  private config: AppConfig = createDefaultConfig();
  private state: BridgeState;
  private packetCounter = 1;
  private recentPackets: RawPacketPayload[] = [];
  private discoveredDevices: BleDeviceInfo[] = [
    {
      address: "E4:5F:01:92:50:12",
      addressNumeric: 251096959324178,
      name: "RD-R9250",
      rssi: -56,
      isDi2Match: true,
      serviceUuids: [DI2_SERVICE_UUID, "0000180f-0000-1000-8000-00805f9b34fb"],
      isPaired: true,
    },
    {
      address: "C8:2B:96:11:0A:44",
      addressNumeric: 220089867242052,
      name: "Shimano EW-WU111",
      rssi: -71,
      isDi2Match: true,
      serviceUuids: [DI2_SERVICE_UUID],
      isPaired: false,
    },
    {
      address: "A0:9E:1A:44:72:09",
      addressNumeric: 176601037894153,
      name: "Polar H10 9B22",
      rssi: -64,
      isDi2Match: false,
      serviceUuids: ["0000180d-0000-1000-8000-00805f9b34fb"],
      isPaired: false,
    },
  ];

  constructor() {
    const initialSnapshot: ChannelSnapshotPayload = {
      counter: 0,
      channels: [
        { channel: 1, status: "idle", rawValue: 0x00 },
        { channel: 2, status: "idle", rawValue: 0x00 },
        { channel: 3, status: "unmapped", rawValue: 0xf0 },
        { channel: 4, status: "unmapped", rawValue: 0xf0 },
      ],
      timestampMs: Date.now(),
    };

    this.state = {
      status: "connected",
      paused: false,
      echoOnlyMode: false,
      connection: {
        address: "E4:5F:01:92:50:12",
        deviceName: "RD-R9250",
        characteristicUuid: DI2_BUTTON_CHAR_UUIDS[0],
        pairingState: "paired",
        batteryPercent: 84,
        firmwareRevision: "4.0.7",
        modelNumber: "RD-R9250",
        lastScanRssi: -56,
        connectedAtMs: Date.now(),
        lastError: null,
      },
      targetHealth: {
        rouvyRunning: true,
        rouvyFocused: true,
        foregroundProcessName: DEFAULT_TARGET_PROCESS,
        foregroundWindowTitle: "ROUVY",
        bridgeElevated: false,
        rouvyElevated: false,
        uipiMismatch: false,
        focusGuardActive: true,
        canInject: true,
        statusMessage: "ROUVY focused — ready to shift",
      },
      channelSnapshot: initialSnapshot,
      activeProfileId: this.config.activeProfileId,
      swap: false,
      lastShift: null,
      shiftsThisSession: 0,
    };
  }

  on<K extends EventName>(
    event: K,
    handler: (payload: EventPayloadMap[K]) => void
  ): UnlistenFn {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const wrapped = handler as (payload: unknown) => void;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  private emit<K extends EventName>(event: K, payload: EventPayloadMap[K]) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch {
        // Ignore subscriber error in mock
      }
    }
  }

  private pushPacket(packet: RawPacketPayload) {
    this.recentPackets.push(packet);
    if (this.recentPackets.length > 150) {
      this.recentPackets.shift();
    }
    this.emit(EVENTS.RAW_PACKET, packet);
  }

  getBridgeState(): BridgeState {
    return JSON.parse(JSON.stringify(this.state)) as BridgeState;
  }

  getConfig(): AppConfig {
    return cloneConfig(this.config);
  }

  saveConfig(next: AppConfig): AppConfig {
    this.config = cloneConfig(next);
    const active = getActiveProfile(this.config);
    if (active) {
      this.state.activeProfileId = active.id;
      this.state.swap = active.swap;
    }
    this.state.targetHealth.focusGuardActive = this.config.rouvyFocusGuard;
    this.state.targetHealth.canInject =
      !this.state.targetHealth.uipiMismatch &&
      (!this.config.rouvyFocusGuard || this.state.targetHealth.rouvyFocused);
    this.emit(EVENTS.CONFIG_CHANGED, this.getConfig());
    this.emit(EVENTS.BRIDGE_STATE_CHANGED, this.getBridgeState());
    return this.getConfig();
  }

  setActiveProfile(profileId: string): AppConfig {
    const exists = this.config.profiles.some((p) => p.id === profileId);
    if (exists) {
      this.config.activeProfileId = profileId;
    }
    return this.saveConfig(this.config);
  }

  resetConfigDefaults(): AppConfig {
    const fresh = createDefaultConfig();
    fresh.onboardingCompleted = this.config.onboardingCompleted;
    return this.saveConfig(fresh);
  }

  toggleSwap(): AppConfig {
    const profile = getActiveProfile(this.config);
    if (profile) {
      profile.swap = !profile.swap;
    }
    return this.saveConfig(this.config);
  }

  startBridge(): BridgeState {
    this.state.status = "connected";
    this.state.paused = false;
    if (!this.state.connection.address) {
      this.state.connection = {
        address: "E4:5F:01:92:50:12",
        deviceName: "RD-R9250",
        characteristicUuid: DI2_BUTTON_CHAR_UUIDS[0],
        pairingState: "paired",
        batteryPercent: 84,
        firmwareRevision: "4.0.7",
        modelNumber: "RD-R9250",
        lastScanRssi: -56,
        connectedAtMs: Date.now(),
        lastError: null,
      };
    }
    this.emit(EVENTS.BRIDGE_STATE_CHANGED, this.getBridgeState());
    return this.getBridgeState();
  }

  stopBridge(): BridgeState {
    this.state.status = "idle";
    this.state.paused = false;
    this.emit(EVENTS.BRIDGE_STATE_CHANGED, this.getBridgeState());
    return this.getBridgeState();
  }

  setPaused(paused: boolean): BridgeState {
    this.state.paused = paused;
    if (this.state.connection.address) {
      this.state.status = paused ? "paused" : "connected";
    }
    this.emit(EVENTS.BRIDGE_STATE_CHANGED, this.getBridgeState());
    return this.getBridgeState();
  }

  setEchoOnlyMode(enabled: boolean): BridgeState {
    this.state.echoOnlyMode = enabled;
    this.emit(EVENTS.BRIDGE_STATE_CHANGED, this.getBridgeState());
    return this.getBridgeState();
  }

  async scanBleDevices(): Promise<BleDeviceInfo[]> {
    await new Promise((r) => setTimeout(r, 350));
    return this.discoveredDevices.map((d) => ({ ...d }));
  }

  async connectBleDevice(
    address: string,
    deviceName?: string | null
  ): Promise<BridgeState> {
    this.state.status = "connecting";
    this.emit(EVENTS.BRIDGE_STATE_CHANGED, this.getBridgeState());
    await new Promise((r) => setTimeout(r, 300));

    const found = this.discoveredDevices.find(
      (d) => d.address.toLowerCase() === address.toLowerCase()
    );
    const name = deviceName ?? found?.name ?? "Shimano Di2";
    this.state.status = "connected";
    this.state.paused = false;
    this.state.connection = {
      address,
      deviceName: name,
      characteristicUuid: DI2_BUTTON_CHAR_UUIDS[0],
      pairingState: found?.isPaired ? "paired" : "unknown",
      batteryPercent: 84,
      firmwareRevision: "4.0.7",
      modelNumber: name,
      lastScanRssi: found?.rssi ?? -60,
      connectedAtMs: Date.now(),
      lastError: null,
    };
    this.config.pinnedAddress = address;
    this.config.pinnedDeviceName = name;
    this.emit(EVENTS.CONFIG_CHANGED, this.getConfig());
    this.emit(EVENTS.BRIDGE_STATE_CHANGED, this.getBridgeState());
    return this.getBridgeState();
  }

  disconnectBleDevice(): BridgeState {
    this.state.status = "idle";
    this.state.paused = false;
    this.state.connection.address = null;
    this.state.connection.deviceName = null;
    this.state.connection.characteristicUuid = null;
    this.state.connection.batteryPercent = null;
    this.emit(EVENTS.BRIDGE_STATE_CHANGED, this.getBridgeState());
    return this.getBridgeState();
  }

  async pairBleDevice(
    address: string,
    pin?: string | null
  ): Promise<PairDeviceResult> {
    await new Promise((r) => setTimeout(r, 400));
    const found = this.discoveredDevices.find(
      (d) => d.address.toLowerCase() === address.toLowerCase()
    );
    if (found) found.isPaired = true;
    const usedPin = pin && pin.trim() ? pin.trim() : "000000";
    return {
      success: true,
      pairingState: "paired",
      message: `Paired with ${found?.name ?? address} (PIN ${usedPin}).`,
    };
  }

  dumpGattServices(): GattServiceDump[] {
    return [
      {
        uuid: DI2_SERVICE_UUID,
        description: "Shimano Di2 D-Fly Service",
        characteristics: [
          {
            uuid: DI2_BUTTON_CHAR_UUIDS[0],
            handle: 18,
            properties: ["Read", "Indicate"],
            valueHex: "01 00 00 f0 f0",
            valueAscii: null,
            readError: null,
          },
        ],
      },
      {
        uuid: "0000180f-0000-1000-8000-00805f9b34fb",
        description: "Battery Service",
        characteristics: [
          {
            uuid: "00002a19-0000-1000-8000-00805f9b34fb",
            handle: 31,
            properties: ["Read", "Notify"],
            valueHex: "54",
            valueAscii: "T",
            readError: null,
          },
        ],
      },
    ];
  }

  getTargetWindowHealth(): TargetWindowHealth {
    return { ...this.state.targetHealth };
  }

  async runTestShift(
    delaySecs?: number | null,
    _ignoreFocusGuard?: boolean | null
  ): Promise<TestShiftResult> {
    const secs = Math.max(0, Math.min(5, delaySecs ?? 3));
    if (secs > 0) {
      await new Promise((r) => setTimeout(r, secs * 1000));
    }
    return {
      success: true,
      targetWindowTitle: "ROUVY",
      targetProcessName: DEFAULT_TARGET_PROCESS,
      uipiBlocked: false,
      message: "Test shift sent cleanly to ROUVY.",
    };
  }

  simulateButtonEvent(channel: number, pressType: PressType): ShiftEventPayload {
    const now = Date.now();
    const rawValue =
      pressType === "short" ? 0x10 : pressType === "long" ? 0x20 : 0x40;
    const btnPayload: ButtonEventPayload = {
      channel,
      pressType,
      rawValue,
      timestampMs: now,
    };

    const counter = this.packetCounter++;
    const bytes = [counter & 0xff, 0x00, 0x00, 0xf0, 0xf0];
    if (channel >= 1 && channel <= 4) {
      bytes[channel] = rawValue;
    }
    const hex = bytes.map((b) => b.toString(16).padStart(2, "0")).join(" ");
    this.pushPacket({
      direction: "rx",
      hex,
      formatted: `CH${channel} ${pressType.toUpperCase()} (${hex})`,
      timestampMs: now,
    });

    this.emit(EVENTS.BUTTON_EVENT, btnPayload);

    const profile = getActiveProfile(this.config);
    const mapping = profile?.channels.find((c) => c.channel === channel);
    const action = mapping
      ? pressType === "short"
        ? mapping.short
        : pressType === "double"
          ? mapping.double
          : mapping.long
      : ({ kind: "none" } as const);

    const direction: ShiftDirection = profile
      ? getEffectiveDirection(action, profile.swap)
      : "none";
    const keyName = profile ? resolveGestureKey(action, profile) : "";
    const steps =
      action.kind === "shiftDown" || action.kind === "shiftUp"
        ? action.steps
        : action.kind === "key"
          ? action.count
          : 0;

    let suppressedReason: string | null = null;
    if (this.state.echoOnlyMode) {
      suppressedReason = "Test mode active";
    } else if (this.state.paused) {
      suppressedReason = "Bridge paused";
    } else if (action.kind === "none") {
      suppressedReason = "Button unassigned";
    }

    const dispatched = suppressedReason === null;
    const shiftPayload: ShiftEventPayload = {
      channel,
      pressType,
      direction,
      steps,
      keyName,
      label: mapping?.label ?? `Button ${channel}`,
      dispatched,
      suppressedReason,
      targetWindow: this.state.targetHealth.foregroundWindowTitle,
      timestampMs: now,
    };

    if (dispatched) {
      this.state.lastShift = shiftPayload;
      this.state.shiftsThisSession += 1;
      this.pushPacket({
        direction: "tx",
        hex: keyName,
        formatted: `SendInput '${keyName}' x${steps}`,
        timestampMs: now,
      });
    }

    this.emit(EVENTS.SHIFT_EVENT, shiftPayload);
    this.emit(EVENTS.BRIDGE_STATE_CHANGED, this.getBridgeState());
    return shiftPayload;
  }

  runSelfTest(): SelfTestReport {
    return {
      allPassed: true,
      timestampMs: Date.now(),
      checks: [
        {
          name: "Keyboard Input Size",
          passed: true,
          detail: "Win32 INPUT struct verified (40 bytes on x64).",
        },
        {
          name: "Key Mapping Catalog",
          passed: true,
          detail: `${FALLBACK_SUPPORTED_KEYS.length} canonical keys validated.`,
        },
        {
          name: "Di2 Protocol Decoder",
          passed: true,
          detail: "D-Fly short, double, and long press packets verified.",
        },
        {
          name: "ROUVY Permission Check",
          passed: true,
          detail: "Bridge and ROUVY privilege levels match.",
        },
      ],
    };
  }

  exportDiagnosticBundle(): DiagnosticBundle {
    return {
      appVersion,
      osVersion: "Windows 11 (Preview)",
      generatedAtMs: Date.now(),
      bridgeState: this.getBridgeState(),
      config: this.getConfig(),
      selfTest: this.runSelfTest(),
      gattServices: this.dumpGattServices(),
      recentPackets: [...this.recentPackets],
    };
  }

  updateHudSettings(partial: Partial<HudSettingsPayload>): void {
    if (partial.visible !== undefined) this.config.hudEnabled = partial.visible;
    if (partial.scale !== undefined) this.config.hudScale = partial.scale;
    if (partial.opacity !== undefined) this.config.hudOpacity = partial.opacity;
    if (partial.clickThrough !== undefined)
      this.config.hudClickThrough = partial.clickThrough;

    const payload: HudSettingsPayload = {
      visible: this.config.hudEnabled,
      scale: this.config.hudScale,
      opacity: this.config.hudOpacity,
      clickThrough: this.config.hudClickThrough,
    };
    this.emit(EVENTS.HUD_SETTINGS_CHANGED, payload);
    this.emit(EVENTS.CONFIG_CHANGED, this.getConfig());
  }
}

let mockBridgeInstance: MockBridge | null = null;

export function getMockBridge(): MockBridge {
  if (!mockBridgeInstance) {
    mockBridgeInstance = new MockBridge();
  }
  return mockBridgeInstance;
}
