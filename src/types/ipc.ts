/**
 * Frozen Shared IPC Contract — exact 1:1 TypeScript mirror of
 * `app/src-tauri/src/ipc_types.rs`.
 *
 * Conventions:
 * - All serialized payloads use camelCase.
 * - All Tauri v2 command argument objects use camelCase keys (automatically mapped
 *   from Rust `snake_case` parameter names).
 * - ROUVY-only for v1 using hardened Win32 SendInput.
 */

// ---------------------------------------------------------------------------
// Shimano Di2 D-Fly Protocol Constants
// ---------------------------------------------------------------------------

export const DI2_SERVICE_UUID = "000018ef-5348-494d-414e-4f5f424c4500";
export const DI2_BUTTON_CHAR_UUIDS = [
  "00002ac2-5348-494d-414e-4f5f424c4500",
  "00002ac2-0000-1000-8000-00805f9b34fb",
] as const;
export const DI2_BUTTON_CHAR_PREFIX = "00002ac2";
export const DEFAULT_TARGET_PROCESS = "ROUVY.exe";
export const DEFAULT_PAIRING_PIN = "000000";

// ---------------------------------------------------------------------------
// Frozen Tauri Command Names
// ---------------------------------------------------------------------------

export const COMMANDS = {
  // State & Lifecycle
  GET_BRIDGE_STATE: "get_bridge_state",
  START_BRIDGE: "start_bridge",
  STOP_BRIDGE: "stop_bridge",
  SET_PAUSED: "set_paused",
  SET_ECHO_ONLY_MODE: "set_echo_only_mode",
  TOGGLE_SWAP: "toggle_swap",
  QUIT_APP: "quit_app",
  HIDE_MAIN_WINDOW_TO_TRAY: "hide_main_window_to_tray",

  // Configuration & Profiles
  GET_CONFIG: "get_config",
  SAVE_CONFIG: "save_config",
  SET_ACTIVE_PROFILE: "set_active_profile",
  RESET_CONFIG_DEFAULTS: "reset_config_defaults",

  // BLE Discovery, Pairing & GATT
  SCAN_BLE_DEVICES: "scan_ble_devices",
  CONNECT_BLE_DEVICE: "connect_ble_device",
  DISCONNECT_BLE_DEVICE: "disconnect_ble_device",
  PAIR_BLE_DEVICE: "pair_ble_device",
  DUMP_GATT_SERVICES: "dump_gatt_services",

  // ROUVY Target, Win32 & Diagnostics
  GET_TARGET_WINDOW_HEALTH: "get_target_window_health",
  RUN_TEST_SHIFT: "run_test_shift",
  SIMULATE_BUTTON_EVENT: "simulate_button_event",
  RUN_SELF_TEST: "run_self_test",
  EXPORT_DIAGNOSTIC_BUNDLE: "export_diagnostic_bundle",
  OPEN_BLUETOOTH_SETTINGS: "open_bluetooth_settings",
  RELAUNCH_AS_ADMIN: "relaunch_as_admin",

  // Mini-HUD & Window Control
  SET_HUD_VISIBLE: "set_hud_visible",
  SET_HUD_CLICK_THROUGH: "set_hud_click_through",
  UPDATE_HUD_APPEARANCE: "update_hud_appearance",
  GET_SUPPORTED_KEYS: "get_supported_keys",
} as const;

export type CommandName = (typeof COMMANDS)[keyof typeof COMMANDS];

// ---------------------------------------------------------------------------
// Frozen Tauri Event Names (backend -> frontend)
// ---------------------------------------------------------------------------

export const EVENTS = {
  BRIDGE_STATE_CHANGED: "bridge-state-changed",
  CONFIG_CHANGED: "config-changed",
  BUTTON_EVENT: "button-event",
  SHIFT_EVENT: "shift-event",
  RAW_PACKET: "raw-packet",
  CHANNEL_SNAPSHOT: "channel-snapshot",
  TARGET_HEALTH_CHANGED: "target-health-changed",
  HUD_SETTINGS_CHANGED: "hud-settings-changed",
  CONFIRM_EXIT_OUTDOOR: "confirm-exit-outdoor",
  CONFIRM_CLOSE_BEHAVIOR: "confirm-close-behavior",
} as const;

export type EventName = (typeof EVENTS)[keyof typeof EVENTS];

// ---------------------------------------------------------------------------
// Configuration & Profiles
// ---------------------------------------------------------------------------

export type ThemePreference = "system" | "light" | "dark";

export type CloseBehavior = "ask" | "minimizeToTray" | "quit";

export type GestureAction =
  | { kind: "none" }
  | { kind: "shiftDown"; steps: number }
  | { kind: "shiftUp"; steps: number }
  | { kind: "key"; key: string; count: number };

export type HandlebarPosition =
  | "leftHood"
  | "rightHood"
  | "leftPaddleX"
  | "leftPaddleY"
  | "rightPaddleX"
  | "rightPaddleY"
  | "leftSprint"
  | "rightSprint"
  | "aux";

export interface ChannelMapping {
  channel: number;
  label: string;
  positions: HandlebarPosition[];
  short: GestureAction;
  double: GestureAction;
  long: GestureAction;
}

export interface ShiftProfile {
  id: string;
  name: string;
  isBuiltIn: boolean;
  isIndoorPaddleMode: boolean;
  swap: boolean;
  shiftDownKey: string;
  shiftUpKey: string;
  channels: ChannelMapping[];
}

export interface AppConfig {
  configVersion: number;
  onboardingCompleted: boolean;
  activeProfileId: string;
  profiles: ShiftProfile[];

  // BLE discovery & connection
  pinnedAddress: string | null;
  pinnedDeviceName: string | null;
  nameFilter: string | null;
  scanTimeoutSecs: number;
  repeatOnSameState: boolean;
  autoConnect: boolean;
  idleDisconnectMins: number;

  // Hardened Win32 SendInput timing & focus guard
  holdMs: number;
  gapMs: number;
  useScancodeMode: boolean;
  rouvyFocusGuard: boolean;
  targetProcessName: string;

  // Ride-time ergonomics, Mini-HUD & desktop behavior
  theme: ThemePreference;
  hudEnabled: boolean;
  hudScale: number;
  hudOpacity: number;
  hudClickThrough: boolean;
  hudPosition: [number, number] | null;
  launchAtStartup: boolean;
  startMinimizedToTray: boolean;
  closeBehavior: CloseBehavior;
  outdoorRestoreReminder: boolean;
  showSprintShifters: boolean;
  debugPacketStream: boolean;
}

// ---------------------------------------------------------------------------
// Runtime Bridge State, BLE & Target Window Health
// ---------------------------------------------------------------------------

export type BridgeStatus =
  | "idle"
  | "scanning"
  | "connecting"
  | "connected"
  | "paused"
  | "reconnecting"
  | "error";

export type PairingState = "unknown" | "notPaired" | "paired" | "staleBond";

export interface ConnectionInfo {
  address: string | null;
  deviceName: string | null;
  characteristicUuid: string | null;
  pairingState: PairingState;
  batteryPercent: number | null;
  firmwareRevision: string | null;
  modelNumber: string | null;
  lastScanRssi: number | null;
  connectedAtMs: number | null;
  lastError: string | null;
}

export interface TargetWindowHealth {
  rouvyRunning: boolean;
  rouvyFocused: boolean;
  foregroundProcessName: string | null;
  foregroundWindowTitle: string | null;
  bridgeElevated: boolean;
  rouvyElevated: boolean | null;
  uipiMismatch: boolean;
  focusGuardActive: boolean;
  canInject: boolean;
  statusMessage: string;
}

export type ChannelLiveStatus =
  | "unknown"
  | "unmapped"
  | "idle"
  | "short"
  | "long"
  | "double";

export interface ChannelSnapshotEntry {
  channel: number;
  status: ChannelLiveStatus;
  rawValue: number;
}

export interface ChannelSnapshotPayload {
  counter: number;
  channels: ChannelSnapshotEntry[];
  timestampMs: number;
}

export interface BridgeState {
  status: BridgeStatus;
  paused: boolean;
  echoOnlyMode: boolean;
  connection: ConnectionInfo;
  targetHealth: TargetWindowHealth;
  channelSnapshot: ChannelSnapshotPayload | null;
  activeProfileId: string;
  swap: boolean;
  lastShift: ShiftEventPayload | null;
  shiftsThisSession: number;
}

// ---------------------------------------------------------------------------
// BLE Discovery, Pairing & GATT Diagnostics
// ---------------------------------------------------------------------------

export interface BleDeviceInfo {
  address: string;
  addressNumeric: number;
  name: string | null;
  rssi: number | null;
  isDi2Match: boolean;
  serviceUuids: string[];
  isPaired: boolean | null;
}

export interface GattCharacteristicDump {
  uuid: string;
  handle: number;
  properties: string[];
  valueHex: string | null;
  valueAscii: string | null;
  readError: string | null;
}

export interface GattServiceDump {
  uuid: string;
  description: string | null;
  characteristics: GattCharacteristicDump[];
}

export interface PairDeviceResult {
  success: boolean;
  pairingState: PairingState;
  message: string;
}

// ---------------------------------------------------------------------------
// Live Event Payloads
// ---------------------------------------------------------------------------

export type PressType = "short" | "double" | "long";

export interface ButtonEventPayload {
  channel: number;
  pressType: PressType;
  rawValue: number;
  timestampMs: number;
}

export type ShiftDirection = "down" | "up" | "key" | "none";

export interface ShiftEventPayload {
  channel: number;
  pressType: PressType;
  direction: ShiftDirection;
  steps: number;
  keyName: string;
  label: string;
  dispatched: boolean;
  suppressedReason: string | null;
  targetWindow: string | null;
  timestampMs: number;
}

export interface RawPacketPayload {
  direction: "rx" | "tx";
  hex: string;
  formatted: string;
  timestampMs: number;
}

export interface HudSettingsPayload {
  visible: boolean;
  scale: number;
  opacity: number;
  clickThrough: boolean;
}

export interface ConfirmClosePayload {
  shouldPromptOutdoorExit: boolean;
}

// ---------------------------------------------------------------------------
// Self-Test, Shift Test & Diagnostic Bundle
// ---------------------------------------------------------------------------

export interface TestShiftResult {
  success: boolean;
  targetWindowTitle: string | null;
  targetProcessName: string | null;
  uipiBlocked: boolean;
  message: string;
}

export interface SelfTestCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface SelfTestReport {
  allPassed: boolean;
  checks: SelfTestCheck[];
  timestampMs: number;
}

export interface DiagnosticBundle {
  appVersion: string;
  osVersion: string;
  generatedAtMs: number;
  bridgeState: BridgeState;
  config: AppConfig;
  selfTest: SelfTestReport;
  gattServices: GattServiceDump[];
  recentPackets: RawPacketPayload[];
}

// ---------------------------------------------------------------------------
// Typed Command Invocation Argument & Return Map (for reference / helpers)
// ---------------------------------------------------------------------------

export interface CommandArgMap {
  [COMMANDS.GET_BRIDGE_STATE]: Record<string, never>;
  [COMMANDS.START_BRIDGE]: Record<string, never>;
  [COMMANDS.STOP_BRIDGE]: Record<string, never>;
  [COMMANDS.SET_PAUSED]: { paused: boolean };
  [COMMANDS.SET_ECHO_ONLY_MODE]: { enabled: boolean };
  [COMMANDS.TOGGLE_SWAP]: Record<string, never>;
  [COMMANDS.QUIT_APP]: Record<string, never>;
  [COMMANDS.HIDE_MAIN_WINDOW_TO_TRAY]: Record<string, never>;
  [COMMANDS.GET_CONFIG]: Record<string, never>;
  [COMMANDS.SAVE_CONFIG]: { config: AppConfig };
  [COMMANDS.SET_ACTIVE_PROFILE]: { profileId: string };
  [COMMANDS.RESET_CONFIG_DEFAULTS]: Record<string, never>;
  [COMMANDS.SCAN_BLE_DEVICES]: { timeoutSecs?: number | null };
  [COMMANDS.CONNECT_BLE_DEVICE]: { address: string; deviceName?: string | null };
  [COMMANDS.DISCONNECT_BLE_DEVICE]: Record<string, never>;
  [COMMANDS.PAIR_BLE_DEVICE]: { address: string; pin?: string | null };
  [COMMANDS.DUMP_GATT_SERVICES]: Record<string, never>;
  [COMMANDS.GET_TARGET_WINDOW_HEALTH]: Record<string, never>;
  [COMMANDS.RUN_TEST_SHIFT]: {
    delaySecs?: number | null;
    ignoreFocusGuard?: boolean | null;
  };
  [COMMANDS.SIMULATE_BUTTON_EVENT]: { channel: number; pressType: PressType };
  [COMMANDS.RUN_SELF_TEST]: Record<string, never>;
  [COMMANDS.EXPORT_DIAGNOSTIC_BUNDLE]: Record<string, never>;
  [COMMANDS.OPEN_BLUETOOTH_SETTINGS]: Record<string, never>;
  [COMMANDS.RELAUNCH_AS_ADMIN]: Record<string, never>;
  [COMMANDS.SET_HUD_VISIBLE]: { visible: boolean };
  [COMMANDS.SET_HUD_CLICK_THROUGH]: { enabled: boolean };
  [COMMANDS.UPDATE_HUD_APPEARANCE]: { scale: number; opacity: number };
  [COMMANDS.GET_SUPPORTED_KEYS]: Record<string, never>;
}

export interface EventPayloadMap {
  [EVENTS.BRIDGE_STATE_CHANGED]: BridgeState;
  [EVENTS.CONFIG_CHANGED]: AppConfig;
  [EVENTS.BUTTON_EVENT]: ButtonEventPayload;
  [EVENTS.SHIFT_EVENT]: ShiftEventPayload;
  [EVENTS.RAW_PACKET]: RawPacketPayload;
  [EVENTS.CHANNEL_SNAPSHOT]: ChannelSnapshotPayload;
  [EVENTS.TARGET_HEALTH_CHANGED]: TargetWindowHealth;
  [EVENTS.HUD_SETTINGS_CHANGED]: HudSettingsPayload;
  [EVENTS.CONFIRM_EXIT_OUTDOOR]: unknown;
  [EVENTS.CONFIRM_CLOSE_BEHAVIOR]: ConfirmClosePayload;
}
